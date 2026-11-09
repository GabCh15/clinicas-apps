# Campañas de Meta

Tres documentos, tres dueños distintos:

| Archivo | Qué es | Quién lo decide |
| --- | --- | --- |
| `estandar.yaml` | Lo que NO varía: ubicaciones, edad/género, destino, CTA, url_tags, estado inicial. | El dueño. Es la fuente de verdad (S14): el ejecutor no lo reinterpreta ni lo completa. |
| `clinicas/<slug>.yaml` | El contrato de la clínica: cuenta, página, píxel, dominio, sedes con coordenadas y landing. | La clínica, verificado contra la API. Si falta un valor queda `null` con su motivo. |
| `planes/<slug>-<sede>.yaml` | Lo variable de UNA campaña: sede, estructura de presupuesto, conjuntos, presupuesto, geografía, vídeos, ángulos y los textos de cada anuncio. | Quien pide la campaña. |

La sede es de la campaña (S15): una campaña por sede. Manda para todo el plan —
la geografía sale de sus coordenadas, el creativo apunta a su landing y el texto
principal cierra con su dirección. Un conjunto que declare otra sede se rechaza.

El título y el texto principal de cada anuncio los escribe el modelo desde la
transcripción del vídeo y la sede (S7/S8), pero viajan en el plan (S16): el
ejecutor los coloca en el creativo (`video_data.title` y `video_data.message`).
Sin ellos el anuncio se crea mudo, así que son error también en seco.

## Plan

```yaml
version: 1
nombre: KP Dental · Moratalaz · Implantes # nombre de la campaña
clinica: kp-dental # -> campaigns/clinicas/kp-dental.yaml
sede: moratalaz # S15: de acá salen geo, landing y cierre del texto

estructura: ABO # CBO deja el presupuesto en la campaña; ABO, en cada conjunto (S1)
presupuesto_conjunto: # con ABO: el mismo para cada conjunto
  tipo: diario # sólo diario: el total necesita fecha de fin
  importe: 25 # en euros; el payload lo manda en unidades menores (2500)
  moneda: EUR
# con CBO en su lugar va presupuesto_campana, con la misma forma.

conjuntos:
  - nombre: Moratalaz · radio 10 km
    geolocalizacion: # S10: no está estandarizada, la define el plan
      tipo: radio
      radio_km: 10 # sobre las coordenadas de la sede de la campaña
    anuncios:
      - video: implantes-moratalaz-01
        angulo: precio-implantes # distinto en cada anuncio (S7)
        titulo: Implantes dentales en Moratalaz # S16
        texto_principal: >- # S16: cierra con la dirección de la sede (S8)
          ¿Te preguntas cuánto cuestan los implantes? En KP Dental estudiamos tu caso.
          Cl. de la Hacienda de Pavones 89, Moratalaz, 28030 Madrid
```

La sede **no** va en el conjunto ni en el anuncio: se declara una sola vez, al
mismo nivel que `clinica`, y cualquier `sede` dentro de un conjunto es
`SEDE_EN_CONJUNTO` (S15). Si el nombre de la campaña menciona otra sede del
contrato (por ejemplo `MORATALAZ` cuando la sede del plan es `av-asturias`) es
`NOMBRE_MENCIONA_OTRA_SEDE`.

Cada anuncio declara su vídeo de una de estas dos formas, excluyentes (T4):

```yaml
      - video: GL_6 # nombre con el que se lee el anuncio
        video_id: "1687598476101205" # ya está subido en la biblioteca de la cuenta
        angulo: alineadores-invisibles
        titulo: Alineadores invisibles en Ciudad Real
        texto_principal: >-
          Corrige tu sonrisa sin que nadie lo note.
          Calle Alamillo Alto 4, local 2, Ciudad Real (España)

      - video: GL_7
        video_archivo: videos/gl7.mp4 # ruta local (relativa a la raíz del repo)
        angulo: dientes-sin-brackets
        titulo: Dientes alineados sin brackets
        texto_principal: >-
          Si los brackets no son lo tuyo, hay alternativas.
          Calle Alamillo Alto 4, local 2, Ciudad Real (España)
```

Con `video_archivo` el ejecutor sube el archivo a la cuenta (`POST
/act_<id>/advideos`) antes de crear la campaña y usa el id que devuelve Meta. En
seco no se toca la red: se muestra la ruta y queda «pendiente de subir». Un
`video_archivo` que no existe es error de validación al ejecutar, no un aviso.

La geografía admite dos tipos, con los campos de su tipo y no los del otro
(mezclarlos es `GEOLOCALIZACION_INVALIDA`). La sede no va acá: es la de la
campaña (S15).

```yaml
    geolocalizacion: # radio en km sobre las coordenadas de la sede del plan
      tipo: radio
      radio_km: 10

    geolocalizacion: # ciudad de Meta con su radio en millas
      tipo: ciudad
      clave: "680130" # clave de ciudad de Meta
      nombre: Ciudad Real
      pais: ES
      radio_millas: 19
```

## Textos del anuncio (S16)

Cada anuncio lleva `titulo` y `texto_principal`, obligatorios también en seco:
si faltan, el plan no valida. El ejecutor los manda tal cual al creativo
(`video_data.title` y `video_data.message`).

