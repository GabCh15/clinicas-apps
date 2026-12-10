#!/usr/bin/env bash
# Lista los registros de la zona publiparadentistas.com: nombre | tipo |
# contenido | proxied, ordenados por nombre. Responde «¿a dónde apunta cada
# clínica?» sin abrir el panel de Cloudflare.
#
# SÓLO LECTURA: un GET por página y nada más. Aquí no hay ningún método que
# cree, edite o borre, ni cuerpo que enviar.
#
# Corre en el RUNNER (aquí, no en el servidor): `ops.yml` pone el token en el
# entorno del paso desde `secrets.CLOUDFLARE_API_TOKEN`, nunca como argumento.
# Invocado desde .github/workflows/ops.yml: `bash scripts/ops/dns-list.sh`.

set -euo pipefail

ZONA="64f08b253d965f40d3023bb75dcdea5f"
API="https://api.cloudflare.com/client/v4/zones/${ZONA}/dns_records"
# La API rechaza `per_page` fuera de rango con el error 8000024: el tope real de
# esta zona es 10 (ya nos pasó), así que se pagina de diez en diez.
POR_PAGINA=10

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  echo "falta el secreto CLOUDFLARE_API_TOKEN; lo pone ops.yml en el entorno del paso" >&2
  exit 1
fi

CUERPO="$(mktemp)"
FILAS="$(mktemp)"
trap 'rm -f "$CUERPO" "$FILAS"' EXIT

# Pide una página y deja el cuerpo en $CUERPO; imprime el código HTTP.
pedir() {
  curl -sS --max-time 30 -o "$CUERPO" -w '%{http_code}' \
    -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" \
    -H "Accept: application/json" \
    "$1"
}

pagina=1
total_paginas=1
while [ "$pagina" -le "$total_paginas" ]; do
  if ! codigo="$(pedir "${API}?per_page=${POR_PAGINA}&page=${pagina}")"; then
    echo "la API de Cloudflare no respondio al listar la zona ${ZONA} (red caida o token rechazado)" >&2
    exit 1
  fi
  # Valida la forma de la respuesta y convierte la página en filas de texto.
  # Cualquier error de la API se reporta con su código y su mensaje: los de
  # Cloudflare dicen exactamente qué está mal (token, permisos, parámetros).
  if ! salida="$(CF_CUERPO="$CUERPO" CF_CODIGO="$codigo" CF_PAGINA="$pagina" node -e '
const fs = require("node:fs");
const leido = JSON.parse(fs.readFileSync(process.env.CF_CUERPO, "utf8"));
const codigo = process.env.CF_CODIGO;
if (codigo !== "200" || leido.success !== true) {
  const detalles = Array.isArray(leido.errors) && leido.errors.length > 0
    ? leido.errors.map((e) => "codigo " + e.code + ": " + e.message).join("; ")
    : "sin detalle en la respuesta";
  process.stderr.write("la API de Cloudflare devolvio HTTP " + codigo + " al listar la zona (pagina " + process.env.CF_PAGINA + "): " + detalles + "\n");
  process.exit(1);
}
const paginas = Number((leido.result_info || {}).total_pages);
process.stdout.write("TOTAL_PAGES " + (Number.isFinite(paginas) && paginas > 0 ? paginas : 1) + "\n");
for (const r of Array.isArray(leido.result) ? leido.result : []) {
  process.stdout.write(r.name + " | " + r.type + " | " + r.content + " | " + (r.proxied === true ? "true" : "false") + "\n");
}
')"; then
    exit 1
  fi
  total_paginas="$(printf '%s\n' "$salida" | sed -n '1p' | cut -d' ' -f2)"
  printf '%s\n' "$salida" | tail -n +2 >> "$FILAS"
  echo "pagina ${pagina}/${total_paginas} leida" >&2
  pagina=$((pagina + 1))
done

# Orden por nombre, como se pide: el orden de llegada depende de la paginación.
LC_ALL=C sort -o "$FILAS" "$FILAS"

echo "registros de la zona ${ZONA}: $(grep -c . "$FILAS" || true)"
echo "NOMBRE | TIPO | CONTENIDO | PROXIED"
cat "$FILAS"
