#!/usr/bin/env bash
# Fija en el VPS el entorno de laurachvs.service: BREVO_API_KEY y
# WEB_GOOGLE_SHEETS_CREDENTIALS. Los valores llegan como variables del RUNNER
# desde los secretos del repo, nunca como argumento ni por la línea de comando
# del servidor, y no se imprimen.
#
# Conserva el resto de /etc/otros/laurachvs.env (PORT, HOST, NOTIFY_FROM,
# NOTIFY_TO) y reinicia el servicio para que tome los nuevos.
#
# Corre en el RUNNER, no en el servidor: ops.yml deja armado `$SSH`.
# Invocado desde .github/workflows/ops.yml: `bash scripts/ops/laurachvs-env.sh`.

set -euo pipefail

ENVFILE=/etc/otros/laurachvs.env

if [ -z "${SSH:-}" ]; then
  echo "falta la variable SSH: esta tarea la lanza ops.yml" >&2
  exit 1
fi
for v in LAURACHVS_BREVO_API_KEY LAURACHVS_GOOGLE_JSON; do
  if [ -z "${!v:-}" ]; then
    echo "falta $v en el entorno del runner: cargala como secreto del repo antes de lanzar la tarea" >&2
    exit 1
  fi
done

actual="$($SSH "sudo cat $ENVFILE" || true)"
if [ -z "$actual" ]; then
  echo "no se pudo leer $ENVFILE del servidor: no se toca nada" >&2
  exit 1
fi

# Se reemplazan sólo las dos claves; el resto queda como estaba.
resto="$(printf '%s\n' "$actual" | grep -Ev '^(BREVO_API_KEY|WEB_GOOGLE_SHEETS_CREDENTIALS)=' || true)"

# El JSON va entre comillas simples: la clave privada viene con `\n` escapados y
# systemd no los interpreta dentro de comillas simples. El JSON no tiene comillas
# simples, así que el entrecomillado es seguro.
contenido="$resto
BREVO_API_KEY=$LAURACHVS_BREVO_API_KEY
WEB_GOOGLE_SHEETS_CREDENTIALS='$LAURACHVS_GOOGLE_JSON'"

printf '%s\n' "$contenido" | $SSH "
  set -e
  sudo tee $ENVFILE.new >/dev/null
  sudo chown root:root $ENVFILE.new
  sudo chmod 600 $ENVFILE.new
  sudo mv $ENVFILE.new $ENVFILE
  sudo systemctl restart laurachvs.service
  for _ in \$(seq 1 20); do
    systemctl is-active --quiet laurachvs.service && break
    sleep 1
  done
  systemctl is-active laurachvs.service
"

echo "entorno actualizado sin imprimir valores:"
echo "  BREVO_API_KEY                    $(printf '%s' "$LAURACHVS_BREVO_API_KEY" | wc -c) bytes"
echo "  WEB_GOOGLE_SHEETS_CREDENTIALS    $(printf '%s' "$LAURACHVS_GOOGLE_JSON" | wc -c) bytes"
echo "  claves en $ENVFILE: $(printf '%s\n' "$contenido" | grep -cE '^[A-Z_]+=') "
