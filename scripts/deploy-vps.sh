#!/usr/bin/env bash
#
# Despliegue de las nueve clínicas al VPS propio (Oracle, 130.61.140.170).
#
# Lo lanza .github/workflows/deploy-vps.yml en cada push a `main` y a mano con
# `workflow_dispatch`. Es independiente de `.github/workflows/ci.yml`: aquel
# publica en Cloudflare Pages y este en el servidor; ninguno depende del otro.
#
# El servidor ya estaba montado a mano (ver `.tmp/deploy-servidor.md`): cada
# clínica vive en `/srv/clinicas/<slug>` con `dist/`, `node_modules/`,
# `package.json` y el unit `clinica-<slug>.service` (puertos 3001…3009, usuario
# `clinica`, Caddy delante). Este script no monta nada: sólo reemplaza el build.
#
# Qué hace, en este orden:
#   1. `npm ci` (dependencias completas, para poder compilar).
#   2. Por clínica: `DEPLOY_TARGET=node CLINIC=<slug> npm run build` y se
#      guarda ese `dist/` en un directorio temporal FUERA del repo.
#   3. `npm ci --omit=dev` en un directorio aparte: dependencias de producción.
#   4. Preflight por SSH: sudo sin contraseña, rsync, node y los nueve
#      directorios del servidor.
#   5. Por clínica: sube el `dist` por rsync a un staging del servidor, sustituye
#      `dist/` y —sólo si cambió `package.json`/`package-lock.json`—
#      `node_modules/`, reinicia el servicio y comprueba la salud: primero la
#      app en su puerto de loopback (`PORT` del propio servicio o, si la unidad
#      no lo declara, el `reverse_proxy` del bloque de ese host en
#      `/etc/caddy/Caddyfile`), después Caddy de cara al visitante. Si la app no
#      da 200, revierte y termina en rojo; un 308 de Caddy con la app sana es
#      «TLS pendiente» y sólo se avisa.
#   6. Comprobación externa final: cada clínica objetivo (TARGETS) responde 200
#      por su host, primero por HTTPS con `--resolve` a la IP del VPS y, si no
#      hay TLS todavía, por HTTP con la cabecera `Host`. Un 308 en ese camino
#      http se reporta como «TLS pendiente», no como fallo.
#
# Por qué la sonda mira primero la app y después Caddy: con TLS activo, Caddy
# contesta el redirect a HTTPS sin mirar si el proceso Node está vivo, así que
# un redirect dado por bueno deja el despliegue en verde con el sitio caído —el
# fallo silencioso que este script tiene que detectar—. Pero un 308 tampoco
# puede ser rojo por sí solo: en una clínica nueva el DNS todavía apunta a
# Cloudflare, ACME no puede emitir el certificado y Caddy sólo contesta el
# redirect. La regla es «origen sano + TLS pendiente = verde con aviso», no
# «cualquier 308 es verde».
#
# Por qué el puerto se busca también en el Caddyfile: la unidad de una clínica
# nueva puede no declarar `PORT` (ni `Environment` ni `EnvironmentFile`), y sin
# puerto el sondeo cae al camino estricto por Caddy donde un 308 sin certificado
# —el DNS de la clínica nueva aún no apunta al VPS— tumba un build sano. El
# bloque del host en `/etc/caddy/Caddyfile` es la fuente de verdad de qué puerto
# sirve cada host y ya es la referencia de todo lo demás (`caddy-sync` aplica
# ese archivo), así que de ahí se saca el puerto antes de rendirse.
#
# Por qué un rename y no `rsync --delete` directo sobre `dist/`: escribir el
# build nuevo sobre el que se está sirviendo deja, durante toda la
# transferencia, una mezcla de build viejo con assets nuevos (y un 500 en cuanto
# alguien pida un asset que todavía no llegó). Con el swap, el proceso sólo ve
# el build completo anterior o el build completo nuevo.
#
# Uso:
#   scripts/deploy-vps.sh [--dry-run] [--clinic SLUG]... [--skip-install] [--skip-build]
#
# Entorno (los tres primeros son secrets del repo):
#   VPS_HOST           IP o nombre del servidor            (obligatorio)
#   VPS_USER           usuario SSH con sudo sin contraseña (por defecto ubuntu)
#   VPS_SSH_KEY_FILE   ruta de la clave privada            (obligatorio)
#   VPS_ZONE           zona de los dominios de clínica     (por defecto,
#                      publiparadentistas.com)
#   DEPLOY_ROOT        raíz en el servidor                 (por defecto /srv/clinicas)
#   STAGING_ROOT       directorio de staging               (por defecto $DEPLOY_ROOT/.deploy)
#
# Códigos de salida: 0 todo desplegado y respondiendo 200; 1 algún despliegue
# falló (y se revirtió lo que se había tocado); 2 uso o precondiciones
# incumplidas, sin haber tocado el servidor.
#
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

