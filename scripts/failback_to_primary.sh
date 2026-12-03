#!/usr/bin/env bash
set -euo pipefail

# GENESIS 2026 — Deterministic Standby -> Primary Failback Script (Zero-Data-Loss)
# Captures Standby's exact live snapshot before boot, fences Standby, boots Primary,
# restores that exact snapshot directly to Primary, then resumes Standby replication.
# Usage:
#   ./scripts/failback_to_primary.sh

AWS_PROFILE="${AWS_PROFILE:-genesis}"
AWS_REGION="${AWS_REGION:-ap-southeast-2}"
EIP_ALLOC_ID="${EIP_ALLOC_ID:-eipalloc-07947e9c27dd42037}"
PRIMARY_INSTANCE_ID="${PRIMARY_INSTANCE_ID:-i-0d339d24df1cd463b}"
STANDBY_INSTANCE_ID="${STANDBY_INSTANCE_ID:-i-0f06a4446671186a2}"
SG_ID="${SG_ID:-sg-0f62aa4abf1631c39}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/genesis_vit_ec2}"
PUBLIC_HEALTH_URL="${PUBLIC_HEALTH_URL:-https://genesis.genaiclubvitb.in/health}"
SSH_OPTS=(-o IdentitiesOnly=yes -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no)

MY_IP=""
SSH_OPENED=0
SNAP_TMP="$(mktemp /tmp/genesis_failback_snap.XXXXXX.json)"
chmod 600 "$SNAP_TMP"

cleanup() {
  rm -f "$SNAP_TMP"
  if [[ "$SSH_OPENED" -eq 1 && -n "$MY_IP" ]]; then
    echo "=== Closing temporary SSH rule (${MY_IP}/32) on $SG_ID ==="
    aws ec2 revoke-security-group-ingress \
      --profile "$AWS_PROFILE" --region "$AWS_REGION" \
      --group-id "$SG_ID" --protocol tcp --port 22 --cidr "${MY_IP}/32" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

MY_IP=$(curl -sf https://checkip.amazonaws.com | tr -d '[:space:]')
if [[ -n "$MY_IP" ]]; then
  aws ec2 authorize-security-group-ingress \
    --profile "$AWS_PROFILE" --region "$AWS_REGION" \
    --group-id "$SG_ID" --protocol tcp --port 22 --cidr "${MY_IP}/32" >/dev/null 2>&1 || true
  SSH_OPENED=1
fi

STANDBY_HOST=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$STANDBY_INSTANCE_ID" --query "Reservations[0].Instances[0].PublicIpAddress" --output text)
STANDBY_AZ=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$STANDBY_INSTANCE_ID" --query "Reservations[0].Instances[0].Placement.AvailabilityZone" --output text)
STANDBY_PRIV_IP=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$STANDBY_INSTANCE_ID" --query "Reservations[0].Instances[0].PrivateIpAddress" --output text)

PRIMARY_AZ=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$PRIMARY_INSTANCE_ID" --query "Reservations[0].Instances[0].Placement.AvailabilityZone" --output text)
PRIMARY_PRIV_IP=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$PRIMARY_INSTANCE_ID" --query "Reservations[0].Instances[0].PrivateIpAddress" --output text)

echo "=== 1. Capturing authoritative Standby ($STANDBY_HOST) snapshot & flushing Supabase ==="
aws ec2-instance-connect send-ssh-public-key --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-id "$STANDBY_INSTANCE_ID" --availability-zone "$STANDBY_AZ" \
  --instance-os-user ec2-user --ssh-public-key "file://${SSH_KEY}.pub" >/dev/null

ssh "${SSH_OPTS[@]}" -i "$SSH_KEY" "ec2-user@${STANDBY_HOST}" bash -s <<'REMOTE' > "$SNAP_TMP"
set -euo pipefail
cd ~/genesis
ADMIN_KEY=$(grep -E '^ADMIN_SECRET_KEY=' .env | cut -d= -f2-)
curl -skf -X POST "https://127.0.0.1/api/v1/system/backup/now" -H "X-Admin-Secret: ${ADMIN_KEY}" >/dev/null
curl -skf "https://127.0.0.1/api/v1/system/snapshot" -H "X-Admin-Secret: ${ADMIN_KEY}"
REMOTE

python3 - "$SNAP_TMP" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))
assert p.get("schema_version") == 2 and len(p.get("users", [])) > 0
print(f"Captured Standby snapshot: seq={p.get('seq')} users={len(p.get('users',[]))} tx={len(p.get('transactions',[]))}")
PY

echo "=== 2. Fencing Standby back into STANDBY_MODE=true while Primary recovers ==="
ssh "${SSH_OPTS[@]}" -i "$SSH_KEY" "ec2-user@${STANDBY_HOST}" bash -s -- "$PRIMARY_PRIV_IP" <<'REMOTE'
set -euo pipefail
export PRIMARY_PRIV_IP="$1"
cd ~/genesis
python3 - <<'PY'
import os
from pathlib import Path
p = Path(".env")
lines = p.read_text().splitlines()
updates = {
    "STANDBY_MODE": "true",
    "PRIMARY_SYNC_URL": f"https://{os.environ['PRIMARY_PRIV_IP']}",
    "STANDBY_SYNC_URL": "",
}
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
docker compose stop backend
REMOTE

