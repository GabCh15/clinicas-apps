# `old/` — clínicas retiradas, no borradas

Aquí vive el código de las clínicas que ya no se mantienen. **No se compila, no se
prueba y no se sirve**:

- Astro solo construye `src/pages` y `src/clinics`.
- `tsconfig.json` incluye `src`, `functions` y `tests`; `old` queda fuera.
- vitest solo mira `tests/**/*.test.ts` y `src/**/*.test.ts`.

La estructura es la **copia exacta** de las rutas originales, así que los imports
relativos siguen siendo ciertos **cuando las piezas vuelven a su sitio**. Por eso
las pruebas archivadas no se pueden ejecutar dentro de `old/`: importan módulos
que se quedaron en `src/` porque los siguen usando las clínicas vivas
(`src/lib/pixel-transitions.ts`, `src/config/clinic.ts`, …). Revivir es mover, no
reescribir.

## Clínicas retiradas

### `old/sanchez-arranz/`

| Pieza | Ruta original |
| --- | --- |
| LPs `lp-a1` … `lp-a4` | `src/pages/lp-a*.astro` |
| Landing de vuelta al cole | `src/pages/vuelta-cole.astro` |
| Gracias de vuelta al cole (mini-form de cumpleaños) | `src/pages/gracias-vuelta-peques.astro` |
| Endpoint del mini-form | `src/pages/api/peque-cumple.ts` |
| Handler del mini-form | `functions/api/peque-cumple.ts` |
| Landing de implantes | `src/clinics/sanchez-arranz/implantes.astro` |
| Layout propio | `src/layouts/ImplantesSanchezLayout.astro` |
| Contenido de implantes | `src/content/sanchez-implantes.ts` |
| Adaptador de hoja | `functions/api/adapters/sanchez-arranz.ts` |
| Pruebas | `tests/sanchez-*.test.ts`, `tests/vuelta-cole-*.test.ts` |
| Assets del cliente | `public/img/sanchez-arranz/**` |
| Tema de la tarjeta de gracias | el bloque `html[data-clinic="sanchez-arranz"] …` de `src/styles/global.css` |

El adaptador exportaba además `serviceAccountFrom`, que era genérico: la
telemetría de diagnóstico (`src/pages/api/iab-scroll-log.ts`) lo usaba para
escribir en la hoja IAB. Ese endpoint sigue vivo para todas las landings, así que
conserva su propia copia del helper y el id histórico de la hoja; no depende ya
de este módulo.

### `old/dentalara/`

| Pieza | Ruta original |
| --- | --- |
| Reclutamiento (comercial y TCAE) | `src/pages/reclutamiento-*.astro` |
| Gracias de reclutamiento | `src/pages/gracias-reclutamiento.astro` |
| Política de privacidad de empleo | `src/pages/privacidad-empleo.astro` |
| Landing de implantes | `src/clinics/dentalara/implantes.astro` |
| Formulario | `src/components/FormLeadDentalara.astro` |
| UX optimista del formulario (solo lo usaba este form) | `src/lib/optimistic-submit.ts` |
| Adaptador de hoja | `functions/api/adapters/dentalara.ts` |
| Escritura y formato de hoja (estaba dentro de `sheets.ts`) | bloque de `functions/api/adapters/sheets.ts` |
| Pruebas | `tests/dentalara-*.test.ts`, `tests/dentalara.test.ts`, `tests/optimistic-submit.test.ts`, `tests/privacidad-empleo.test.ts` |
| Assets del cliente | `public/images/dentalara/**` |

`tests/dentalara.test.ts` (sin guion) probaba la allowlist y el adaptador de la
clínica retirada; se movió entero. `tests/privacidad-empleo.test.ts` estaba
partido: la mitad de empleo se archivó aquí y la mitad de pacientes
(`/privacidad`) sigue en `tests/`.

El adaptador importa `DENTALARA_SHARED_SLUGS` de `src/config/clinic.ts`, un
export que ya no existe (ver «Decisiones de nombres»): al revivir hay que
devolverlo o sustituirlo por la lista literal del adaptador.

### `old/dentalara/functions/api/adapters/sheets.ts` — el bloque de escritura

No es un módulo del adaptador: es el trozo que se **quitó de dentro de**
`functions/api/adapters/sheets.ts`, el cliente de Sheets común, porque solo lo
usaba Dentalara. Se archivó suelto, con la ruta del fichero del que salió:

- la caché de gid del tab (`sheetGidCache`) y `clearDentalaraSheetGidCache`;
- `resolveDentalaraSheetGid`;
- `appendDentalaraRowWithFormat` / `updateDentalaraRowWithFormat` y el formato
  embebido (`DENTALARA_CELL_FONT_SIZE`, `buildDentalaraCellFormat`,
  `DentalaraCellData`, `dentalaraValuesToCellData`);
- el formato legible de fila (`DENTALARA_LEGIBLE_MIN_FONT_SIZE`,
  `DentalaraRowPattern`, `buildDentalaraRowFormatRequest`,
  `readDentalaraRowPattern`, `applyDentalaraRowFormat`).

