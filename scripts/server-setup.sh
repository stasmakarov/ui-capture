#!/usr/bin/env bash
# Разовая подготовка Ubuntu: Java 21, PostgreSQL, user, dirs, systemd, app.env.
# Повторный запуск не ломает уже созданное. Сервис не стартует (jar ещё нет).
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST=""
DB_NAME="uitrainer"
DB_USER="uitrainer"
DB_PASSWORD=""
ENV_FILE=""
OPEN_UFW_8090=0
GENERATED_PASSWORD=0
ADMIN_PASSWORD_READY=0

# shellcheck source=scripts/lib/server-setup-lib.sh
source "${ROOT}/scripts/lib/server-setup-lib.sh"

load_local_env() {
  local f="${ROOT}/deploy/deploy.local.env"
  if [[ -f "${f}" ]]; then
    set -a
    # shellcheck source=/dev/null
    source "${f}"
    set +a
  fi
}

load_local_env

usage() {
  cat <<'EOF'
Usage: server-setup.sh [options]

Options:
  --host USER@HOST     SSH (или $UITRAINER_DEPLOY_HOST)
  --db-password PASS   пароль роли PostgreSQL uitrainer (иначе сгенерировать при создании)
  --env-file PATH      локальный app.env → /etc/uitrainer/app.env
  --open-ufw-8090      открыть 8090/tcp без проверки UITRAINER_ADMIN_PASSWORD (небезопасно)
  -h, --help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      HOST="${2:?--host requires USER@HOST}"
      shift 2
      ;;
    --db-password)
      DB_PASSWORD="${2:?--db-password requires a value}"
      shift 2
      ;;
    --env-file)
      ENV_FILE="${2:?--env-file requires a path}"
      shift 2
      ;;
    --open-ufw-8090)
      OPEN_UFW_8090=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "${HOST}" ]]; then
  HOST="${UITRAINER_DEPLOY_HOST:?Set UITRAINER_DEPLOY_HOST=user@host}"
fi

ssh_opts=(-o BatchMode=yes -o ConnectTimeout=15)

remote() {
  ssh "${ssh_opts[@]}" "${HOST}" "$@"
}

SERVER_IP="${HOST#*@}"

remote_app_env_has_admin_password() {
  remote "bash -s" <<'REMOTE'
set -euo pipefail
f=/etc/uitrainer/app.env
[[ -f "${f}" ]] || exit 1
line="$(grep -E '^UITRAINER_ADMIN_PASSWORD=' "${f}" 2>/dev/null | tail -1 || true)"
[[ -n "${line}" ]] || exit 1
val="${line#UITRAINER_ADMIN_PASSWORD=}"
val="${val#\"}"
val="${val%\"}"
val="${val#\'}"
val="${val%\'}"
val="${val#"${val%%[![:space:]]*}"}"
val="${val%"${val##*[![:space:]]}"}"
[[ -n "${val}" ]]
REMOTE
}

resolve_admin_password_ready() {
  local local_env_path=""
  ADMIN_PASSWORD_READY=0
  if [[ -n "${ENV_FILE}" ]]; then
    local_env_path="${ENV_FILE}"
  elif [[ -n "${UPLOADED_ENV_TMP:-}" ]]; then
    local_env_path="${UPLOADED_ENV_TMP}"
  fi
  if [[ -n "${local_env_path}" ]] && env_file_has_admin_password "${local_env_path}"; then
    ADMIN_PASSWORD_READY=1
    return
  fi
  if remote_app_env_has_admin_password; then
    ADMIN_PASSWORD_READY=1
  fi
}

echo "==> Server setup on ${HOST}"

echo "==> Java 21"
if ! remote "test -x /usr/lib/jvm/java-21-openjdk-amd64/bin/java"; then
  echo "    installing openjdk-21-jre-headless"
  remote "DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openjdk-21-jre-headless"
fi
remote "/usr/lib/jvm/java-21-openjdk-amd64/bin/java -version 2>&1 | head -1"

echo "==> PostgreSQL (native apt)"
if ! remote "command -v psql >/dev/null"; then
  remote "DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql postgresql-contrib"
fi

sql_password() {
  printf '%s' "${DB_PASSWORD}" | sed "s/'/''/g"
}

ROLE_EXISTS="$(remote "sudo -u postgres psql -tAc \"SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'\"" | tr -d '[:space:]')"
if [[ "${ROLE_EXISTS}" != "1" ]]; then
  if [[ -z "${DB_PASSWORD}" ]]; then
    DB_PASSWORD="$(openssl rand -base64 24 | tr -d '/+=' | head -c 24)"
    GENERATED_PASSWORD=1
  fi
  remote "sudo -u postgres psql -v ON_ERROR_STOP=1 -d postgres -c \"CREATE USER ${DB_USER} WITH PASSWORD '$(sql_password)';\""
