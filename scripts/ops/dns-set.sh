#!/usr/bin/env bash
# Asegura que $SERVICIO.publiparadentistas.com tenga un registro A a la IP del
# VPS ($VPS_HOST), con `proxied: false` (DNS only) y TTL auto. Idempotente y
# conservador:
#
#   - si no existe registro, lo crea;
#   - si existe uno del tipo equivocado (CNAME) o un A con otra IP, borra SÓLO
#     ese registro diciendo qué había antes y crea el correcto;
#   - si ya está correcto, no toca nada y lo dice.
#
# Nunca toca MX, TXT, AAAA ni ningún otro nombre: sólo actúa sobre el nombre
# EXACTO pedido, y dentro de él sólo sobre sus registros A y CNAME. Aunque la
# API ignorase el filtro `name`, el filtro exacto se repite al leer la
# respuesta: un registro de otro host no puede colarse en el plan.
#
# Corre en el RUNNER (aquí, no en el servidor): `ops.yml` pone el token y la IP
# en el entorno del paso desde los secretos, nunca como argumento.
# Invocado desde .github/workflows/ops.yml: `bash scripts/ops/dns-set.sh`.
#
# Ojo con el input `servicio`: ahí viaja el NOMBRE DEL HOST sin dominio
# (`barbara-lizaur`), no el nombre del servicio systemd (`clinica-barbara-lizaur`,
# que también crearía un host, éste inexistente, apuntando al VPS).

set -euo pipefail

ZONA="64f08b253d965f40d3023bb75dcdea5f"
API="https://api.cloudflare.com/client/v4/zones/${ZONA}/dns_records"
DOMINIO="publiparadentistas.com"
POR_PAGINA=10

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  echo "falta el secreto CLOUDFLARE_API_TOKEN; lo pone ops.yml en el entorno del paso" >&2
  exit 1
fi
if [ -z "${VPS_HOST:-}" ]; then
  echo "falta el secreto VPS_HOST (la IP del VPS): es el destino del registro A" >&2
  exit 1
fi
if ! printf '%s' "${SERVICIO:-}" | grep -qE '^[a-z0-9-]{1,64}$'; then
  echo "falta o no vale SERVICIO (nombre del host sin dominio, p. ej. barbara-lizaur): ${SERVICIO:-<vacio>}" >&2
  exit 1
fi
if ! printf '%s' "$VPS_HOST" | grep -qE '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'; then
  echo "VPS_HOST no es una IPv4: un registro A necesita una dirección, no un nombre" >&2
  exit 1
fi

FQDN="${SERVICIO}.${DOMINIO}"

CUERPO="$(mktemp)"
PLAN="$(mktemp)"
trap 'rm -f "$CUERPO" "$PLAN"' EXIT

# Llama a la API con el token en la cabecera (nunca como argumento ni en un
# log) y deja el cuerpo en $CUERPO; imprime el código HTTP.
api() {
  local metodo=$1 url=$2 datos=${3:-}
  local args=(-sS --max-time 30 -o "$CUERPO" -w '%{http_code}' -X "$metodo"
    -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}"
    -H "Accept: application/json")
  if [ -n "$datos" ]; then
    args+=(-H "Content-Type: application/json" --data "$datos")
  fi
  curl "${args[@]}" "$url"
}

# Cualquier error de la API es un fallo en rojo, con el código y el mensaje de
# Cloudflare: son los que dicen qué pasa (permisos, parámetros, estado).
exigir_exito() {
  local que=$1 codigo=$2
  CF_CUERPO="$CUERPO" CF_CODIGO="$codigo" CF_QUE="$que" node -e '
const fs = require("node:fs");
const leido = JSON.parse(fs.readFileSync(process.env.CF_CUERPO, "utf8"));
if (process.env.CF_CODIGO === "200" && leido.success === true) process.exit(0);
const detalles = Array.isArray(leido.errors) && leido.errors.length > 0
  ? leido.errors.map((e) => "codigo " + e.code + ": " + e.message).join("; ")
  : "sin detalle en la respuesta";
process.stderr.write("Cloudflare rechazo " + process.env.CF_QUE + " (HTTP " + process.env.CF_CODIGO + "): " + detalles + "\n");
process.exit(1);
'
}

if ! codigo="$(api GET "${API}?name=${FQDN}&per_page=${POR_PAGINA}")"; then
  echo "la API de Cloudflare no respondio al consultar ${FQDN} (red caida o token rechazado)" >&2
  exit 1