DEPLOY_ROOT="${DEPLOY_ROOT:-/srv/clinicas}"
STAGING_ROOT="${STAGING_ROOT:-$DEPLOY_ROOT/.deploy}"
VPS_USER="${VPS_USER:-ubuntu}"
VPS_HOST="${VPS_HOST:-}"
VPS_SSH_KEY_FILE="${VPS_SSH_KEY_FILE:-}"
VPS_ZONE="${VPS_ZONE:-}"

# Las nueve clínicas desplegadas, en el orden de puertos 3001…3009. Es el mismo
# conjunto que `ALLOWED_CLINICS` de src/config/clinic.ts sin `template`, que es
# el molde sin proyecto (ni servicio) y por eso no se despliega. El orden importa
# sólo para leer el resumen; el despliegue es secuencial y fail-fast.
CLINICS=(goi sanchez-arranz dentalara doctor-touron fades barbara-lizaur trinidad-fonolla kp-dental lahera-dental)

DRY_RUN=0
DO_INSTALL=1
DO_BUILD=1
SELECTED=()

log() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

usage() {
  sed -n '/^# Uso:/,/^# Códigos de salida:/p' "$0" | sed 's/^# \{0,1\}//'
}

while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --skip-install) DO_INSTALL=0 ;;
    --skip-build) DO_BUILD=0 ;;
    --clinic)
      [[ $# -ge 2 ]] || die "--clinic necesita un slug"
      IFS=',' read -r -a _slugs <<<"$2"
      SELECTED+=("${_slugs[@]}")
      shift
      ;;
    --clinic=*)
      IFS=',' read -r -a _slugs <<<"${1#--clinic=}"
      SELECTED+=("${_slugs[@]}")
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "opción desconocida: $1 (ver --help)" ;;
  esac
  shift
done

in_list() {
  local needle="$1" item
  shift
  for item in "$@"; do [[ "$item" == "$needle" ]] && return 0; done
  return 1
}

if ((${#SELECTED[@]})); then
  for slug in "${SELECTED[@]}"; do
    in_list "$slug" "${CLINICS[@]}" || die "clínica desconocida: $slug (válidas: ${CLINICS[*]})"
  done
  TARGETS=("${SELECTED[@]}")
else
  TARGETS=("${CLINICS[@]}")
fi

# Una sola zona para los nueve dominios.
#
# El literal vive acá, no en otro script: antes se importaba de
# `scripts/dns-expectations.mjs`, y al eliminarse ese archivo con los monitores,
# el despliegue se quedó sin zona y falló en todas las clínicas de golpe.
# Una dependencia menos es un fallo menos.
DEFAULT_VPS_ZONE="publiparadentistas.com"

resolve_zone() {
  if [[ -n "$VPS_ZONE" ]]; then
    printf '%s' "$VPS_ZONE"
    return 0
  fi
  printf '%s' "$DEFAULT_VPS_ZONE"
}

SSH_OPTS=()

setup_connection() {
  [[ -n "$VPS_HOST" ]] || die "falta VPS_HOST"
  [[ -n "$VPS_SSH_KEY_FILE" ]] || die "falta VPS_SSH_KEY_FILE"
  [[ -r "$VPS_SSH_KEY_FILE" ]] || die "no se puede leer VPS_SSH_KEY_FILE ($VPS_SSH_KEY_FILE)"
  command -v ssh >/dev/null || die "falta ssh"
  command -v rsync >/dev/null || die "falta rsync (necesario para subir dist y node_modules)"
  VPS_ZONE="$(resolve_zone)" || true
  [[ "$VPS_ZONE" =~ ^[A-Za-z0-9.-]+$ ]] || die "no se pudo resolver la zona de los dominios (VPS_ZONE)"
  SSH_OPTS=(
    -i "$VPS_SSH_KEY_FILE"
    -o BatchMode=yes
    -o StrictHostKeyChecking=accept-new
    -o ConnectTimeout=20
    -o ServerAliveInterval=15
    -o ServerAliveCountMax=4
  )
}

remote() { printf '%s@%s' "$VPS_USER" "$VPS_HOST"; }

ssh_run() {
  ssh "${SSH_OPTS[@]}" "$(remote)" "$@"
}

# Los scripts que corren en el servidor van por stdin y no como fichero: el
# servidor no gana un script que actualizar, y así el texto es el mismo que se
# imprime en --dry-run.
run_remote() {
  local script="$1"
  shift
  if ((DRY_RUN)); then
    printf '  [dry-run] ssh %s bash -s -- %s\n' "$(remote)" "$*"
    return 0
  fi
  printf '%s' "$script" | ssh_run bash -s -- "$@"
}

remote_preflight_script() {
  cat <<'REMOTE'
set -euo pipefail
root=$1; staging=$2; shift 2

[ "$(id -u)" -ne 0 ] || { echo "ERROR: ejecutar como el usuario SSH, no como root" >&2; exit 1; }
sudo -n true 2>/dev/null || { echo "ERROR: $USER no tiene sudo sin contraseña" >&2; exit 1; }
command -v rsync >/dev/null || { echo "ERROR: falta rsync en el servidor" >&2; exit 1; }
node -v >/dev/null || { echo "ERROR: falta node en el servidor" >&2; exit 1; }
[ -d "$root" ] || { echo "ERROR: no existe $root" >&2; exit 1; }

# Staging escribible por el usuario SSH (el swap final sí necesita sudo).
sudo install -d -m 0755 -o "$USER" -g "$(id -gn)" "$staging"

for slug in "$@"; do
  [ -d "$root/$slug" ] || { echo "ERROR: no existe $root/$slug" >&2; exit 1; }
  # Tener build o no NO aborta: el primer despliegue de una clínica nueva es el
  # que crea `dist/`. Se distinguen dos casos para el log, pero los dos siguen
  # adelante: el deploy reemplaza el `dist` entero.
  if [ -f "$root/$slug/dist/server/entry.mjs" ]; then
    :
  elif [ -d "$root/$slug/dist" ]; then
    printf 'aviso %s: build actual incompleto (%s/%s/dist/server/entry.mjs no existe); el despliegue lo reemplaza\n' \
      "$slug" "$root" "$slug" >&2
  else
    printf 'aviso %s: sin build actual (primer despliegue de la clínica); el despliegue lo crea\n' \
      "$slug" >&2
  fi
  systemctl cat "clinica-$slug.service" >/dev/null 2>&1 || { echo "ERROR: no existe clinica-$slug.service" >&2; exit 1; }
  # hash actual del manifiesto de dependencias: decide si hay que subir node_modules
  printf '%s\t%s\n' "$slug" "$(sudo cat "$root/$slug/.lock-hash" 2>/dev/null || true)"
done
REMOTE
}

remote_deploy_script() {
  cat <<'REMOTE'
set -euo pipefail
slug=$1; lock_hash=$2; root=$3; staging=$4; zone=$5; need_deps=$6
dir="$root/$slug"
unit="clinica-$slug"
# 1 si había un build anterior en dist/ antes del swap. Decide si una
# reversión puede devolver algo o si es el primer despliegue.
previo=0

fail() { printf 'ERROR %s: %s\n' "$slug" "$*" >&2; }

[ -d "$dir" ] || { fail "no existe $dir"; exit 1; }
[ -f "$staging/dist-$slug/server/entry.mjs" ] || { fail "el dist subido no tiene server/entry.mjs"; exit 1; }

# El servicio tiene Restart=always: «activo» no basta, hay que ver un 200 real.
# La salud la define la APP, no Caddy: con TLS activo, Caddy contesta el
# redirect a HTTPS aunque el proceso Node esté caído, así que «Caddy responde»
# no es una señal de salud. El orden es:
#
# 1. El puerto del propio servicio (`PORT` de `systemctl show -p Environment`, del
#    `EnvironmentFile` de la unidad o, si no lo declara ninguno de los dos, del
#    `reverse_proxy` del bloque de ese host en `/etc/caddy/Caddyfile`) en
#    loopback. Ahí no hay TLS ni Caddy de por medio: un 200 es la app sirviendo.
#    Si el puerto no se puede leer de ninguna de las tres fuentes, la
#    comprobación cae a Caddy y lo dice en el log.
# 2. Caddy, la cara al visitante: HTTPS por 443 con `--resolve` a 127.0.0.1 (el
#    SNI y el certificado son los del host real y no depende de DNS) y, si no
#    da 200, el mismo host por HTTP con `Host:`. Un 200 confirma el camino
#    completo.
# 3. Con el origen sano, un redirect de Caddy (308) es «TLS pendiente»: el
#    certificado ACME no se puede emitir mientras el DNS del host no apunte al
#    VPS. Eso NO revierte el despliegue; se avisa. Cualquier otro código de
#    Caddy con el origen sano sí es un fallo.
healthy() {
  local code https_code http_code port motivo=""
  local caddyfile="${CADDYFILE:-/etc/caddy/Caddyfile}"

  # `PORT=` puede venir en `Environment=` o en el `EnvironmentFile` de la
  # unidad (root:root 0600, de ahí el `sudo`).
  port_from_file() {
    local valor
    valor="$(sudo sed -n 's/^[[:space:]]*PORT=//p' "$1" 2>/dev/null | tail -n 1 || true)"
    if [ -z "$valor" ]; then
      valor="$(sed -n 's/^[[:space:]]*PORT=//p' "$1" 2>/dev/null | tail -n 1 || true)"
    fi
    printf '%s' "$valor" | tr -cd '0-9'
  }

  service_port() {
    local linea fichero puerto=""
    linea="$(systemctl show -p Environment "$unit" 2>/dev/null || true)"
    puerto="$(printf '%s\n' "$linea" | sed 's/^Environment=//' | tr ' ' '\n' |
      sed -n 's/^PORT=//p' | head -n 1 | tr -cd '0-9')"
    if [ -z "$puerto" ]; then
      for fichero in $(systemctl show -p EnvironmentFiles "$unit" 2>/dev/null |
        sed 's/(ignore_errors=[^)]*)//g'); do
        puerto="$(port_from_file "$fichero")"
        if [ -n "$puerto" ]; then break; fi
      done
    fi
    printf '%s' "$puerto"
  }

  # Segunda fuente: el bloque del host en el Caddyfile. Ahí está declarado a qué
  # upstream de loopback proxya cada sitio, así que sirve justo cuando la unidad
  # no expone `PORT`. Se localiza el bloque por su cabecera —admite varios hosts
  # separados por comas, con o sin esquema— y el puerto se lee del `reverse_proxy`
  # de ESE bloque, no del primero del archivo. Los comentarios se ignoran y las
  # llaves anidadas (`handle`, `handle_errors`, placeholders como `{path}`)
  # cuentan para no salir del bloque.
  caddyfile_port() {
    local texto puerto=""
    [ -f "$caddyfile" ] || return 0
    if [ -r "$caddyfile" ]; then
      texto="$(cat "$caddyfile" 2>/dev/null || true)"
    else
      texto="$(sudo cat "$caddyfile" 2>/dev/null || true)"
    fi
    [ -n "$texto" ] || return 0
    puerto="$(printf '%s\n' "$texto" | awk -v host="$slug.$zone" '
      function limpiar(s) { sub(/#.*/, "", s); return s }
      function normalizar(t) {
        sub(/^https?:\/\//, "", t)
        sub(/\/.*$/, "", t)
        sub(/:[0-9]+$/, "", t)
        return t
      }
      function sirve(cabecera, partes, n, i) {
        n = split(cabecera, partes, /[,[:space:]]+/)
        for (i = 1; i <= n; i++) {
          if (partes[i] != "" && normalizar(partes[i]) == host) return 1
        }
        return 0
      }
      function puerto_de(linea, p) {
        if (match(linea, /127\.0\.0\.1:[0-9]+/)) {
          p = substr(linea, RSTART, RLENGTH)
          sub(/^[0-9.]+:/, "", p)
          return p
        }
        return ""
      }
      {
        linea = limpiar($0)
        if (profundidad == 0) {
          if (linea !~ /\{/) {
            if (linea ~ /[^[:space:]]/) pendiente = linea
            next
          }
          cabecera = linea
          sub(/\{.*/, "", cabecera)
          if (cabecera !~ /[^[:space:]]/) cabecera = pendiente
          pendiente = ""
          dentro = sirve(cabecera)
          copia = linea; abre = gsub(/\{/, "", copia)
          copia = linea; cierra = gsub(/\}/, "", copia)
          profundidad = abre - cierra
          if (profundidad < 0) profundidad = 0
          if (dentro) {
            p = puerto_de(linea)
            if (p != "") { print p; exit }
          }
          next
        }
        copia = linea; abre = gsub(/\{/, "", copia)
        copia = linea; cierra = gsub(/\}/, "", copia)
        if (dentro && linea ~ /reverse_proxy/) {
          p = puerto_de(linea)
          if (p != "") { print p; exit }
        }
        profundidad = profundidad + abre - cierra
        if (profundidad <= 0) { profundidad = 0; dentro = 0 }
      }
    ' || true)"
    printf '%s' "$puerto" | tr -cd '0-9'
  }

  port="$(service_port || true)"
  if [ -z "$port" ]; then
    port="$(caddyfile_port || true)"
    if [ -n "$port" ]; then
      printf 'aviso %s: puerto %s leído del Caddyfile (%s) para %s.%s; %s.service no declara PORT\n' \
        "$slug" "$port" "$caddyfile" "$slug" "$zone" "$unit" >&2
    else
      printf 'aviso %s: no se pudo leer PORT de %s.service (ni Environment ni EnvironmentFile) ni del Caddyfile (%s); la comprobación cae a Caddy\n' \
        "$slug" "$unit" "$caddyfile" >&2
    fi
  fi

  motivo="el servicio $unit no está activo"
  for _ in $(seq 1 40); do
    if systemctl is-active --quiet "$unit"; then
      if [ -n "$port" ]; then
        code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
          "http://127.0.0.1:$port/" || true)
        if [ "$code" = "200" ]; then
          https_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
            --resolve "$slug.$zone:443:127.0.0.1" "https://$slug.$zone/" || true)
          if [ "$https_code" = "200" ]; then return 0; fi
          http_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
            -H "Host: $slug.$zone" http://127.0.0.1/ || true)
          if [ "$http_code" = "200" ]; then return 0; fi
          if [ "$https_code" = "308" ] || [ "$http_code" = "308" ]; then
            printf 'aviso %s: la app responde 200 en 127.0.0.1:%s y Caddy contesta un redirect (https %s, http %s): TLS pendiente para %s.%s (el DNS de este host todavía no apunta al VPS). NO es un fallo del build; el certificado se emitirá cuando el DNS apunte.\n' \
              "$slug" "$port" "$https_code" "$http_code" "$slug" "$zone" >&2
            return 0
          fi
          motivo="la app responde 200 en 127.0.0.1:$port pero Caddy no da 200 para $slug.$zone (https $https_code, http $http_code)"
        else
          motivo="la app no responde 200 en 127.0.0.1:$port (HTTP $code)"
        fi
      else
        code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
          --resolve "$slug.$zone:443:127.0.0.1" "https://$slug.$zone/" || true)
        if [ "$code" != "200" ]; then
          code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
            -H "Host: $slug.$zone" http://127.0.0.1/ || true)
        fi
        if [ "$code" = "200" ]; then return 0; fi
        motivo="Caddy no da 200 para $slug.$zone (HTTP $code)"
      fi
    fi
    sleep 2
  done
  printf 'aviso %s: %s\n' "$slug" "$motivo" >&2
  return 1
}

restore() {
  local habia_previo=0
  if [ -d "$dir/dist.prev" ]; then habia_previo=1; fi
  sudo rm -rf "$dir/dist.bad"
  if [ -d "$dir/dist" ]; then sudo mv "$dir/dist" "$dir/dist.bad"; fi
  if [ "$habia_previo" = "1" ]; then
    sudo mv "$dir/dist.prev" "$dir/dist"
  else
    # Primer despliegue: no existe build anterior. Se retira el build nuevo y
    # no se deja un `dist.prev` inexistente como falsa «reversión».
    printf 'aviso %s: no había build anterior que restaurar; se retira el dist nuevo\n' "$slug" >&2
  fi
  if [ "$need_deps" = "1" ] && [ -d "$dir/node_modules.prev" ]; then
    sudo rm -rf "$dir/node_modules.bad"
    if [ -d "$dir/node_modules" ]; then sudo mv "$dir/node_modules" "$dir/node_modules.bad"; fi
    sudo mv "$dir/node_modules.prev" "$dir/node_modules"
  fi
  sudo systemctl restart "$unit"
  sudo rm -rf "$dir/dist.bad" "$dir/node_modules.bad"
}

# 1. Dependencias de producción SÓLO si cambió el manifiesto. Se copian con
#    hardlinks desde el staging: nueve copias de 339 MB no caben como copias
#    reales y los ficheros son idénticos para las nueve clínicas.
if [ "$need_deps" = "1" ]; then
  [ -d "$staging/node_modules" ] || { fail "faltan las dependencias de producción en el staging"; exit 1; }
  sudo rm -rf "$staging/nm-$slug"
  cp -al "$staging/node_modules/." "$staging/nm-$slug/"
  sudo rm -rf "$dir/node_modules.prev"
  # Primer despliegue de una clínica nueva: todavía no hay node_modules que apartar.
  if [ -d "$dir/node_modules" ]; then sudo mv "$dir/node_modules" "$dir/node_modules.prev"; fi
  sudo mv "$staging/nm-$slug" "$dir/node_modules"
  sudo install -m 0644 "$staging/package.json" "$dir/package.json"
  sudo install -m 0644 "$staging/package-lock.json" "$dir/package-lock.json"
  printf '%s' "$lock_hash" | sudo tee "$dir/.lock-hash" >/dev/null
fi

# 2. dist: el build nuevo entra por un rename atómico; el anterior queda como
#    dist.prev para poder volver atrás a mano.
sudo rm -rf "$dir/dist.next"
sudo mv "$staging/dist-$slug" "$dir/dist.next"
sudo rm -rf "$dir/dist.prev"
# Primer despliegue de una clínica nueva: puede no haber dist/ anterior. Se
# aparta sólo si existe, así no queda un dist.prev a medias.
if [ -d "$dir/dist" ]; then sudo mv "$dir/dist" "$dir/dist.prev"; previo=1; fi
sudo mv "$dir/dist.next" "$dir/dist"

# 3. Reinicio y comprobación real.
sudo systemctl restart "$unit"
if ! healthy; then
  if [ "$previo" = "1" ]; then
    fail "no da 200 tras reiniciar; revirtiendo al build anterior"
  else
    fail "no da 200 tras reiniciar; primer despliegue de $slug, no hay build anterior que restaurar"
  fi
  restore
  if [ "$previo" != "1" ]; then
    fail "primer despliegue: el dist nuevo se retiró y $unit queda parado hasta que un build pase la sonda"
  elif healthy; then
    fail "revertido: con el build anterior vuelve a dar 200"
  else
    fail "la reversión TAMPOCO da 200: hay que mirarlo a mano en el servidor"
    systemctl status --no-pager --lines=0 "$unit" >&2 || true
  fi
  exit 1
fi

if [ "$need_deps" = "1" ]; then sudo rm -rf "$dir/node_modules.prev"; fi
printf 'ok %s %s\n' "$slug" "$(systemctl is-active "$unit")"
REMOTE
}

# --- 1. Compilar ------------------------------------------------------------

build_all() {
  if ((DO_INSTALL)); then
    log '==> npm ci (dependencias completas, para compilar)'
    npm ci --no-audit --no-fund
  fi
  for slug in "${TARGETS[@]}"; do
    log "==> build $slug (DEPLOY_TARGET=node)"
    DEPLOY_TARGET=node CLINIC="$slug" npm run build
    [[ -f dist/server/entry.mjs ]] || die "el build de $slug no generó dist/server/entry.mjs"
    rm -rf "$WORK/dist-$slug"
    mv dist "$WORK/dist-$slug"
  done
}

prod_deps() {
  log '==> npm ci --omit=dev (dependencias de producción)'
  mkdir -p "$WORK/prod"
  cp package.json package-lock.json "$WORK/prod/"
  (cd "$WORK/prod" && npm ci --omit=dev --no-audit --no-fund)
  [[ -d "$WORK/prod/node_modules" ]] || die 'no se instalaron las dependencias de producción'
}

lock_hash() {
  local file
  {
    cat package.json
    cat package-lock.json
  } >"$WORK/manifiesto"
  file="$WORK/manifiesto"
  if command -v sha256sum >/dev/null; then
    sha256sum "$file" | cut -d' ' -f1
  else
    shasum -a 256 "$file" | cut -d' ' -f1
  fi
}

# --- 2. Subir y desplegar ---------------------------------------------------

main() {
  local started=$SECONDS
  local current need_deps summary=() deploy_ok=0
  local -A CURRENT_HASH=()

  if ((DRY_RUN)); then
    log '==> DRY RUN: no se compila, no se conecta y no se toca el servidor'
    VPS_ZONE="$(resolve_zone)" || true
    [[ "$VPS_ZONE" =~ ^[A-Za-z0-9.-]+$ ]] || VPS_ZONE='<zona>'
  else
    setup_connection
  fi

  if ((DRY_RUN)); then
    log "==> npm ci"
    for slug in "${TARGETS[@]}"; do
      log "==> DEPLOY_TARGET=node CLINIC=$slug npm run build  ->  dist/server/entry.mjs"
    done
    log '==> npm ci --omit=dev  (dependencias de producción, se suben una sola vez)'
  else
    WORK="$(mktemp -d "${TMPDIR:-/tmp}/clinicas-deploy.XXXXXX")"
    trap 'rm -rf "$WORK"' EXIT
    build_all
    prod_deps
  fi

  LOCK_HASH=""
  if ((DRY_RUN)); then
    LOCK_HASH="<sha256 de package.json + package-lock.json>"
  else
    LOCK_HASH="$(lock_hash)"
  fi

  # Preflight: comprueba antes de tocar nada que el servidor está como se espera.
  local preflight
  preflight="$(remote_preflight_script)"
  if ((DRY_RUN)); then
    run_remote "$preflight" "$DEPLOY_ROOT" "$STAGING_ROOT" "${TARGETS[@]}"
  else
    log '==> preflight por SSH'
    while IFS=$'\t' read -r slug current; do
      if [[ -n "$slug" ]]; then CURRENT_HASH[$slug]="$current"; fi
    done < <(printf '%s' "$preflight" | ssh_run bash -s -- "$DEPLOY_ROOT" "$STAGING_ROOT" "${TARGETS[@]}")
  fi

  # Dependencias: se suben sólo si alguna clínica objetivo cambió de manifiesto.
  need_deps=0
  for slug in "${TARGETS[@]}"; do
    if [[ "${CURRENT_HASH[$slug]:-}" != "$LOCK_HASH" ]]; then need_deps=1; fi
  done
  if ((DRY_RUN)); then need_deps=1; fi

  if ((DRY_RUN)); then
    if ((need_deps)); then
      log "==> rsync node_modules de producción -> $(remote):$STAGING_ROOT/node_modules/  (sólo si cambió el manifiesto)"
    fi
    log "==> rsync package.json package-lock.json -> $(remote):$STAGING_ROOT/"
  elif ((need_deps)); then
    log '==> subir dependencias de producción (el manifiesto cambió)'
    rsync -a --delete -e "ssh ${SSH_OPTS[*]}" \
      "$WORK/prod/node_modules/" "$(remote):$STAGING_ROOT/node_modules/"
    rsync -a -e "ssh ${SSH_OPTS[*]}" \
      package.json package-lock.json "$(remote):$STAGING_ROOT/"
  else
    log '==> dependencias de producción sin cambios: no se suben'
  fi

  local script
  script="$(remote_deploy_script)"
  for slug in "${TARGETS[@]}"; do
    log "==> desplegar $slug"
    if ((DRY_RUN)); then
      run_remote "$script" "$slug" "$LOCK_HASH" "$DEPLOY_ROOT" "$STAGING_ROOT" "$VPS_ZONE" "$need_deps"
      continue
    fi
    if ! rsync -az --delete --chmod=D755,F644 -e "ssh ${SSH_OPTS[*]}" \
      "$WORK/dist-$slug/" "$(remote):$STAGING_ROOT/dist-$slug/"; then
      log "ERROR: falló la subida de $slug; el servidor sigue con el build anterior"
      exit 1
    fi
    if ! printf '%s' "$script" | ssh_run bash -s -- \
      "$slug" "$LOCK_HASH" "$DEPLOY_ROOT" "$STAGING_ROOT" "$VPS_ZONE" "$need_deps"; then
      log "ERROR: el despliegue de $slug falló y se revirtió al build anterior"
      exit 1
    fi
    deploy_ok=$((deploy_ok + 1))
  done

  if ((DRY_RUN)); then
    log "==> comprobación externa: 200 por https://<slug>.$VPS_ZONE con --resolve <slug>.$VPS_ZONE:443:${VPS_HOST:-<host>}"
    log '==> respaldo http: 200 con Host: <slug>.<zona> (sólo si esa clínica aún no tiene TLS; un redirect no cuenta)'
    log '==> sonda por clínica: 200 en el puerto del servicio (127.0.0.1:<PORT>, de systemd o del bloque del host en /etc/caddy/Caddyfile); después Caddy. Un 308 con el origen sano es «TLS pendiente» (aviso, no fallo)'
    log '==> resumen en $GITHUB_STEP_SUMMARY (si existe)'
    return 0
  fi

  # Comprobación desde FUERA del servidor: la misma petición que haría un
  # visitante, sin depender de DNS. Primero HTTPS con la IP del VPS y
  # `--resolve` (verifica de paso el certificado del host); si esa clínica aún
  # no tiene TLS, el mismo host por HTTP. Un 200 es lo único que cuenta como
  # verde. Un 308 en el camino http, con la clínica ya desplegada (el gate por
  # clínica exigió 200 en loopback), es «TLS pendiente»: se avisa y no convierte
  # el despliegue en rojo. Cualquier otro código sigue siendo error.
  summary+=("| Clínica | HTTP | Vía | Título servido |")
  summary+=("|---|---|---|---|")
  local body code via title failed=0 tls_pendiente=0
  for slug in "${TARGETS[@]}"; do
    via="https"
    body="$(curl -sS --max-time 15 --resolve "$slug.$VPS_ZONE:443:$VPS_HOST" "https://$slug.$VPS_ZONE/" || true)"
    code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 --resolve "$slug.$VPS_ZONE:443:$VPS_HOST" "https://$slug.$VPS_ZONE/" || true)"
    if [[ "$code" != "200" ]]; then
      # Clínica todavía sin TLS (su bloque de Caddy sigue siendo `http://`).
      # Una que ya tiene TLS contesta otro código aquí y se queda en rojo.
      via="http"
      body="$(curl -sS --max-time 15 -H "Host: $slug.$VPS_ZONE" "http://$VPS_HOST/" || true)"
      code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 -H "Host: $slug.$VPS_ZONE" "http://$VPS_HOST/" || true)"
    fi
    title="$(printf '%s' "$body" | grep -o '<title>[^<]*</title>' | head -1 | sed 's/<\/\?title>//g' || true)"
    [[ -z "$title" ]] && title="—"
    if [[ "$code" != "200" ]]; then
      if [[ "$via" == "http" && "$code" == "308" ]]; then
        # Origen ya verificado 200 por clínica: sólo falta el certificado.
        via="http (TLS pendiente)"
        tls_pendiente=$((tls_pendiente + 1))
        log "AVISO: $slug: TLS pendiente (el DNS de $slug.$VPS_ZONE todavía no apunta al VPS): el build respondió 200 en el servidor, pero Caddy sólo puede contestar el redirect hasta que emita el certificado"
      else
        log "ERROR: $slug no responde 200 desde fuera ($via, HTTP $code)"
        failed=1
      fi
    fi
    summary+=("| $slug | $code | $via | $title |")
  done

  local tabla
  tabla="$(printf '%s\n' "${summary[@]}")"
  log ''
  log '==> comprobación externa (IP del VPS + host, sin DNS)'
  log "$tabla"
  log ''
  if ((tls_pendiente > 0)); then
    log "==> $tls_pendiente clínica(s) con TLS pendiente: el origen respondió 200 y el deploy no se revierte; el certificado se emitirá cuando el DNS del host apunte al VPS"
    log ''
  fi
  log "==> ${deploy_ok}/${#TARGETS[@]} clínicas desplegadas en $((SECONDS - started)) s"

  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    {
      echo '### Despliegue al VPS'
      echo
      echo "Commit: \`${GITHUB_SHA:-local}\`"
      echo
      echo "$tabla"
    } >>"$GITHUB_STEP_SUMMARY"
  fi

  ((failed == 0)) || exit 1
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
