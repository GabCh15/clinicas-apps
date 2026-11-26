#!/usr/bin/env bash
# Autoriza la llave PÚBLICA con la que se despliegan laurachvs y Fades
# (SEO + formulario). Es la mitad pública: sin la privada (secreto de esos
# repos) no sirve de nada. Idempotente: nunca la duplica, y reporta cuántas
# llaves quedan autorizadas.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/otros-deploy-key.sh`.

set -euo pipefail

LLAVE="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK74zIsdnEF1vhgo0+4B+BRLiKlJjHhFNOjZRLBQrHcP otros-deploy-vps"
# sudo: tras separar el despliegue del panel el archivo quedó de root, y el
# agente entra como usuario normal.
U=$(id -un)
G=$(id -gn)
D="$(getent passwd "$U" | cut -d: -f6)/.ssh"

sudo install -d -m 0700 -o "$U" -g "$G" "$D"
sudo touch "$D/authorized_keys"
sudo chown "$U":"$G" "$D/authorized_keys"
sudo chmod 600 "$D/authorized_keys"

if sudo grep -qxF "$LLAVE" "$D/authorized_keys"; then
  echo "la llave otros-deploy-vps ya estaba autorizada"
else
  printf "%s\n" "$LLAVE" | sudo tee -a "$D/authorized_keys" >/dev/null
  echo "llave otros-deploy-vps autorizada"
fi
echo "llaves autorizadas para este usuario: $(sudo grep -cE '^(ssh-|ecdsa-|sk-)' "$D/authorized_keys" || true)"