- `texto_principal` tiene que **terminar** con la dirección de la sede del plan
  (se compara tolerando espacios y mayúsculas, no variantes: `TEXTO_SIN_DIRECCION`).
- `texto_principal` no puede contener las promesas que la landing no sostiene:
  «radiografía», «presupuesto por escrito», «valoración gratuita». El validador no
  lee la landing, así que las rechaza siempre (`TEXTO_CON_PROMESA_PROHIBIDA`);
  habilitarlas es decisión del dueño.
- `titulo` no puede estar vacío (`ANUNCIO_SIN_TITULO`) ni ser igual a la primera
  línea del texto (`TITULO_IGUAL_AL_TEXTO`).

El plan **no puede** declarar ubicaciones, edad, género, destino, CTA, url_tags,
píxel ni estado: eso vive en el estándar y el validador lo rechaza
(`UBICACION_FUERA_DEL_ESTANDAR`, `FUERA_DEL_ESTANDAR`). Cualquier otra clave
fuera del esquema es `CAMPO_DESCONOCIDO`.

## Ejecutor

```bash
node scripts/campana.mjs campaigns/planes/kp-moratalaz.yaml --dry-run        # legible
node scripts/campana.mjs campaigns/planes/kp-moratalaz.yaml --dry-run --json # payload
node scripts/campana.mjs campaigns/planes/goi-alineadores.yaml --execute     # crea
```

En seco: valida el plan contra el estándar y el contrato (incluidos la sede de
la campaña y los textos de cada anuncio), y arma el payload exacto que se
enviaría a la API de Meta, sin llamar a la red y sin token. Sale con 0 si el
plan es válido, 1 si no cumple el estándar (lista los errores con código y
ruta) y 2 si el uso o la lectura fallan.

Con `--execute` crea de verdad, en este orden: vídeos pendientes de subir →
campaña → conjuntos → creativos → anuncios. Todo queda **PAUSED**. Si un paso
falla se deshace lo creado en orden inverso (anuncios → creativos → conjuntos →
campaña → vídeos subidos) y el comando sale con error informando qué se creó y
qué se borró (S12: o la campaña completa y pausada, o nada).

El token va en la variable de entorno `META_ACCESS_TOKEN`: nunca se lee del
repo ni se imprime, y si falta el comando falla antes de tocar la red.

Cada ejecución exitosa escribe `campaigns/creados/<slug>-<AAAAMMDD-HHMM>.yaml`
con la campaña, los conjuntos, los creativos, los anuncios, el `video_id` de
cada anuncio (el del plan o el que devolvió la subida), el plan de origen y la
fecha. Sin secretos.

Códigos de salida: `0` ok · `1` el plan no cumple el estándar · `2` uso, lectura
o token · `3` la ejecución falló y se deshizo · `4` la ejecución falló y
quedaron objetos huérfanos (el error lista los ids para limpiarlos a mano).

Códigos de error que puede devolver el validador: `CLINICA_INEXISTENTE`,
`CONTRATO_NO_COINCIDE`, `CONTRATO_PIXEL_AUSENTE`, `CONTRATO_PAGINA_AUSENTE`,
`CONTRATO_DOMINIO_AUSENTE`, `CONTRATO_SEDE_SIN_COORDENADAS`,
`CONTRATO_SEDE_SIN_LANDING`, `CONTRATO_SEDE_SIN_DIRECCION`, `SEDE_AUSENTE`,
`SEDE_INEXISTENTE`, `SEDE_EN_CONJUNTO`, `NOMBRE_MENCIONA_OTRA_SEDE`,
`ESTRUCTURA_INVALIDA`, `PRESUPUESTO_AUSENTE`, `PRESUPUESTO_CBO_EN_CONJUNTO`,
`PRESUPUESTO_ABO_EN_CAMPANA`, `PRESUPUESTO_INVALIDO`,
`PRESUPUESTO_TIPO_INVALIDO`, `MONEDA_NO_SOPORTADA`, `SIN_CONJUNTOS`,
`CONJUNTO_SIN_NOMBRE`, `CONJUNTO_SIN_ANUNCIOS`, `ANUNCIO_SIN_VIDEO`,
`ANUNCIO_SIN_ANGULO`, `ANUNCIO_SIN_TITULO`, `ANUNCIO_SIN_TEXTO`,
`TITULO_IGUAL_AL_TEXTO`, `TEXTO_SIN_DIRECCION`,
`TEXTO_CON_PROMESA_PROHIBIDA`, `ANGULO_REPETIDO`, `VIDEO_AMBIGUO`,
`VIDEO_ID_INVALIDO`, `VIDEO_ARCHIVO_INVALIDO`, `VIDEO_ARCHIVO_INEXISTENTE`,
`ANUNCIO_SIN_VIDEO_ID`, `GEOLOCALIZACION_AUSENTE`, `GEOLOCALIZACION_INVALIDA`,
`UBICACION_FUERA_DEL_ESTANDAR`, `FUERA_DEL_ESTANDAR`, `CAMPO_DESCONOCIDO`.
