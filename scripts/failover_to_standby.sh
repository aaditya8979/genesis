#!/usr/bin/env bash
set -euo pipefail

# GENESIS 2026 — Deterministic Primary -> Standby Failover Script
# Usage:
#   STANDBY_INSTANCE_ID=i-xxxx PRIMARY_INSTANCE_ID=i-yyyy AWS_PROFILE=genesis ./scripts/failover_to_standby.sh
# Optional env:
#   EIP_ALLOC_ID=eipalloc-07947e9c27dd42037
#   AWS_REGION=ap-southeast-2
#   STANDBY_HOST=<standby-ip> SSH_KEY="$HOME/.ssh/genesis_vit_ec2"

AWS_PROFILE="${AWS_PROFILE:-genesis}"
AWS_REGION="${AWS_REGION:-ap-southeast-2}"
EIP_ALLOC_ID="${EIP_ALLOC_ID:-eipalloc-07947e9c27dd42037}"
STANDBY_INSTANCE_ID="${STANDBY_INSTANCE_ID:?Set STANDBY_INSTANCE_ID}"
PRIMARY_INSTANCE_ID="${PRIMARY_INSTANCE_ID:-i-0d339d24df1cd463b}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/genesis_vit_ec2}"
STANDBY_HOST="${STANDBY_HOST:-}"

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

echo "=== 2. Fencing Old Primary ($PRIMARY_INSTANCE_ID) to prevent split-brain ==="
aws ec2 stop-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" --instance-ids "$PRIMARY_INSTANCE_ID" >/dev/null || true

if [[ -n "$STANDBY_HOST" && "$STANDBY_HOST" != "None" && -f "$SSH_KEY" ]]; then
  echo "=== 3. Promoting Standby ($STANDBY_HOST) out of STANDBY_MODE ==="
  aws ec2-instance-connect send-ssh-public-key --profile "$AWS_PROFILE" --region "$AWS_REGION" \
    --instance-id "$STANDBY_INSTANCE_ID" --instance-os-user ec2-user \
    --ssh-public-key "file://${SSH_KEY}.pub" >/dev/null
  ssh -o StrictHostKeyChecking=no -i "$SSH_KEY" "ec2-user@${STANDBY_HOST}" bash -s <<'REMOTE'
set -e
cd ~/genesis
sed -i 's/^STANDBY_MODE=.*/STANDBY_MODE=false/' .env || true
sed -i 's/^PRIMARY_SYNC_URL=.*/PRIMARY_SYNC_URL=/' .env || true
docker compose up -d backend
sleep 3
source .env
curl -sf -X PATCH "http://127.0.0.1/api/v1/admin/market/pause" -H "Content-Type: application/json" -H "X-Admin-Secret: ${ADMIN_SECRET_KEY}" -d '{"is_market_open":true}' || \
  curl -skf -X PATCH "https://127.0.0.1/api/v1/admin/market/pause" -H "Content-Type: application/json" -H "X-Admin-Secret: ${ADMIN_SECRET_KEY}" -d '{"is_market_open":true}' || true
REMOTE
fi

echo "=== 4. Switching Elastic IP ($EIP_ALLOC_ID) to Standby ($STANDBY_INSTANCE_ID) ==="
aws ec2 associate-address --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --allocation-id "$EIP_ALLOC_ID" \
  --instance-id "$STANDBY_INSTANCE_ID" \
  --allow-reassociation >/dev/null

echo "=== 5. Checking live public HTTPS health ==="
for i in {1..10}; do
  if curl -sf "https://genesis.genaiclubvitb.in/health"; then
    echo ""
    echo "FAILOVER COMPLETE: https://genesis.genaiclubvitb.in/ is live on $STANDBY_INSTANCE_ID"
    exit 0
  fi
  sleep 2
done
echo "WARNING: HTTPS health check timed out after cutover — inspect Standby Nginx/SSL!"
exit 1
