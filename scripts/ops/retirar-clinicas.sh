#!/usr/bin/env bash
# Retira del servidor las dos clínicas que ya salieron del desarrollo activo:
# las saca del arranque, respalda sus directorios y los borra.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/retirar-clinicas.sh`.
#
# Deliberadamente NO toca Caddy: sacar los vhosts es una tarea aparte
# (`caddy-sync-force`). Si se hiciera acá, el sitio quedaría sirviendo un 502
# sin que nadie lo haya decidido.
#
# No toca nada fuera de /srv/clinicas ni de systemd, y no mira las hojas de
# cálculo ni las cuentas publicitarias: esos datos no son nuestros.

set -euo pipefail

# Lista cerrada a propósito: esta tarea existe para estas dos y para nadie más.
RETIRADAS=(sanchez-arranz dentalara fades)
# Las seis vivas: si alguna no está active, no se desactiva ni se borra nada.
VIVAS=(goi doctor-touron barbara-lizaur trinidad-fonolla kp-dental lahera-dental jane-doe)

echo "==> comprobando las seis vivas antes de tocar nada"
caidas=()
for s in "${VIVAS[@]}"; do
  estado=$(systemctl is-active "clinica-$s.service" 2>/dev/null || true)
  printf '  %-20s %s\n' "$s" "${estado:-not-found}"
  if [ "$estado" != active ]; then caidas+=("$s"); fi
done
if [ "${#caidas[@]}" -gt 0 ]; then
  echo "PARA: estas clínicas vivas no están active: ${caidas[*]}" >&2
  echo "no se desactivó ni se borró nada" >&2
  exit 1
fi

echo "==> parando y desactivando las retiradas"
for s in "${RETIRADAS[@]}"; do
  unit="clinica-$s.service"
  # Idempotente: si la unidad ya no existe, disable falla y se informa.
  if sudo systemctl disable --now "$unit" 2>&1 | sed 's/^/  /'; then
    :
  else
    echo "  $unit: ya no estaba habilitada"
  fi
  printf '  %-20s %s\n' "$s" "$(systemctl is-active "$unit" 2>/dev/null || echo not-found)"
done

echo "==> respaldo"
respaldo="/root/respaldo-clinicas-retiradas-$(date +%F).tgz"
if sudo test -e "$respaldo"; then
  respaldo="/root/respaldo-clinicas-retiradas-$(date +%F-%H%M%S).tgz"
  echo "  ya había un respaldo de hoy; se escribe uno nuevo para no pisarlo"
fi
presentes=()
for s in "${RETIRADAS[@]}"; do
  if sudo test -d "/srv/clinicas/$s"; then presentes+=("$s"); fi
done
if [ "${#presentes[@]}" -gt 0 ]; then
  sudo tar czf "$respaldo" -C /srv/clinicas "${presentes[@]}"
  echo "  contenido (primeras 8 entradas):"
  # `sed -n 1,8p` y no `head`: con `set -o pipefail`, head cierra la tubería y tar
  # muere con SIGPIPE (141), que aborta el script justo después de respaldar.
  sudo tar tzf "$respaldo" | sed -n '1,8p' | sed 's/^/    /'
  echo "  archivo: $respaldo"
  echo "  tamaño: $(sudo du -h "$respaldo" | cut -f1)"
else
  echo "  nada que respaldar: los directorios ya no están"
fi

echo "==> borrando los directorios de las retiradas"
for s in "${RETIRADAS[@]}"; do
  if sudo test -d "/srv/clinicas/$s"; then
    sudo rm -rf "/srv/clinicas/$s"
    echo "  borrado /srv/clinicas/$s"
  else
    echo "  /srv/clinicas/$s ya no existía"
  fi
done

echo "==> estado final"
systemctl list-units 'clinica-*' --all --no-legend | sed 's/^/  /'
echo "==> quedan en /srv/clinicas"
sudo ls -1 /srv/clinicas | sed 's/^/  /'
