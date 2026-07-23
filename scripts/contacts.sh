#!/usr/bin/env bash
# Review contact requests left via the MCP send_contact_request tool.
# Usage: ./scripts/contacts.sh
set -euo pipefail
NS="2bc85e810484488eb740611f403c6a85" # MCP_CACHE namespace id

keys=$(npx wrangler kv key list --namespace-id "$NS" --remote 2>/dev/null \
  | grep -o '"contact:[0-9]*"' | tr -d '"' | sort -r)

if [ -z "$keys" ]; then
  echo "No contact requests."
  exit 0
fi

for k in $keys; do
  npx wrangler kv key get "$k" --namespace-id "$NS" --remote 2>/dev/null
  echo
done
