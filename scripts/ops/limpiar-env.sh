#!/usr/bin/env bash
# Quita de los archivos del VPS las claves que el código ya no lee.
# Respaldos en /root/env-backup-<fecha> y nunca toca claves reales.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/limpiar-env.sh`.

fecha=$(date +%Y%m%d%H%M%S); respaldo=/root/env-backup-$fecha
                sudo mkdir -p "$respaldo"
                for f in /etc/clinicas/*.env; do
                  [ -e "$f" ] || continue
                  sudo cp "$f" "$respaldo/"
                  sudo sed -i -E "/^(PIXEL_ID_|SHEET_ID_|SHEET_TAB_|NOTIFY_FROM=|NOTIFY_TO=|SHEETS_MOCK=)/d" "$f"
                  echo "### $(basename "$f" .env) → $(sudo cut -d= -f1 "$f" | grep -cE "^[A-Z_]+") claves"
                done
                echo "respaldo: $respaldo"
