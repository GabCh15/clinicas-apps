#!/usr/bin/env bash
# Alta de Laheradental en el VPS (odd/tasks/lahera-dental.md, T7).
# Vive fuera de ops.yml porque el workflow ya roza el límite de tamaño de GitHub.
# Idempotente: lo que existe no se reescribe ni se duplica.
set -euo pipefail
set -e
                D=/srv/clinicas/lahera-dental
                ENVFILE=/etc/clinicas/lahera-dental.env
                UNIDAD=/etc/systemd/system/clinica-lahera-dental.service
                SITIO=/etc/caddy/Caddyfile
                # El servicio corre como el usuario de las demás clínicas.
                U=ubuntu
                id -u clinica >/dev/null 2>&1 && U=clinica

                echo "-- carpeta del sitio"
                sudo install -d -m 0755 -o "$(id -un)" -g "$(id -gn)" "$D"
                sudo chmod -R a+rX "$D"
                echo "   $D lista"

                echo "-- entorno ($ENVFILE, 0600 root:root)"
                sudo mkdir -p /etc/clinicas
                sudo touch "$ENVFILE"
                sudo chown root:root "$ENVFILE"
                sudo chmod 600 "$ENVFILE"
                agregar() {
                  if sudo grep -q "^$1=" "$ENVFILE"; then
                    echo "   $1 ya estaba"
                  else
                    printf "%s=%s\n" "$1" "$2" | sudo tee -a "$ENVFILE" >/dev/null
                    echo "   $1 añadida"
                  fi
                }
                copiar() {
                  if sudo grep -q "^$1=." "$ENVFILE"; then
                    echo "   $1 ya estaba"
                    return 0
                  fi
                  valor="$(sudo sed -n "s/^$1=//p" /etc/clinicas/goi.env 2>/dev/null | head -n 1)"
                  if [ -z "$valor" ]; then
                    echo "   falta $1 en /etc/clinicas/goi.env: el entorno queda incompleto" >&2
                    return 1
                  fi
                  printf "%s=%s\n" "$1" "$valor" | sudo tee -a "$ENVFILE" >/dev/null
                  unset valor
                  echo "   $1 copiada de /etc/clinicas/goi.env en el servidor (no se imprime)"
                }
                agregar PORT 3009
                agregar HOST 127.0.0.1
                agregar CLINIC lahera-dental
                copiar GOOGLE_SA_JSON
                copiar BREVO_API_KEY

                echo "-- unidad systemd"
                if sudo test -f "$UNIDAD"; then
                  echo "   $UNIDAD ya existe: no se reescribe"
                else
                  printf "%s\n" \
                    "[Unit]" \
                    "Description=clinica lahera-dental (lahera-dental.publiparadentistas.com), Astro Node standalone" \
                    "After=network-online.target" \
                    "Wants=network-online.target" \
                    "" \
                    "[Service]" \
                    "Type=simple" \
                    "User=$U" \
                    "WorkingDirectory=$D" \
                    "EnvironmentFile=$ENVFILE" \
                    "ExecStart=/usr/bin/node $D/dist/server/entry.mjs" \
                    "Restart=always" \
                    "RestartSec=2" \
                    "" \
                    "[Install]" \
                    "WantedBy=multi-user.target" \
                    | sudo tee "$UNIDAD" >/dev/null
                  sudo chown root:root "$UNIDAD"
                  sudo chmod 644 "$UNIDAD"
                  echo "   escrita ($UNIDAD)"
                fi
                sudo systemctl daemon-reload
                sudo systemctl enable clinica-lahera-dental.service >/dev/null 2>&1 || true
                echo "   habilitada al arranque: $(systemctl is-enabled clinica-lahera-dental.service 2>/dev/null || echo desconocido)"

                echo "-- bloque de Caddy"
                if sudo grep -qE "^lahera-dental\.publiparadentistas\.com" "$SITIO"; then
                  echo "   el bloque ya está en Caddy"
                else
                  RESPALDO="$SITIO.bak.$(date +%s)"
                  sudo cp -p "$SITIO" "$RESPALDO"
                  printf "\nlahera-dental.publiparadentistas.com {\n\tencode zstd gzip\n\treverse_proxy 127.0.0.1:3009\n}\n" | sudo tee -a "$SITIO" >/dev/null
                  if sudo caddy validate --config "$SITIO" >/dev/null 2>&1; then
                    echo "   bloque agregado (respaldo en $RESPALDO)"
                  else
                    sudo cp -p "$RESPALDO" "$SITIO"
                    echo "   la configuración nueva no valida: restaurada, Caddy sin recargar" >&2
                    exit 1
                  fi
                fi
                sudo systemctl reload caddy
                echo "   caddy recargado"

                echo "-- estado"
                if sudo test -e "$D/dist/server/entry.mjs"; then
                  sudo systemctl restart clinica-lahera-dental.service
                  sleep 2
                  echo "   servicio: $(systemctl is-active clinica-lahera-dental.service)"
                else
                  echo "   falta dist/server/entry.mjs: unidad instalada y habilitada, sin arrancar"
                  echo "   el primer despliegue de la clínica la levanta"
                fi
