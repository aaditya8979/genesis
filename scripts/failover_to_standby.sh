#!/usr/bin/env bash
set -euo pipefail

# GENESIS 2026 — Deterministic Primary -> Standby Failover Script
# Usage:
#   ./scripts/failover_to_standby.sh
# Optional env:
#   AWS_PROFILE=genesis AWS_REGION=ap-southeast-2
#   PRIMARY_INSTANCE_ID=i-0d339d24df1cd463b STANDBY_INSTANCE_ID=i-0f06a4446671186a2
#   EIP_ALLOC_ID=eipalloc-07947e9c27dd42037 SG_ID=sg-0f62aa4abf1631c39
#   PUBLIC_HEALTH_URL=https://genesis.genaiclubvitb.in/health

AWS_PROFILE="${AWS_PROFILE:-genesis}"
AWS_REGION="${AWS_REGION:-ap-southeast-2}"
EIP_ALLOC_ID="${EIP_ALLOC_ID:-eipalloc-07947e9c27dd42037}"
PRIMARY_INSTANCE_ID="${PRIMARY_INSTANCE_ID:-i-0d339d24df1cd463b}"
STANDBY_INSTANCE_ID="${STANDBY_INSTANCE_ID:-i-0f06a4446671186a2}"
SG_ID="${SG_ID:-sg-0f62aa4abf1631c39}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/genesis_vit_ec2}"
STANDBY_HOST="${STANDBY_HOST:-}"
PUBLIC_HEALTH_URL="${PUBLIC_HEALTH_URL:-https://genesis.genaiclubvitb.in/health}"

MY_IP=""
SSH_OPENED=0

cleanup() {
  if [[ "$SSH_OPENED" -eq 1 && -n "$MY_IP" ]]; then
    echo "=== Closing temporary SSH rule (${MY_IP}/32) on $SG_ID ==="
    aws ec2 revoke-security-group-ingress \
      --profile "$AWS_PROFILE" --region "$AWS_REGION" \
      --group-id "$SG_ID" --protocol tcp --port 22 --cidr "${MY_IP}/32" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "=== 1. Verifying Standby EC2 ($STANDBY_INSTANCE_ID) state ==="
STATE=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$STANDBY_INSTANCE_ID" \
  --query "Reservations[0].Instances[0].State.Name" --output text)
echo "Standby state: $STATE"
if [[ "$STATE" != "running" ]]; then
  echo "Starting Standby EC2..."
  aws ec2 start-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" --instance-ids "$STANDBY_INSTANCE_ID" >/dev/null
  aws ec2 wait instance-running --profile "$AWS_PROFILE" --region "$AWS_REGION" --instance-ids "$STANDBY_INSTANCE_ID"
fi

if [[ -z "$STANDBY_HOST" ]]; then
  STANDBY_HOST=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
    --instance-ids "$STANDBY_INSTANCE_ID" \
    --query "Reservations[0].Instances[0].PublicIpAddress" --output text)
fi
STANDBY_AZ=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$STANDBY_INSTANCE_ID" \
  --query "Reservations[0].Instances[0].Placement.AvailabilityZone" --output text)

echo "=== 2. Fencing Old Primary ($PRIMARY_INSTANCE_ID) to prevent split-brain ==="
aws ec2 stop-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" --instance-ids "$PRIMARY_INSTANCE_ID" >/dev/null || true

if [[ -n "$STANDBY_HOST" && "$STANDBY_HOST" != "None" && -f "$SSH_KEY" ]]; then
  echo "=== 3. Opening temporary SSH & Promoting Standby ($STANDBY_HOST) out of STANDBY_MODE ==="
  MY_IP=$(curl -sf https://checkip.amazonaws.com | tr -d '[:space:]')
  if [[ -n "$MY_IP" ]]; then
    aws ec2 authorize-security-group-ingress \
      --profile "$AWS_PROFILE" --region "$AWS_REGION" \
      --group-id "$SG_ID" --protocol tcp --port 22 --cidr "${MY_IP}/32" >/dev/null 2>&1 || true
    SSH_OPENED=1
  fi

  aws ec2-instance-connect send-ssh-public-key --profile "$AWS_PROFILE" --region "$AWS_REGION" \
    --instance-id "$STANDBY_INSTANCE_ID" --availability-zone "$STANDBY_AZ" \
    --instance-os-user ec2-user \
    --ssh-public-key "file://${SSH_KEY}.pub" >/dev/null

  ssh -o IdentitiesOnly=yes -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no -i "$SSH_KEY" "ec2-user@${STANDBY_HOST}" bash -s <<'REMOTE'
set -euo pipefail
cd ~/genesis
python3 - <<'PY'
from pathlib import Path
p = Path(".env")
lines = p.read_text().splitlines()
updates = {"STANDBY_MODE": "false", "PRIMARY_SYNC_URL": "", "STANDBY_SYNC_URL": ""}
out, seen = [], set()
for line in lines:
    if "=" in line and not line.lstrip().startswith("#"):
        k = line.split("=", 1)[0].strip()
        if k in updates:
            out.append(f"{k}={updates[k]}")
            seen.add(k)
            continue
    out.append(line)
for k, v in updates.items():
    if k not in seen:
        out.append(f"{k}={v}")
p.write_text("\n".join(out) + "\n")
PY
docker compose up -d --force-recreate backend
for i in $(seq 1 30); do
  if curl -skf https://127.0.0.1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
ADMIN_KEY=$(grep -E '^ADMIN_SECRET_KEY=' .env | cut -d= -f2-)
curl -skf -X PATCH "https://127.0.0.1/api/v1/admin/market/pause" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Secret: ${ADMIN_KEY}" \
  -d '{"is_market_open":true}' </dev/null || true
curl -sk https://127.0.0.1/health
echo ""
REMOTE
fi

echo "=== 4. Switching Elastic IP ($EIP_ALLOC_ID) to Standby ($STANDBY_INSTANCE_ID) ==="
aws ec2 associate-address --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --allocation-id "$EIP_ALLOC_ID" \
  --instance-id "$STANDBY_INSTANCE_ID" \
  --allow-reassociation >/dev/null

echo "=== 5. Checking live public HTTPS health ($PUBLIC_HEALTH_URL) ==="
for i in {1..15}; do
  if curl -skf "$PUBLIC_HEALTH_URL"; then
    echo ""
    echo "FAILOVER COMPLETE: $PUBLIC_HEALTH_URL is live on $STANDBY_INSTANCE_ID"
    exit 0
  fi
  sleep 2
done
echo "WARNING: HTTPS health check timed out after cutover — inspect Standby Nginx/SSL!"
exit 1