**Ese fichero no compila y no se importa.** Usa `FetchLike` y
`googleErrorSuffix`, que viven en `functions/api/adapters/sheets.ts` y no se
copiaron. Revivir es **pegar los bloques de vuelta** en `sheets.ts` (el primero
antes de `getTabHeaderRow`, el segundo después de `prependIdColumnAndWriteHeader`),
no importarlo desde el adaptador. `getTabHeaderRow` y `prependIdColumnAndWriteHeader`
se quedaron en el cliente común: no llevan nombre de clínica.

## Qué se queda donde estaba, y por qué

Estas piezas **no** se movieron porque sirven a clínicas vivas:

| Pieza | Motivo |
| --- | --- |
| `src/components/FormLeadSanchez.astro` | es el motor de formulario de **GOI** (implantes y estética) y de otras landings |
| `src/pages/estetica.astro` | hoy la sirve **solo GOI**: se quitó la rama de Sánchez |
| `src/pages/impl.astro` | router de implantes de siete clínicas: se quitaron solo las dos ramas |
| `src/pages/gracias.astro` | tarjeta compartida de todas las clínicas: se quitaron las dos ramas (Sánchez y Dentalara) |
| `src/pages/privacidad.astro` | página legal compartida |
| `src/pages/api/iab-scroll-log.ts` | telemetría de diagnóstico de **todas** las landings |
| `functions/api/adapters/sheets.ts` | cliente de Sheets común |
| `src/landings/registry.ts` | el registro de landings declaradas se queda (vacío): tipos y helpers son el contrato para la próxima landing |

## Ramas compartidas que se quitaron (no están en `old/`)

Las ramas de las dos clínicas dentro de piezas compartidas **no** se copiaron
aquí: se eliminaron y viven en el historial de git (commit anterior a la
retirada). Revivir una implica recuperar su rama de:

- `src/pages/impl.astro` (import + rama + `IMPLANTES_CLINICS`)
- `src/pages/estetica.astro` (la rama entera de Sánchez: gate, JSX y estilos)
- `src/pages/gracias.astro` (tarjeta de Sánchez con `data-testid="tkp-card"`,
  tarjeta de Dentalara con `data-testid="thanks-dentalara"`, `WA_LINK_*`,
  `DENTALARA_SEDES/REVIEWS/FONTS` y el carrusel de sedes)
- `functions/api/lead.ts` (redirecciones, validaciones y el paso 1 de reclutamiento)
- `functions/api/_lib/validate.ts` (`isVueltaCole`, `validateDentalara` y sus catálogos)
- `functions/api/_lib/sheetContract.ts` (entradas de `CLINIC_SHEETS`)
- `functions/api/adapters/registry.ts` (imports y entradas de `ADAPTERS`)
- `src/components/PixelManager.astro` + `src/lib/pixel-transitions.ts` (la ruta
  `/gracias-reclutamiento` y `SubmitApplication`)
- `src/lib/privacy.ts` (responsables del tratamiento)

## Decisiones de nombres

- **`GOI_SANCHEZ_SHARED_SLUGS` se eliminó**, no se renombró. Un identificador
  con dos clínicas en el nombre declaraba un parentesco en vez de una
  propiedad, y creaba un segundo sitio donde desincronizarse cuando una se va.
  `estetica` es ahora un dato explícito en la lista de GOI dentro de
  `SLUGS_BY_CLINIC`.
- `SANCHEZ_ONLY_SLUGS`, `DENTALARA_ONLY_SLUGS` y `DENTALARA_SHARED_SLUGS`
  desaparecieron con sus clínicas.
- `src/pages/api/iab-scroll-log.ts` declara su hoja como `SHEET_ID` (constante
  local): era el único consumidor del id de Sánchez fuera del adaptador.

## Qué se movió en la segunda pasada (configuración y restos fuera de `src/`)

La primera pasada movió páginas, clínicas, adaptadores y pruebas. La segunda
terminó de sacar las dos clínicas de los sitios que quedaban fuera de `src/`
(la tabla siguiente es esa segunda pasada completa):

