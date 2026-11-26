#!/usr/bin/env bash
# Estado del VPS: qué servicios están vivos. Sólo lee, no toca nada.
# Reporta las clínicas, el panel y los sitios de /srv/otros: si un servicio no
# aparece aquí, el reporte miente por omisión y una caída pasa desapercibida.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/estado.sh`.

set -euo pipefail

# Caddy primero: si está caído no hay sitio, por muy sano que esté el resto.
systemctl is-active caddy || true

# Una fila por servicio, sin repetir aunque llegue por dos vías.
declare -A visto=()
fila() {
  local u=$1
  if [ -n "${visto[$u]:-}" ]; then
    return 0
  fi
  visto[$u]=1
  printf '%-34s %s\n' "$u" "$(systemctl is-active "$u" 2>/dev/null || true)"
}

# Las clínicas, el panel y los dos sitios de /srv/otros que ya están en
# producción. laurachvs y fades-form no empiezan por `clinica-`: sin nombrarlos
# aquí no aparecen.
for u in clinica-*.service panel-publiparadentistas.service laurachvs.service fades-form.service; do
  fila "$u"
done

# Y cualquier otro servicio cuya unidad viva en /srv/otros (WorkingDirectory o
# ExecStart): al dar de alta un sitio nuevo aparece solo, sin editar nada.
for unidad in /etc/systemd/system/*.service; do
  [ -e "$unidad" ] || continue
  if grep -qE '^(WorkingDirectory|ExecStart)=.*/srv/otros/' "$unidad" 2>/dev/null; then
    fila "$(basename "$unidad")"
  fi
done
