#!/usr/bin/env bash
# Alta de la ficha Jane Doe. Caddy se sincroniza desde el archivo versionado.
set -euo pipefail

dir=/srv/clinicas/jane-doe
envfile=/etc/clinicas/jane-doe.env
unit=/etc/systemd/system/clinica-jane-doe.service
service_user=ubuntu
if id -u clinica >/dev/null 2>&1; then
  service_user=clinica
fi

echo "Preparando $dir, $envfile y $unit"
sudo install -d -m 0755 -o "$(id -un)" -g "$(id -gn)" "$dir"
sudo install -d -m 0755 /etc/clinicas
if ! sudo test -e "$envfile"; then
  sudo install -m 0600 /dev/null "$envfile"
  printf '%s\n' 'CLINIC=jane-doe' 'HOST=127.0.0.1' 'PORT=3013' | sudo tee "$envfile" >/dev/null
fi

if ! sudo test -e "$unit"; then
  sudo install -m 0644 /dev/null "$unit"
  sudo tee "$unit" >/dev/null <<EOF
[Unit]
Description=Ficha Jane Doe
After=network-online.target

[Service]
User=$service_user
WorkingDirectory=$dir
EnvironmentFile=$envfile
ExecStart=/usr/bin/node $dir/dist/server/entry.mjs
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF
fi

sudo systemctl daemon-reload
sudo systemctl enable clinica-jane-doe.service
