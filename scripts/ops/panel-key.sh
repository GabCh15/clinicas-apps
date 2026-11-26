#!/usr/bin/env bash
# Autoriza la llave con la que el repo del panel se despliega a sí
# mismo. Es la mitad PÚBLICA: sin la privada (secreto del otro
# repo) no sirve de nada, y queda aquí para que se pueda revisar.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/panel-key.sh`.
#
# Ojo: `otros-deploy-key` autoriza OTRA llave (la de laurachvs y Fades). Ésta
# sigue existiendo porque el dueño puede estar lanzándola, pero ya no escribe
# el archivo como usuario normal: tras `panel-deploy-user`, el
# ~/.ssh/authorized_keys del usuario quedó de root. Se toca con sudo y se
# devuelve el archivo al usuario, la misma técnica que `otros-deploy-key`.

set -euo pipefail

LLAVE="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBDfRUuUsVeJ0JGZi9GdWaE7yAY4icFHpGacieXSmYcX panel-deploy-vps"
U=$(id -un)
G=$(id -gn)
D="$(getent passwd "$U" | cut -d: -f6)/.ssh"

sudo install -d -m 0700 -o "$U" -g "$G" "$D"
sudo touch "$D/authorized_keys"
sudo chown "$U":"$G" "$D/authorized_keys"
sudo chmod 600 "$D/authorized_keys"

if sudo grep -qxF "$LLAVE" "$D/authorized_keys"; then
  echo "la llave panel-deploy-vps ya estaba autorizada"
else
  printf "%s\n" "$LLAVE" | sudo tee -a "$D/authorized_keys" >/dev/null
  echo "llave panel-deploy-vps autorizada"
fi
echo "llaves autorizadas para este usuario: $(sudo grep -cE '^(ssh-|ecdsa-|sk-)' "$D/authorized_keys" || true)"
