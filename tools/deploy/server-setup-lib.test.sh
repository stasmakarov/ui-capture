#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=scripts/lib/server-setup-lib.sh
source "${ROOT}/scripts/lib/server-setup-lib.sh"

tmpdir="$(mktemp -d)"
trap 'rm -rf "${tmpdir}"' EXIT

assert_eq() {
  local got="$1" want="$2" msg="$3"
  if [[ "${got}" != "${want}" ]]; then
    echo "FAIL: ${msg} (got=${got} want=${want})" >&2
    exit 1
  fi
}

assert_fail() {
  local msg="$1"
  shift
  if "$@"; then
    echo "FAIL: expected failure: ${msg}" >&2
    exit 1
  fi
}

assert_ok() {
  local msg="$1"
  shift
  if ! "$@"; then
    echo "FAIL: expected success: ${msg}" >&2
    exit 1
  fi
}

cat > "${tmpdir}/empty-admin.env" <<'EOF'
UITRAINER_ADMIN_PASSWORD=
UITRAINER_DB_PASSWORD=secret
EOF

cat > "${tmpdir}/ok-admin.env" <<'EOF'
UITRAINER_ADMIN_PASSWORD=long-random-secret
EOF

cat > "${tmpdir}/quoted.env" <<'EOF'
UITRAINER_ADMIN_PASSWORD="quoted-pass"
EOF

assert_fail "empty password" env_file_has_admin_password "${tmpdir}/empty-admin.env"
assert_ok "non-empty password" env_file_has_admin_password "${tmpdir}/ok-admin.env"
assert_ok "quoted password" env_file_has_admin_password "${tmpdir}/quoted.env"
assert_eq "$(env_file_get_var "${tmpdir}/ok-admin.env" UITRAINER_ADMIN_PASSWORD)" "long-random-secret" "plain get"
assert_eq "$(env_file_get_var "${tmpdir}/quoted.env" UITRAINER_ADMIN_PASSWORD)" "quoted-pass" "quoted get"

assert_fail "no password, no flag" should_open_ufw_8090_public 0 0
assert_ok "password set" should_open_ufw_8090_public 0 1
assert_ok "explicit flag without password" should_open_ufw_8090_public 1 0

echo "server-setup-lib: ok"