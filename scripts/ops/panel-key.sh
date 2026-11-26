#!/usr/bin/env bash
# Autoriza la llave con la que el repo del panel se despliega a sí
# mismo. Es la mitad PÚBLICA: sin la privada (secreto del otro
# repo) no sirve de nada, y queda aquí para que se pueda revisar.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/panel-key.sh`.

set -e
                LLAVE="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBDfRUuUsVeJ0JGZi9GdWaE7yAY4icFHpGacieXSmYcX panel-deploy-vps"
                D="$HOME/.ssh"
                mkdir -p "$D"; chmod 700 "$D"
                touch "$D/authorized_keys"; chmod 600 "$D/authorized_keys"
                if grep -qF "$LLAVE" "$D/authorized_keys"; then
                  echo "la llave ya estaba autorizada"
                else
                  printf "%s\n" "$LLAVE" >> "$D/authorized_keys"
                  echo "llave autorizada para el despliegue del panel"
                fi
