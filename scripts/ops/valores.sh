#!/usr/bin/env bash
# Solo identificadores públicos (píxeles y hojas). Nunca claves.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/valores.sh`.

for f in /etc/clinicas/*.env; do
                  [ -e "$f" ] || continue
                  echo "### $(basename "$f" .env)"
                  sudo grep -E "^(PIXEL_ID_|SHEET_ID_)[A-Z_]+=" "$f" | sed "s/^/  /"
                done
