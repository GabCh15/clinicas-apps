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

### Estado en el servidor (retirada pedida por el dueño el 10-12)

Fades salió del despliegue (`CLINICS` 7→6) y su vhost ya no está en
`deploy/caddy/Caddyfile`. Entre el 09-12 y el 10-12 el servidor siguió sirviendo
`fades.publiparadentistas.com` a propósito, porque `caddy-sync` se niega a quitar
hosts que el repo no declara y `caddy-sync-force` sólo borraba los `prueba-*`.

Se resolvió con el mecanismo que faltaba: una **lista declarada de hosts
retirados**, versionada. `scripts/ops/caddy-sync-force.sh` acepta ahora borrar los
hosts de `RETIRADOS` (Sánchez Arranz, Dentalara y Fades), y cualquier otro host
sigue frenando la tarea. `scripts/ops/retirar-clinicas.sh` hace lo propio con las
unidades y los directorios.

**Lo que NO se toca en esta retirada**, porque es otro despliegue fuera de este
repo y sigue vigente: `clinicafades.es` y `www.clinicafades.es`
(`/srv/otros/fades/dist`, build de `clinicas/fades/web`) y su formulario
(`fades-form.service`, 127.0.0.1:3011).

old/fades/`

Fades era una clínica muerta: seguía en el despliegue y su host respondía 200,
pero su hoja no tenía **ni un lead**. También tenía una pieza huérfana
(`vuelta-cole.astro`, con un WhatsApp de plantilla `wa.me/34000000000?text=TODO`
que ninguna página montaba) y estaba fuera del smoke.

| Pieza | Ruta original |
| --- | --- |
| Landing de Carmona | `src/clinics/fades/carmona.astro` → montada por `src/pages/carmona.astro` |
| Ficha de implantes | `src/clinics/fades/implantes.astro` |
| Pieza huérfana de vuelta al cole | `src/clinics/fades/vuelta-cole.astro` |
| Página de slug `/carmona` | `src/pages/carmona.astro` |
| Formulario progresivo de Carmona | `src/components/FormLeadFadesCarmona.astro` |
| Adaptador de hoja | `functions/api/adapters/fades.ts` |
| Campaña (etiquetas Meta) | `campaigns/clinicas/fades.yaml` |
| Pruebas | `tests/fades-carmona.test.ts`, `tests/fades-carmona-form-first.test.ts`, `tests/fades-sheet-map.test.ts` |

**Esto puede volver.** Que Fades se reviviera y se migrara al estándar (una sola
`LEADS` de 34 columnas, como el resto) es una posibilidad que se ha discutido,
pero **hoy es una decisión abierta y no se sabe**: no hay fecha ni compromiso.
Si se revive, se hace moviendo, no reescribiendo: ver «Cómo revivir una».

Datos que **no se tocaron** (ni hace falta tocarlos para revivir):

- hoja de cálculo: `1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk`
- cuenta de Meta: `act_874454464986719`

**El sitio SEO `clinicafades.es` NO se movió ni se retiró.** Es otro despliegue
(estático, desde `clinicas/fades/web`, fuera de este repo) y sigue en producción
con su snippet `fades_seo` y su formulario en 127.0.0.1:3011
(`fades-form.service`) en `deploy/caddy/Caddyfile`. Lo único que salió del
Caddyfile es el vhost de la app (`fades.publiparadentistas.com` → 3005).

## Qué se queda donde estaba, y por qué

Estas piezas **no** se movieron porque sirven a clínicas vivas:

| Pieza | Motivo |
| --- | --- |
| `src/components/FormLeadSanchez.astro` | es el motor de formulario de **GOI** (implantes y estética) y de otras landings |
| `src/pages/estetica.astro` | hoy la sirve **solo GOI**: se quitó la rama de Sánchez |
| `src/pages/impl.astro` | router de implantes de las clínicas vivas: se quitaron las ramas de las retiradas |
| `src/pages/gracias.astro` | tarjeta compartida de todas las clínicas: se quitaron las ramas de las retiradas (Sánchez, Dentalara y la genérica de Fades) |
| `src/pages/privacidad.astro` | página legal compartida |
| `src/pages/api/iab-scroll-log.ts` | telemetría de diagnóstico de **todas** las landings |
| `functions/api/adapters/sheets.ts` | cliente de Sheets común |
| `src/landings/registry.ts` | el registro de landings declaradas se queda (vacío): tipos y helpers son el contrato para la próxima landing |

## Ramas compartidas que se quitaron (no están en `old/`)

Las ramas de las clínicas retiradas dentro de piezas compartidas **no** se
copiaron aquí: se eliminaron y viven en el historial de git (commit anterior a
la retirada). Revivir una implica recuperar su rama de:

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

De Fades se quitaron, además, estas ramas (todas recuperables del historial):

- `src/config/clinic.ts` (`FADES_ONLY_SLUGS`, su entrada en `ALLOWED_CLINICS`,
  en `SLUGS_BY_CLINIC` —el slug `carmona`— y en `PIXEL_IDS` → `1527587988288882`)
- `src/pages/impl.astro` (import + rama + `IMPLANTES_CLINICS`)
- `src/pages/gracias.astro` (estaba en la lista `isGeneric` de la tarjeta neutra)
- `src/lib/privacy.ts` (NAP de Carmona: dirección y correo, sin teléfono)
- `functions/api/lead.ts` (el paso 1 del formulario progresivo de Carmona y el
  marcador `mock: true` que sólo ese flujo devolvía)
- `functions/api/_lib/validate.ts` (`isFadesCarmonaTwoStep` y las exenciones de
  `horario`/`situacion`/`lead_id` del flujo de dos pasos)
- `functions/api/_lib/hojas.ts` (import de `FADES_SHEET_ID_DEFAULT` y su entrada)
- `functions/api/_lib/leadEmail.ts` (nombre «Clínica Dental Fades» y marca `FA`)
- `functions/api/_lib/notify.ts` (buzón `fades@clinicafades.com`)
- `functions/api/_lib/sheetContract.ts` (entrada de `CLINIC_SHEETS`)
- `functions/api/adapters/registry.ts` (import y entrada de `ADAPTERS`)

La degradación de su adaptador (pestaña de clínica + `LEADS` consolidada) se
probaba en `tests/adapters-degradar.test.ts`. Ese caso era exclusivo de Fades
(ninguna clínica viva escribe en dos pestañas), así que se quitó de ahí y vive
en el historial de git; las comprobaciones de las clínicas vivas siguen en el
fichero.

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

Las pruebas no se debilitaron: fijan la realidad de las seis clínicas vivas.

| Prueba | Qué decía | Qué dice |
| --- | --- | --- |
| `tests/clinicas-afectadas.test.ts` | `CLINICS` tiene 9 clínicas | tiene 7 (las que lee del script) |
| `tests/caddyfile-versioned.test.ts` | 13 hosts, 9 bloques de clínica, 3001…3009 | 11 hosts, 7 bloques de clínica, una por puerto sin renumerar |
| `tests/clinicas-nombres.test.ts` | cubre las 8 clínicas | cubre las 6 que lista (las dos retiradas fuera) |
| `tests/adapters-degradar.test.ts` | limpiaba la caché gid de Dentalara | ya no hay caché que limpiar: fuera el import y las dos llamadas |
| `tests/alta-sin-formato.test.ts` | la excepción de formato vivía en `sheets.ts` | la excepción se archivó con la clínica: `sheets.ts` tampoco escribe formato |
| `tests/deploy-vps-build-unico.test.ts` | el array `CLINICS` tenía 9 | tiene 7: los contadores y los títulos salen de la lista leída del script |
| `tests/lahera-dental-leads.test.ts` | la lista esperada del VPS incluía las dos retiradas | espera las 7 reales, en su orden |

La retirada de Fades ajustó, además, estas pruebas (todas siguen cubriendo a las
clínicas vivas; donde un caso sólo probaba a Fades, su sujeto pasó a una viva):

| Prueba | Qué decía | Qué dice |
| --- | --- | --- |
| `tests/clinicas-afectadas.test.ts` | `CLINICS` tiene 7 clínicas | tiene 6; los casos de `/carmona` pasan a slugs vivos |
| `tests/caddyfile-versioned.test.ts` | 11 hosts, 7 bloques de clínica | 10 hosts, 6 bloques de clínica (3005 queda libre) |
| `tests/clinic.test.ts` | resuelve `fades` con su píxel | resuelve `lahera-dental` con el suyo |
| `tests/clinicas-nombres.test.ts` | cubre 7 clínicas | cubre las 6 vivas |
| `tests/privacidad-clinicas.test.ts`, `tests/root-neutral.test.ts` | NAP de Fades | fuera: la clínica ya no está |
| `tests/hojas-adaptadores.test.ts`, `tests/hojas-resolucion.test.ts` | id por defecto de Fades | fuera su import y sus casos |
| `tests/adapters-degradar.test.ts` | degradación de la pestaña de Fades + `LEADS` | fuera: era el único adaptador con dos pestañas |
| `tests/goi-implantes-404.test.ts`, `tests/implantes-redirect-impl.test.ts` | rama `FadesImplantes` del router | fuera su entrada del mapa |
| `tests/whatsapp-estandar.test.ts` | Fades y Trinidad sin botón | sólo Trinidad |
| `tests/slug-allowlist-strict.test.ts` | `carmona` como ruta viva | su sujeto pasa a una clínica viva |
| `tests/smoke-cobertura.test.ts`, `tests/landings-declaradas.test.ts` | `/carmona` en las listas de exclusiones | fuera: ya no hay página |

## Qué falta

Nada más por mover: Fades salió de la configuración, del despliegue, del
Caddyfile, de los avisos por correo, del cliente de Sheets y del registro de
adaptadores. Lo que **sobrevive a propósito**:

- el sitio SEO `clinicafades.es` y el snippet `fades_seo` del Caddyfile, con su
  formulario en 3011 (`fades-form.service`) y las menciones a esa llave en
  `scripts/ops/{estado,panel-key,otros-deploy-key}.sh`: es **otro despliegue**,
  fuera de este repo, y sigue en producción;
- `SHEET_ID_FADES` / `SHEET_TAB_FADES` / `PIXEL_ID_FADES` en `.env.example`: son
  documentación de variables, no código, y retirarlas no cambia nada;
- `/srv/clinicas/fades` en el servidor: el vhost ya no se sirve, pero borrar el
  directorio no era parte de esta retirada (verlo antes de decidir).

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
   `scripts/verificar-ingesta.mjs`. Los puertos 3002, 3003 y **3005** están
   libres.
6. Comprueba sus hojas de cálculo y su cuenta publicitaria: los datos nunca se
   tocaron.

Para Fades en concreto, además: devuelve `campaigns/clinicas/fades.yaml` a
`campaigns/clinicas/`, repón `/carmona: IMPLANTES` en la tabla de motivos de
`campaigns/estandar.yaml` (y su etiqueta en `functions/api/_lib/campanas.ts` si
revive la campaña) y **decide la migración al estándar antes de reactivar el
formulario**: el suyo era de dos pasos y escribía en su pestaña por campaña, no
en una única `LEADS` de 34 columnas. Su hoja
(`1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk`) y su cuenta de Meta
(`act_874454464986719`) siguen intactas.
