#!/usr/bin/env bash
# Deja laurachvs listo para su primer despliegue: carpeta, entorno del servicio
# y unidad systemd. Idempotente y sin imprimir valores: la clave de Brevo se
# COPIA EN EL SERVIDOR desde el entorno de goi, nunca viaja por argumento ni
# aparece en el log. No arranca a ciegas: si el build Node todavía no está,
# deja la unidad instalada y habilitada y avisa que la levanta el primer
# despliegue del sitio.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/laurachvs-service.sh`.

set -euo pipefail

D=/srv/otros/laurachvs
ENVFILE=/etc/otros/laurachvs.env
UNIDAD=/etc/systemd/system/laurachvs.service
# Usuario del servicio: `otros` si existe, si no el de siempre.
U=ubuntu
if id -u otros >/dev/null 2>&1; then U=otros; fi

echo "-- carpeta del sitio"
sudo mkdir -p "$D"
if sudo test -d "$D/dist" && sudo test ! -e "$D/dist/server/entry.mjs" && sudo test ! -e "$D/dist.prev"; then
  sudo mv "$D/dist" "$D/dist.prev"
  echo "   el dist estático anterior queda como dist.prev"
elif sudo test -e "$D/dist.prev"; then
  echo "   ya hay dist.prev: no se mueve nada"
elif sudo test -e "$D/dist/server/entry.mjs"; then
  echo "   dist ya es el layout Node (dist/server/entry.mjs): no se mueve"
else
  echo "   todavía no hay dist: lo crea el primer despliegue"
fi
sudo chmod -R a+rX "$D"

echo "-- entorno ($ENVFILE, 0600 root:root)"
sudo mkdir -p /etc/otros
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
agregar PORT 3012
agregar HOST 127.0.0.1
if sudo grep -q "^BREVO_API_KEY=." "$ENVFILE"; then
  echo "   BREVO_API_KEY ya estaba"
else
  BREVO="$(sudo sed -n "s/^BREVO_API_KEY=//p" /etc/clinicas/goi.env 2>/dev/null | sed -n '1p' || true)"
  if [ -z "$BREVO" ]; then
    echo "   no hay BREVO_API_KEY en /etc/clinicas/goi.env: el entorno queda incompleto y /api/candidatura respondería 500" >&2
    exit 1
  fi
  printf "BREVO_API_KEY=%s\n" "$BREVO" | sudo tee -a "$ENVFILE" >/dev/null
  unset BREVO
  echo "   BREVO_API_KEY copiada del entorno de goi en el servidor (no se imprime)"
fi
# Mismos defaults que el código de /api/candidatura.
agregar NOTIFY_FROM lead@publiparadentistas.com
agregar NOTIFY_TO info@laurachaves.com,gabch15@hotmail.com

echo "-- unidad systemd"
if sudo test -f "$UNIDAD"; then
  echo "   $UNIDAD ya existe: no se reescribe"
else
  printf "%s\n" \
    "[Unit]" \
    "Description=laurachvs (publiparadentistas.com), Astro Node standalone" \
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
sudo systemctl enable laurachvs.service >/dev/null 2>&1 || true
echo "   habilitada al arranque: $(systemctl is-enabled laurachvs.service 2>/dev/null || echo desconocido)"

echo "-- estado"
if sudo test -e "$D/dist/server/entry.mjs"; then
  sudo systemctl restart laurachvs.service
  sleep 2
  echo "   servicio: $(systemctl is-active laurachvs.service)"
else
  echo "   falta dist/server/entry.mjs: unidad instalada y habilitada, sin arrancar"
  echo "   el primer despliegue del sitio (workflow desplegar-vps de laurachvs) la levanta"
fi
