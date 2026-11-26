#!/usr/bin/env bash
# Qué archivo lee el servicio y qué variables tiene cada uno, con su
# longitud. Nunca imprime valores.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/panel-env.sh`.

echo "-- archivo que lee el servicio:"; sudo systemctl show -p EnvironmentFiles panel-publiparadentistas.service
                for f in /etc/otros/panel-publiparadentistas.env /etc/clinicas/panel-publiparadentistas.env; do
                  echo "-- $f"
                  if sudo test -f "$f"; then
                    sudo cut -d= -f1 "$f" | grep -E "^[A-Z_]+" | sort | tr "\n" " "
                    echo
                  else
                    echo "   (no existe)"
                  fi
                done
