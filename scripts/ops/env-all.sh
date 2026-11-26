#!/usr/bin/env bash
# Nombres de variable de cada clínica en el VPS. Nunca los valores.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/env-all.sh`.

for f in /etc/clinicas/*.env; do
                  [ -e "$f" ] || continue
                  echo "### $(basename "$f" .env)"
                  sudo cut -d= -f1 "$f" | grep -E "^[A-Z_]+" | sort | tr "\n" " "
                  echo
                done
