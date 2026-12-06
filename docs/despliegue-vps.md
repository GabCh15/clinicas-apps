# Despliegue al VPS

Un push a `main` despliega. Nada más: no hay builds manuales ni acceso al servidor.

## Qué cuesta cada etapa (medido, 9 clínicas)

| Etapa | Tiempo |
| --- | --- |
| job `test` (suite completa) | ~70 s |
| preflight + `npm ci` | ~9 s |
| **build único** | **~7 s** |
| reparto a las 9 + reinicio + sonda (3 a la vez) | ~46 s |
| comprobación externa | ~7 s |
| **script completo** | **~62 s** |

Un solo build sirve a todas: se compila **sin** `CLINIC` y cada servicio aporta el suyo
al arrancar. Cada clínica imprime su duración en la línea `ok <slug> active (N s)`.
`--per-clinic` vuelve al build por clínica si hay que revertir el modo compartido.

## Qué corre

```
push a main ──► job test (suite completa) ──► job deploy
                                                 │
                                    scripts/clinicas-afectadas.mjs  ← git diff del rango del push
                                                 │
                        ALL / NONE / lista de slugs ──► scripts/deploy-vps.sh
                                                 │
                        preflight ssh · npm ci · **build único** · npm ci --omit=dev si cambió el manifiesto
                                                 │
                        rsync del dist por clínica · swap atómico · systemctl restart · sonda de salud
                                                 │
                        comprobación externa (IP + Host, sin DNS) → tabla en el summary del run
```

## Qué clínicas se despliegan

`scripts/clinicas-afectadas.mjs` clasifica los archivos cambiados:

| Archivos tocados | Resultado |
| --- | --- |
| Sólo `src/pages/<slug>.astro` o `src/clinics/<clínica>/**` de una clínica | esa clínica |
| Algo compartido (`src/config/clinic.ts`, `src/components/**`, `src/layouts/**`, `package.json`, `astro.config*`) | `ALL` |
| Un archivo que no puede atribuir | `ALL` |
| Sólo `tests/`, `docs/`, `.github/`, `scripts/`, `*.md` | `NONE` (no despliega) |

La base del diff es `github.event.before` (el rango completo del push), no `HEAD~1`:
un push con varios commits tiene que verse entero. Sin base verificable —dispatch,
force-push, primer push— responde `ALL`.

## Comandos

```bash
# desplegar sólo una clínica, sin esperar un push
gh workflow run deploy-vps.yml -f clinic=goi

# desplegar las nueve a mano (sin base de diff → ALL)
gh workflow run deploy-vps.yml

# seguir un run y leer la verificación real
gh run list --workflow=deploy-vps.yml --limit 1
gh run view <id> --log | grep -E '^ok |\||clínicas desplegadas'
```

## Qué significa "sano"

La sonda exige **200 final del proceso**, no de Caddy:

1. puerto del servicio desde `systemctl show -p Environment` o su `EnvironmentFile`;
2. si no aparece, el `reverse_proxy 127.0.0.1:<puerto>` del bloque de ese host en `/etc/caddy/Caddyfile`;
3. si tampoco, cae al sondeo por Caddy (y lo avisa en el log).

- Origen 200 + Caddy 308 → **verde con aviso** «TLS pendiente» (el DNS del host todavía no apunta al VPS).
- Origen caído → **fallo y reversión**.
- Origen 200 + Caddy 404/5xx → **fallo real**, no se disfraza de TLS pendiente.

## Reversión

- Automática: si la sonda falla, el script restaura `dist.prev` en esa clínica y sale en rojo.
- Manual por clínica: `systemctl restart clinica-<slug>` tras devolver `dist.prev` a `dist`.

## El servidor no se toca a mano

Si falta una unidad, una variable o un host de Caddy, se agrega una tarea cerrada en
`.github/workflows/ops.yml` (con el cuerpo en `scripts/ops/<tarea>.sh`) y se corre con
`gh workflow run ops.yml -f tarea=<tarea>`. Las tareas imprimen qué van a cambiar antes
de cambiarlo y las que escriben configuración validan y revierten.

## Trampas conocidas

- **`CLINIC` de build vs runtime**: las páginas leen la clínica con `clinicFromEnv()`
  (`src/lib/clinic-env.ts`), donde `process.env` gana sobre `import.meta.env`. Compilar
  **con** `CLINIC` en el entorno hornea el valor y anula el del servicio.
- **DNS primero, certificado después**: Caddy no emite certificado para un host cuyo DNS
  no apunta al VPS. Después de crear el registro, `gh workflow run ops.yml -f tarea=caddy-reload`.
- **`prueba-*`**: ya no existen salvo `prueba-goi-seo`, que es un sitio real con noindex.
