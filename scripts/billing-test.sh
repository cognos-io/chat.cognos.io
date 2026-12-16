#!/usr/bin/env bash
# Use a clean database, same-origin Angular build and server-only test keys.
set -euo pipefail
umask 077
root=$(pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/cognos-billing.XXXXXXXX")
# Accept file paths only, or prompt silently. Never pass keys to build tools.
unset COGNOS_MOLLIE_API_KEY COGNOS_GOODVAT_API_KEY
key_file() {
  local file=$1 prefix=$2 name=$3 key
  if [[ -n "$file" ]]; then
    key=$(cat "$file")
  else
    read -rsp "$name test key: " key
    printf '\n'
  fi
  if [[ "$key" != "$prefix"?* || "$key" == *[[:space:]]* ]]; then
    echo "Expected a $name test key starting with $prefix" >&2
    exit 1
  fi
  printf '%s' "$key" > "$dir/$name"
}
trap 'rm -f "$dir/Mollie" "$dir/GoodVat"' EXIT
key_file "${COGNOS_MOLLIE_API_KEY_FILE:-}" test_ Mollie
key_file "${COGNOS_GOODVAT_API_KEY_FILE:-}" gv_test_ GoodVat
unset COGNOS_MOLLIE_API_KEY_FILE COGNOS_GOODVAT_API_KEY_FILE
mkcert -cert-file "$dir/server.crt" -key-file "$dir/server.key" 127.0.0.1 localhost
pnpm --filter @cognos/chat build:e2e
cd backend
go build -o "$dir/server" ./cmd/api
cd "$dir" # Ignore local API YAML overrides from the development checkout.
echo "Open https://127.0.0.1:8098/auth/register once the server is ready."
echo "Private test database: $dir/data"
# No dev SQL tracing, live AI services, analytics, public tunnel or SMTP.
env -i HOME="$HOME" PATH="$PATH" \
  COGNOS_BILLING_MODE=test COGNOS_BILLING_PUBLIC_URL=https://127.0.0.1:8098 \
  COGNOS_MOLLIE_API_KEY_FILE="$dir/Mollie" COGNOS_GOODVAT_API_KEY_FILE="$dir/GoodVat" \
  COGNOS_INFOMANIAK_API_KEY=local COGNOS_INFOMANIAK_PRODUCT_ID=local \
  COGNOS_INFOMANIAK_URL=http://127.0.0.1:18088 \
  COGNOS_REQUESTY_API_KEY=local COGNOS_REQUESTY_URL=http://127.0.0.1:18088 \
  "$dir/server" serve --dev=false --dir="$dir/data" --https=127.0.0.1:8098 \
  --tlsCert="$dir/server.crt" --tlsKey="$dir/server.key" \
  --publicDir="$root/frontend/dist/browser" --indexFallback
