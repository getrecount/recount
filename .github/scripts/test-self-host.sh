#!/usr/bin/env bash
# Starts docker-compose.prod.yml as docs/self-hosting.md says to, and checks the
# API and dashboard answer. Runs as its own project, which it deletes after.
set -euo pipefail

env_file=$(mktemp)
compose=(docker compose -p recount-self-host-test --env-file "$env_file" -f docker-compose.prod.yml)

finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    "${compose[@]}" ps --all || true
    "${compose[@]}" logs --tail 100 || true
  fi
  "${compose[@]}" down --volumes || true
  rm -f "$env_file"
  exit "$status"
}
trap finish EXIT

key=$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 2>/dev/null | awk '{printf "%s\\n", $0}')
# The last value given for a setting wins.
cat .env.example - > "$env_file" <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
S3_ACCESS_KEY_ID=$(openssl rand -hex 16)
S3_SECRET_ACCESS_KEY=$(openssl rand -hex 32)
PORTAL_ROOT_DOMAIN=recount.example.org
MAIL_FROM_ADDRESS=recount@example.org
LOOKUP_SIGNING_PRIVATE_KEY="$key"
EOF

"${compose[@]}" up --detach --build --wait --wait-timeout 300 api worker dashboard mailpit

echo 'Asking the API for a sign-in code'
curl --fail --silent --show-error --output /dev/null \
  --header 'content-type: application/json' \
  --data '{"email":"someone@example.org"}' \
  http://localhost:8080/auth/code

echo 'Waiting for its email'
for _ in {1..20}; do
  if curl --fail --silent http://localhost:8025/api/v1/messages | grep -q 'someone@example.org'; then
    sent=1
    break
  fi
  sleep 1
done
[ -n "${sent:-}" ] || { echo 'No email arrived.' >&2; exit 1; }

echo 'Loading the dashboard'
curl --fail --silent --show-error http://localhost:8081/ | grep -q '<div id="root">'
