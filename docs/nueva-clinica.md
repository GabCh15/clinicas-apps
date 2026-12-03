# Nueva clínica

Dos alcances posibles. El A deja la clínica publicada con home y política de
privacidad. El B añade landings y captación de leads.

Regla que manda sobre todo lo demás: **nada inventado**. Sin NAP verificado no
hay dirección, teléfono ni email; las líneas que falten se omiten.

## A. Home y `/privacidad`

1. **Datos reales.** Sácalos de la política de privacidad o del aviso legal del
   sitio de la propia clínica: razón social, NIF, domicilio, teléfono, email y
   los WhatsApp que publica. Búscalos ahí, no en directorios de terceros.
2. **`src/lib/privacy.ts`** — entrada en `PRIVACY_CONTROLLERS` con `name`,
   `address`, `email` y `phone`. De ahí leen la home y `/privacidad`; no hay
   una segunda copia de estos datos.
3. **`src/config/clinic.ts`**:
   - el slug en `ALLOWED_CLINICS`;
   - su ID real en `PIXEL_IDS` — si la clínica no tiene píxel, `""` y el layout
     no emite ningún script de Meta;
   - `WHATSAPP_NUMBERS` solo si lo publica;
   - `isSlugAllowed`: corta los slugs que no son suyos. Sin ese corte hereda
     las landings de las demás clínicas, con copy y datos ajenos.
4. **`src/pages/gracias.astro`** — añade el slug a `isGeneric`. Fuera de esa
   lista la página cae en la tarjeta de Goi, con su marca y su número.
5. **La home ya está hecha.** `src/pages/index.astro` sirve la ficha neutral
   (identidad, NAP verificado, enlace a privacidad) y no lleva formulario a
   propósito: es lo que mantiene el dominio fuera de la categoría de salud.
6. **Tests.** Un `tests/<slug>.test.ts` que fije el píxel, los slugs cortados, la
   home sin vocabulario de tratamiento y el responsable del tratamiento.
7. **Deploy.** Proyecto de Pages `clinica-<slug>` con `CLINIC=<slug>` y
   `PIXEL_ID_<CLINICA>`; dominio `<slug>.publiparadentistas.com`; y el par
   build/deploy en `.github/workflows/ci.yml`. Cada clínica tiene su proyecto y
   su build: el HTML de home y `/gracias` se prerenderiza con su `CLINIC`.
   El dominio se da de alta en Cloudflare como **CNAME de solo DNS** al
   `*.pages.dev` del proyecto —nunca proxied— y a la vez como dominio propio en
   el proyecto de Pages. La regla, sus excepciones y la comprobación están en
   [dns-cloudflare.md](./dns-cloudflare.md): la clínica no está terminada hasta
   que `npm run audit:dns` sale `0`.

## B. Landings y leads

8. **Hoja y contrato.** La hoja de la clínica, su tab y su cabecera se declaran
   en `functions/api/_lib/sheetContract.ts`; el adaptador va en
   `functions/api/adapters/` y se registra en el mapa `ADAPTERS` de
   `src/pages/api/lead.ts`, no en `functions/api/lead.ts`, que es el handler. En
   Pages:
   `SHEET_ID_<CLINICA>`, `GOOGLE_SA_JSON` y, si hay aviso por email,
   `BREVO_API_KEY` con la clínica en `CLINIC_NOTIFY_TO` (`notify.ts`).
9. **Formulario.** Sin campos de salud, sin selects de motivo y sin texto libre;
   email opcional; consentimiento con enlace a `/privacidad`. La conversión es
   el evento propio `user_lead`, que `PixelManager` dispara solo en las rutas de
   conversión con `?lead_ok=1`. El `name` del input del teléfono tiene que ser
   `telefono`: los scripts de los formularios lo leen así.
10. **Nunca clones un tab de otra clínica** para estrenar una hoja. Un clon se
    trae el formato, las dimensiones y el estado oculto de la hoja de origen, y
    el append deja de anclar en A1: el primer lead de KP Dental apareció en la
    fila 136, arrancando en la columna S. Crea el tab vacío con `addSheet`, pone
    la cabecera con `values` y aplícale el formato con `repeatCell`. Si querés
    partir de la cabecera de otra clínica, copiá solo la fila 1 y verificá
    `A1`/`J1` antes de seguir.
11. **Enlace de WhatsApp de la hoja.** Lo escribe el adaptador, no se prefija a
    mano: el append usa `USER_ENTERED` y escribe todas las celdas, así que una
    fórmula puesta a mano se borra con el lead siguiente.

## Metadatos de cada landing

Cada landing publicada declara tres cosas, y las tres se leen fuera de la propia
página: el título y la descripción los lee Google (y el rastreador de Meta antes
de aprobar un anuncio); el consentimiento lo lee el paciente al enviar.

```astro
<LandingLayout
  title="Alineadores en Ciudad Real | Clínica Dental Goi"
  description="Valoración de alineadores y ortodoncia invisible en Clínica Dental Goi, Ciudad Real."
  ...
```

- **Título**: qué ofrece la landing y dónde, más el nombre de la clínica. Sin
  «TODO», sin el nombre de otra clínica, sin promesas que la página no cumpla.
- **Descripción**: una frase con la oferta y la acción. Es lo que aparece bajo el
  enlace en los resultados de búsqueda.
- **Consentimiento** (`consentPurpose`): para qué se usan los datos, en una frase
  exacta —«valorar mi caso y agendar una cita»—. Nunca nombra un tratamiento que
  la landing no ofrezca ni promete una gratuidad que no existe.

Una ficha sin contenido real no se publica a medias: o lleva el nombre de la
clínica y una frase neutra, o la ruta devuelve 404.

`tests/landings-metadatos.test.ts` impide que un `TODO` llegue publicado, y
`tests/formlead-consent.test.ts` fija que el consentimiento nombre a la clínica
real y no prometa revisiones gratuitas.

## QA antes de dar por cerrada una clínica

- `/` responde 200, muestra el NAP verificado y no tiene formulario.
- `/privacidad` nombra al responsable correcto.
- Las landings de otras clínicas dan 404 en su dominio.
- `/gracias?lead_ok=1` muestra la tarjeta genérica y dispara `user_lead`
  exactamente una vez.
- Si hay formulario: la fila aparece en la hoja con su slug y sus UTMs.

## Compartir código entre clínicas: sí, pero con límites

Un formulario, una tarjeta o un layout se comparten sin problema: son piezas.
Una **página** de otra clínica, nunca.

Casos que ya nos costaron un cliente desconcertado:

- Trinidad terminaba en `/gracias-financiacion`, que es la página de KP. El
  resultado más común del cuestionario mostraba cuotas de otra clínica.
- El alta marcada como spam en Trinidad también caía ahí, y con `lead_ok=1`:
  disparaba el píxel de KP desde un formulario ajeno.

Regla: si una clínica necesita un destino, se **duplica la ruta** con su propio
nombre. Si dos rutas comparten plantilla, comparten el componente, no la URL.