| Qué | Dónde estaba | Qué se hizo |
| --- | --- | --- |
| Assets de Sánchez Arranz | `public/img/sanchez-arranz/**` (35 ficheros) | movidos a `old/sanchez-arranz/public/img/sanchez-arranz/` |
| Assets de Dentalara | `public/images/dentalara/**` (7 ficheros) | movidos a `old/dentalara/public/images/dentalara/` |
| Tema de la tarjeta de gracias de Sánchez | `src/styles/global.css`, líneas 5-280 | movido a `old/sanchez-arranz/src/styles/global.css`, con cabecera que explica qué era |
| Matriz de clínicas inyectada de la verificación de ingesta | `.github/workflows/verificar-ingesta.yml` | fuera las dos opciones |
| Clínicas del despliegue | `scripts/deploy-vps.sh`, array `CLINICS` | 9 → 7; los puertos no se renumeran (2 y 3 quedan libres) |
| Vhosts de Caddy | `deploy/caddy/Caddyfile` | fuera los dos bloques y su línea del mapa de puertos |
| Etiquetas de campaña de Dentalara | `functions/api/_lib/campanas.ts` | fuera las tres entradas `DENTALARA | …` |
| Nombre comercial y marca de correo | `functions/api/_lib/leadEmail.ts` | fuera las dos entradas de `NOMBRES` y de `MARCAS_CLINICA` |
| Buzones por clínica | `functions/api/_lib/notify.ts` | fuera las dos clínicas de `CLINIC_NOTIFY_TO` |
| Escritura y formato de la hoja de Dentalara | dentro de `functions/api/adapters/sheets.ts` | archivado en `old/dentalara/functions/api/adapters/sheets.ts` |
| Comentarios que las nombraban | `functions/api/adapters/base.ts`, `functions/api/adapters/sheets.ts`, `src/components/FormLeadSanchez.astro` | reescritos sin citar páginas ni clínicas retiradas; el comportamiento no cambia |
| Fixtures de `src/lib/lead.test.ts` | `clinic: "sanchez-arranz"` | pasan a `goi` (el helper es genérico) |

Los assets se movieron **con su ruta original** dentro de `old/<clínica>/`, así que
revivirlos es devolver `public/img/sanchez-arranz/` y `public/images/dentalara/` a
su sitio, pegar el bloque de CSS de vuelta en `src/styles/global.css` y pegar el
bloque de `sheets.ts` de vuelta en el cliente común.

### Pruebas que se ajustaron al retirarlas

Las pruebas no se debilitaron: fijan la realidad de las siete clínicas vivas.

| Prueba | Qué decía | Qué dice |
| --- | --- | --- |
| `tests/clinicas-afectadas.test.ts` | `CLINICS` tiene 9 clínicas | tiene 7 (las que lee del script) |
| `tests/caddyfile-versioned.test.ts` | 13 hosts, 9 bloques de clínica, 3001…3009 | 11 hosts, 7 bloques de clínica, una por puerto sin renumerar |
| `tests/clinicas-nombres.test.ts` | cubre las 8 clínicas | cubre las 6 que lista (las dos retiradas fuera) |
| `tests/adapters-degradar.test.ts` | limpiaba la caché gid de Dentalara | ya no hay caché que limpiar: fuera el import y las dos llamadas |
| `tests/alta-sin-formato.test.ts` | la excepción de formato vivía en `sheets.ts` | la excepción se archivó con la clínica: `sheets.ts` tampoco escribe formato |
| `tests/deploy-vps-build-unico.test.ts` | el array `CLINICS` tenía 9 | tiene 7: los contadores y los títulos salen de la lista leída del script |
| `tests/lahera-dental-leads.test.ts` | la lista esperada del VPS incluía las dos retiradas | espera las 7 reales, en su orden |

## Qué falta

Nada por retirar: las dos clínicas ya no aparecen en la configuración, el
despliegue, el Caddyfile, los avisos por correo ni el cliente de Sheets.
Quedan menciones **en comentarios** de código vivo que hablan del patrón que
heredaron (`functions/api/adapters/goi.ts`,
`functions/api/adapters/doctor-touron.ts`, `src/pages/api/lead.ts`,
`tailwind.config.mjs`) y en pruebas de otras clínicas que usan `sanchez-arranz`
como slug de ejemplo para comprobar que **no** tiene permitido un slug ajeno.
No son código: no se sirven ni se despliegan.

## Cómo revivir una

1. Mueve las piezas de vuelta a su ruta original (tablas de arriba). El bloque
   de `old/dentalara/functions/api/adapters/sheets.ts` se **pega** dentro de
   `functions/api/adapters/sheets.ts`, no se importa.
2. Devuelve la clínica a `src/config/clinic.ts`: `ALLOWED_CLINICS`, su lista de
   slugs (explícita) en `SLUGS_BY_CLINIC`, su píxel en `PIXEL_IDS`, su WhatsApp en
   `WHATSAPP_NUMBERS` y su copy si lo tenía.
3. Vuelve a poner sus entradas en `src/lib/privacy.ts`, en
   `functions/api/adapters/registry.ts`, en `functions/api/_lib/sheetContract.ts`,
   en `functions/api/_lib/campanas.ts`, en `functions/api/_lib/leadEmail.ts`, en
   `functions/api/_lib/notify.ts` y en `smoke/landings.config.mjs`.
4. Recupera del historial de git las ramas compartidas que se quitaron (lista de
   arriba).
5. Vuelve a poner su slug en `CLINICS=(…)` de `scripts/deploy-vps.sh`, su vhost y
   su puerto en `deploy/caddy/Caddyfile`, su opción en
   `.github/workflows/verificar-ingesta.yml`, su `dev:<clínica>` en
   `package.json` y su cuenta en `scripts/campanas-mapa.mjs` / su host en
   `scripts/verificar-ingesta.mjs`. Los puertos 3002 y 3003 están libres.
6. Comprueba sus hojas de cálculo y su cuenta publicitaria: los datos nunca se
   tocaron.
