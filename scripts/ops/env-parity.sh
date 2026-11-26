#!/usr/bin/env bash
# Reporte, no toca nada: qué variables lee el código y cuáles están declaradas
# en cada EnvironmentFile. Nunca imprime valores.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/env-parity.sh`.

set -euo pipefail

LEIDAS="CLINIC GOOGLE_SA_JSON BREVO_API_KEY EXPO_PUSH_TOKENS SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SHEETS_MOCK PORT HOST NOTIFY_FROM NOTIFY_TO"
for f in /etc/clinicas/*.env /etc/otros/*.env; do
  [ -e "$f" ] || continue
  nombres="$(sudo cut -d= -f1 "$f" 2>/dev/null | grep -E "^[A-Z_][A-Z0-9_]*$" | sort -u || true)"
  presentes=""
  ausentes=""
  for v in $LEIDAS; do
    if printf "%s\n" "$nombres" | grep -qx "$v"; then
      presentes="$presentes $v"
    else
      ausentes="$ausentes $v"
    fi
  done
  echo "### $(basename "$f") ($(printf "%s\n" "$nombres" | grep -c . || true) claves)"
  echo "   declaradas: $(printf "%s" "$nombres" | tr "\n" " ")"
  echo "   de las que lee el código, presentes:$presentes"
  echo "   de las que lee el código, AUSENTES:$ausentes"
done
echo "nota: CLINIC, GOOGLE_SA_JSON y BREVO_API_KEY las exige el código de cada clínica;"
echo "      SHEETS_MOCK y EXPO_PUSH_TOKENS son opcionales (sin ellas el flujo sigue, en silencio)."