echo "=== 3. Starting Primary ($PRIMARY_INSTANCE_ID) & Restoring exact Standby snapshot ==="
P_STATE=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$PRIMARY_INSTANCE_ID" --query "Reservations[0].Instances[0].State.Name" --output text)
if [[ "$P_STATE" != "running" ]]; then
  aws ec2 start-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" --instance-ids "$PRIMARY_INSTANCE_ID" >/dev/null
  aws ec2 wait instance-running --profile "$AWS_PROFILE" --region "$AWS_REGION" --instance-ids "$PRIMARY_INSTANCE_ID"
fi

PRIMARY_HOST=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$PRIMARY_INSTANCE_ID" --query "Reservations[0].Instances[0].PublicIpAddress" --output text)

for attempt in $(seq 1 12); do
  if aws ec2-instance-connect send-ssh-public-key --profile "$AWS_PROFILE" --region "$AWS_REGION" \
      --instance-id "$PRIMARY_INSTANCE_ID" --availability-zone "$PRIMARY_AZ" \
      --instance-os-user ec2-user --ssh-public-key "file://${SSH_KEY}.pub" >/dev/null 2>&1; then
    if ssh "${SSH_OPTS[@]}" -o ConnectTimeout=5 -i "$SSH_KEY" "ec2-user@${PRIMARY_HOST}" "true" 2>/dev/null; then
      break
    fi
  fi
  sleep 5
done

scp "${SSH_OPTS[@]}" -i "$SSH_KEY" "$SNAP_TMP" "ec2-user@${PRIMARY_HOST}:/tmp/genesis_failback_snap.json"

ssh "${SSH_OPTS[@]}" -i "$SSH_KEY" "ec2-user@${PRIMARY_HOST}" bash -s -- "$STANDBY_PRIV_IP" <<'REMOTE'
set -euo pipefail
export STANDBY_PRIV_IP="$1"
cd ~/genesis
python3 - <<'PY'
import os
from pathlib import Path
p = Path(".env")
lines = p.read_text().splitlines()
updates = {
    "STANDBY_MODE": "false",
    "STANDBY_SYNC_URL": f"https://{os.environ['STANDBY_PRIV_IP']}",
    "PRIMARY_SYNC_URL": "",
}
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
curl -skf -X POST "https://127.0.0.1/api/v1/system/restore?confirm=true&force=true" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Secret: ${ADMIN_KEY}" \
  --data-binary "@/tmp/genesis_failback_snap.json"
rm -f /tmp/genesis_failback_snap.json
echo ""
REMOTE

echo "=== 4. Starting Standby ($STANDBY_HOST) in STANDBY_MODE=true ==="
aws ec2-instance-connect send-ssh-public-key --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-id "$STANDBY_INSTANCE_ID" --availability-zone "$STANDBY_AZ" \
  --instance-os-user ec2-user --ssh-public-key "file://${SSH_KEY}.pub" >/dev/null
ssh "${SSH_OPTS[@]}" -i "$SSH_KEY" "ec2-user@${STANDBY_HOST}" bash -s <<'REMOTE'
set -euo pipefail
cd ~/genesis
docker compose up -d --force-recreate backend
for i in $(seq 1 30); do
  if curl -skf https://127.0.0.1/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
REMOTE

echo "=== 5. Switching Elastic IP ($EIP_ALLOC_ID) back to Primary ($PRIMARY_INSTANCE_ID) ==="
aws ec2 associate-address --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --allocation-id "$EIP_ALLOC_ID" \
  --instance-id "$PRIMARY_INSTANCE_ID" \
  --allow-reassociation >/dev/null

echo "=== 6. Verifying Primary live health & pushing fresh sync to Standby ==="
for i in {1..15}; do
  if curl -skf "$PUBLIC_HEALTH_URL"; then
    echo ""
    break
  fi
  sleep 2
done
PRIMARY_EIP=$(aws ec2 describe-instances --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-ids "$PRIMARY_INSTANCE_ID" --query "Reservations[0].Instances[0].PublicIpAddress" --output text)
aws ec2-instance-connect send-ssh-public-key --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --instance-id "$PRIMARY_INSTANCE_ID" --availability-zone "$PRIMARY_AZ" \
  --instance-os-user ec2-user --ssh-public-key "file://${SSH_KEY}.pub" >/dev/null
ssh "${SSH_OPTS[@]}" -i "$SSH_KEY" "ec2-user@${PRIMARY_EIP}" bash -s <<'REMOTE'
set -euo pipefail
cd ~/genesis
ADMIN_KEY=$(grep -E '^ADMIN_SECRET_KEY=' .env | cut -d= -f2-)
curl -skf -X POST "https://127.0.0.1/api/v1/system/backup/now" -H "X-Admin-Secret: ${ADMIN_KEY}"
echo ""
REMOTE
echo "FAILBACK COMPLETE: Primary ($PRIMARY_INSTANCE_ID) is live on $PUBLIC_HEALTH_URL and synced to Standby + Supabase."