fi
exigir_exito "la consulta de ${FQDN}" "$codigo"

# El plan se decide leyendo la respuesta, no adivinando: `CORRECTO` o `CAMBIAR`
# y, debajo, una línea por acción (BORRAR / CREAR) y por registro visto que esta
# tarea NO debe tocar (AJENO: MX, TXT, AAAA y demás).
CF_CUERPO="$CUERPO" CF_FQDN="$FQDN" CF_IP="$VPS_HOST" node -e '
const fs = require("node:fs");
const fqdn = process.env.CF_FQDN;
const ip = process.env.CF_IP;
const leido = JSON.parse(fs.readFileSync(process.env.CF_CUERPO, "utf8"));
const todos = Array.isArray(leido.result) ? leido.result : [];
// Filtro exacto local: sólo el nombre pedido, aunque la API devuelva más.
const delNombre = todos.filter((r) => r.name === fqdn);
const reemplazables = delNombre.filter((r) => r.type === "A" || r.type === "CNAME");
const ajenos = delNombre.filter((r) => r.type !== "A" && r.type !== "CNAME");
const correcto = reemplazables.find((r) => r.type === "A"
  && r.content === ip && r.proxied === false && r.ttl === 1) || null;
const sobran = reemplazables.filter((r) => r !== correcto);
// Sin id no se puede borrar de forma segura: mejor parar que pedir un DELETE
// sobre una URL a medias.
for (const r of sobran) {
  if (!r.id) {
    process.stderr.write("Cloudflare devolvio un registro sin id para " + fqdn + ": no se toca nada\n");
    process.exit(1);
  }
}
const lineas = [sobran.length === 0 && correcto !== null ? "CORRECTO" : "CAMBIAR"];
for (const r of sobran) {
  lineas.push(["BORRAR", r.id, r.type, r.content, String(r.proxied === true), String(r.ttl)].join("\t"));
}
if (correcto === null) lineas.push("CREAR");
for (const r of ajenos) {
  lineas.push(["AJENO", r.type, r.name, r.content].join("\t"));
}
process.stdout.write(lineas.join("\n") + "\n");
' > "$PLAN"

accion="$(head -n 1 "$PLAN")"

while IFS=$'\t' read -r verbo tipo nombre contenido; do
  if [ "$verbo" = "AJENO" ]; then
    echo "no se toca: ${tipo} ${nombre} -> ${contenido} (fuera del alcance de esta tarea)"
  fi
done < "$PLAN"

if [ "$accion" = "CORRECTO" ]; then
  echo "${FQDN} ya estaba correcto: A -> ${VPS_HOST}, DNS only, TTL auto. No se toco nada."
  exit 0
fi

# Primero se quita lo que estorba y después se crea: Cloudflare no admite un A
# junto a un CNAME con el mismo nombre (error 81057), así que el orden no es
# opcional.
while IFS=$'\t' read -r verbo id tipo contenido proxied ttl; do
  [ "$verbo" = "BORRAR" ] || continue
  echo "habia: ${tipo} ${FQDN} -> ${contenido} (proxied: ${proxied}, ttl: ${ttl}); se reemplaza por el A correcto"
  if ! codigo="$(api DELETE "${API}/${id}")"; then
    echo "la API de Cloudflare no respondio al borrar el registro ${id} de ${FQDN}" >&2
    exit 1
  fi
  exigir_exito "el borrado del registro ${id} de ${FQDN}" "$codigo"
done < "$PLAN"

if grep -qx 'CREAR' "$PLAN"; then
  # El JSON lo arma node: así el nombre y la IP quedan escapados y la forma del
  # registro (A, TTL auto, DNS only) es una sola, escrita una sola vez.
  datos="$(CF_FQDN="$FQDN" CF_IP="$VPS_HOST" node -e '
const datos = {
  type: "A",
  name: process.env.CF_FQDN,
  content: process.env.CF_IP,
  ttl: 1,
  proxied: false,
};
process.stdout.write(JSON.stringify(datos));
')"
  if ! codigo="$(api POST "$API" "$datos")"; then
    echo "la API de Cloudflare no respondio al crear el registro de ${FQDN}" >&2
    exit 1
  fi
  exigir_exito "la creacion del registro A de ${FQDN}" "$codigo"
  echo "creado: A ${FQDN} -> ${VPS_HOST}, DNS only, TTL auto"
fi