elif [[ -n "${DB_PASSWORD}" ]]; then
  remote "sudo -u postgres psql -v ON_ERROR_STOP=1 -d postgres -c \"ALTER USER ${DB_USER} WITH PASSWORD '$(sql_password)';\""
fi

DB_EXISTS="$(remote "sudo -u postgres psql -tAc \"SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'\"" | tr -d '[:space:]')"
if [[ "${DB_EXISTS}" != "1" ]]; then
  remote "sudo -u postgres createdb -O ${DB_USER} ${DB_NAME}"
fi
remote "sudo -u postgres psql -v ON_ERROR_STOP=1 -d ${DB_NAME} -c \"GRANT ALL ON SCHEMA public TO ${DB_USER}; ALTER SCHEMA public OWNER TO ${DB_USER};\""

echo "==> System user and directories"
remote "
  id uitrainer &>/dev/null || useradd --system --home /opt/uitrainer --shell /usr/sbin/nologin uitrainer
  mkdir -p /opt/uitrainer /var/lib/uitrainer/files /etc/uitrainer
  chown uitrainer:uitrainer /opt/uitrainer /var/lib/uitrainer/files
  chmod 750 /var/lib/uitrainer/files /etc/uitrainer
"

echo "==> systemd unit"
scp "${ssh_opts[@]}" "${ROOT}/deploy/uitrainer.service" "${HOST}:/etc/systemd/system/uitrainer.service"
remote "systemctl daemon-reload && systemctl enable uitrainer.service"

echo "==> /etc/uitrainer/app.env"
UPLOADED_ENV_TMP=""
if [[ -n "${ENV_FILE}" ]]; then
  if [[ ! -f "${ENV_FILE}" ]]; then
    echo "--env-file not found: ${ENV_FILE}" >&2
    exit 1
  fi
  scp "${ssh_opts[@]}" "${ENV_FILE}" "${HOST}:/etc/uitrainer/app.env"
elif remote "test -f /etc/uitrainer/app.env"; then
  echo "    already exists, not overwritten"
else
  if [[ -z "${DB_PASSWORD}" ]]; then
    echo "Need --db-password to generate app.env (role already exists)" >&2
    echo "Pass --db-password or --env-file" >&2
    exit 1
  fi
  UPLOADED_ENV_TMP="$(mktemp)"
  sed -e "s|<password>|${DB_PASSWORD}|g" \
      -e "s|<SERVER_IP>|${SERVER_IP}|g" \
      "${ROOT}/deploy/app.env.example" > "${UPLOADED_ENV_TMP}"
  scp "${ssh_opts[@]}" "${UPLOADED_ENV_TMP}" "${HOST}:/etc/uitrainer/app.env"
  echo "    uploaded from deploy/app.env.example"
fi
remote "chown root:uitrainer /etc/uitrainer/app.env && chmod 600 /etc/uitrainer/app.env"

resolve_admin_password_ready

if [[ -n "${UPLOADED_ENV_TMP}" ]]; then
  rm -f "${UPLOADED_ENV_TMP}"
  UPLOADED_ENV_TMP=""
fi

echo "==> UFW 8090/tcp"
if should_open_ufw_8090_public "${OPEN_UFW_8090}" "${ADMIN_PASSWORD_READY}"; then
  if [[ "${OPEN_UFW_8090}" -eq 1 && "${ADMIN_PASSWORD_READY}" -eq 0 ]]; then
    echo "    opening publicly (--open-ufw-8090): UITRAINER_ADMIN_PASSWORD не задан"
  fi
  remote "ufw allow 8090/tcp comment uitrainer || true"
else
  echo "    не открыт: задайте непустой UITRAINER_ADMIN_PASSWORD в /etc/uitrainer/app.env"
  echo "    (скопируйте deploy/app.env.example, заполните пароль, затем:"
  echo "     ./scripts/server-setup.sh --env-file /path/to/app.env)"
  echo "    Либо явно: --open-ufw-8090 (порт откроется без пароля администратора — небезопасно)"
  echo "    Доступ с сервера: ssh -L 8090:127.0.0.1:8090 ${HOST}  → http://127.0.0.1:8090"
fi

echo "==> Setup complete (service not started; deploy JAR next)"
if [[ "${GENERATED_PASSWORD}" -eq 1 ]]; then
  echo "    DB password (save it): ${DB_PASSWORD}"
fi
if should_open_ufw_8090_public "${OPEN_UFW_8090}" "${ADMIN_PASSWORD_READY}"; then
  echo "    Admin UI: http://${SERVER_IP}:8090"
else
  echo "    Admin UI снаружи закрыт (UFW). Сначала пароль в app.env, затем повторите setup с --env-file."
fi
echo "    Check /etc/uitrainer/app.env (UITRAINER_PUBLIC_URL, UITRAINER_ADMIN_PASSWORD)"
echo "    Next: ./scripts/build-prod-jar.sh   or IDE task deployProd"
