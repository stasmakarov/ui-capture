#!/usr/bin/env bash
# Вспомогательные функции server-setup.sh (без SSH). Тесты: tools/deploy/server-setup-lib.test.sh
set -euo pipefail

# Значение переменной из файла KEY=VALUE (последнее присваивание, без export).
env_file_get_var() {
  local file="$1" name="$2"
  [[ -f "${file}" ]] || return 1
  local line val
  line="$(grep -E "^${name}=" "${file}" 2>/dev/null | tail -1 || true)"
  [[ -n "${line}" ]] || return 1
  val="${line#*=}"
  if [[ "${val}" == \"*\" && "${val}" == *\" ]]; then
    val="${val:1:${#val}-2}"
  elif [[ "${val}" == \'*\' && "${val}" == *\' ]]; then
    val="${val:1:${#val}-2}"
  fi
  val="${val#"${val%%[![:space:]]*}"}"
  val="${val%"${val##*[![:space:]]}"}"
  [[ -n "${val}" ]] || return 1
  printf '%s' "${val}"
}

env_file_has_admin_password() {
  env_file_get_var "$1" UITRAINER_ADMIN_PASSWORD >/dev/null
}

# OPEN_UFW_EXPLICIT: 1 = флаг --open-ufw-8090
# HAS_ADMIN_PASSWORD: 1 = в app.env уже задан непустой UITRAINER_ADMIN_PASSWORD
should_open_ufw_8090_public() {
  local open_explicit="${1:?}" has_password="${2:?}"
  if [[ "${open_explicit}" -eq 1 ]]; then
    return 0
  fi
  [[ "${has_password}" -eq 1 ]]
}