#!/usr/bin/env bash
# Publica el panel del VPS en su dominio real. Idempotente y con
# reversión: si la configuración nueva no valida, se restaura la
# anterior y Caddy no se recarga.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/caddy-panel.sh`.

set -e
                ARCHIVO=/etc/caddy/Caddyfile
                if sudo grep -qE ^panel.publiparadentistas.com "$ARCHIVO"; then
                  echo "panel.publiparadentistas.com ya está en Caddy"
                else
                  RESPALDO="$ARCHIVO.bak.$(date +%s)"
                  sudo cp "$ARCHIVO" "$RESPALDO"
                  printf "\npanel.publiparadentistas.com {\n\treverse_proxy 127.0.0.1:3010\n}\n" | sudo tee -a "$ARCHIVO" >/dev/null
                  if sudo caddy validate --config "$ARCHIVO" >/dev/null 2>&1; then
                    echo "bloque agregado (respaldo en $RESPALDO)"
                  else
                    sudo cp "$RESPALDO" "$ARCHIVO"
                    echo "la configuración nueva no valida: restaurada"
                    exit 1
                  fi
                fi
                sudo systemctl reload caddy
                echo "caddy recargado"
