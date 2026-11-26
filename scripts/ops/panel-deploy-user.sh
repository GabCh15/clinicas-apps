#!/usr/bin/env bash
# Separa el despliegue del panel del acceso maestro: usuario propio,
# dueño solo de su carpeta, autorizado únicamente a reiniciar su
# servicio. La llave del panel deja de estar en la cuenta `ubuntu`.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/panel-deploy-user.sh`.

set -e
                U=paneldeploy
                D=/srv/otros/panel-publiparadentistas
                LLAVE="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBDfRUuUsVeJ0JGZi9GdWaE7yAY4icFHpGacieXSmYcX panel-deploy-vps"
                id -u "$U" >/dev/null 2>&1 || sudo useradd -r -m -s /bin/bash "$U"
                H=$(getent passwd "$U" | cut -d: -f6)
                sudo mkdir -p "$H/.ssh"
                echo "$LLAVE" | sudo tee "$H/.ssh/authorized_keys" >/dev/null
                sudo chown -R "$U:$U" "$H/.ssh"
                sudo chmod 700 "$H/.ssh"
                sudo chmod 600 "$H/.ssh/authorized_keys"
                printf "%s\n" "$U ALL=(root) NOPASSWD: /bin/systemctl restart panel-publiparadentistas.service, /bin/systemctl is-active panel-publiparadentistas.service" | sudo tee /etc/sudoers.d/paneldeploy >/dev/null
                sudo chmod 440 /etc/sudoers.d/paneldeploy
                sudo visudo -cf /etc/sudoers.d/paneldeploy >/dev/null
                echo sudoers-ok
                sudo chown -R "$U":otros "$D"
                sudo chmod -R g+rX "$D"
                sudo grep -vF "panel-deploy-vps" "$HOME/.ssh/authorized_keys" | sudo tee "$HOME/.ssh/authorized_keys.nuevo" >/dev/null
                sudo mv "$HOME/.ssh/authorized_keys.nuevo" "$HOME/.ssh/authorized_keys"
                echo "llave del panel retirada de ubuntu (quedan $(sudo grep -c ^ssh "$HOME/.ssh/authorized_keys") llaves)"
