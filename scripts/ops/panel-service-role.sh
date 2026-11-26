#!/usr/bin/env bash
# Escribe la service_role del panel en su EnvironmentFile si falta. El valor
# viaja por stdin, nunca como argumento ni en un log.
# Corre en el runner (aquí, no en el servidor): el secreto lo pone ops.yml en
# el entorno del paso y sólo cruza al VPS por la tubería de `sudo tee`.
# Invocado desde .github/workflows/ops.yml: `bash scripts/ops/panel-service-role.sh`.

set -euo pipefail

if [ -z "${SSH:-}" ]; then
  echo "falta la variable SSH: esta tarea la lanza ops.yml" >&2
  exit 1
fi
if [ -z "${SERVICE_ROLE:-}" ]; then
  echo "falta el secreto PANEL_SERVICE_ROLE_KEY"; exit 1
fi

if $SSH 'sudo grep -q "^SUPABASE_SERVICE_ROLE_KEY=" /etc/otros/panel-publiparadentistas.env'; then
  echo "la clave ya estaba configurada"
else
  printf 'SUPABASE_SERVICE_ROLE_KEY=%s\n' "$SERVICE_ROLE" | $SSH 'sudo tee -a /etc/otros/panel-publiparadentistas.env >/dev/null && sudo chown root:root /etc/otros/panel-publiparadentistas.env && sudo chmod 600 /etc/otros/panel-publiparadentistas.env'
  echo "clave escrita (${#SERVICE_ROLE} caracteres)"
fi
$SSH 'sudo systemctl restart panel-publiparadentistas.service && sleep 4 && systemctl is-active panel-publiparadentistas.service'
