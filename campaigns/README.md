# Campañas de Meta

Tres documentos, tres dueños distintos:

| Archivo | Qué es | Quién lo decide |
| --- | --- | --- |
| `estandar.yaml` | Lo que NO varía: ubicaciones, edad/género, destino, CTA, url_tags, estado inicial. | El dueño. Es la fuente de verdad (S14): el ejecutor no lo reinterpreta ni lo completa. |
| `clinicas/<slug>.yaml` | El contrato de la clínica: cuenta, página, píxel, dominio, sedes con coordenadas y landing. | La clínica, verificado contra la API. Si falta un valor queda `null` con su motivo. |
| `planes/<slug>-<sede>.yaml` | Lo variable de UNA campaña: estructura de presupuesto, conjuntos, presupuesto, geografía, vídeos y ángulos. | Quien pide la campaña. |

El texto de cada anuncio (título y texto principal) no va en el plan: lo genera
la IA desde la transcripción del vídeo y la sede del anuncio (S7/S8).

## Plan

```yaml
version: 1
nombre: KP Dental · Moratalaz · Implantes # nombre de la campaña
clinica: kp-dental # -> campaigns/clinicas/kp-dental.yaml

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
      sede: moratalaz # coordenadas del contrato: nunca se escriben a mano
      radio_km: 10
    anuncios:
      - video: implantes-moratalaz-01
        angulo: precio-implantes # distinto en cada anuncio (S7)
      # sede: av-asturias   # opcional: cambia la landing de ese anuncio
```

Cada anuncio declara su vídeo de una de estas dos formas, excluyentes (T4):

```yaml
      - video: GL_6 # nombre con el que se lee el anuncio
        video_id: "1687598476101205" # ya está subido en la biblioteca de la cuenta
        angulo: alineadores-invisibles

      - video: GL_7
        video_archivo: videos/gl7.mp4 # ruta local (relativa a la raíz del repo)
        angulo: dientes-sin-brackets
```

Con `video_archivo` el ejecutor sube el archivo a la cuenta (`POST
/act_<id>/advideos`) antes de crear la campaña y usa el id que devuelve Meta. En
seco no se toca la red: se muestra la ruta y queda «pendiente de subir». Un
`video_archivo` que no existe es error de validación al ejecutar, no un aviso.

La geografía admite dos tipos, con los campos de su tipo y no los del otro
(mezclarlos es `GEOLOCALIZACION_INVALIDA`):

```yaml
    geolocalizacion: # radio sobre las coordenadas de una sede del contrato
      tipo: radio
      sede: moratalaz
      radio_km: 10

    geolocalizacion: # ciudad de Meta con su radio en millas
      tipo: ciudad
      sede: goi # de acá cuelga la landing del anuncio
      clave: "680130" # clave de ciudad de Meta
      nombre: Ciudad Real
      pais: ES
      radio_millas: 19
```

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

En seco: valida el plan contra el estándar y el contrato, y arma el payload
exacto que se enviaría a la API de Meta, sin llamar a la red y sin token. Sale
con 0 si el plan es válido, 1 si no cumple el estándar (lista los errores con
código y ruta) y 2 si el uso o la lectura fallan.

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
`CONTRATO_SEDE_SIN_LANDING`, `SEDE_INEXISTENTE`, `ESTRUCTURA_INVALIDA`,
`PRESUPUESTO_AUSENTE`, `PRESUPUESTO_CBO_EN_CONJUNTO`,
`PRESUPUESTO_ABO_EN_CAMPANA`, `PRESUPUESTO_INVALIDO`,
`PRESUPUESTO_TIPO_INVALIDO`, `MONEDA_NO_SOPORTADA`, `SIN_CONJUNTOS`,
`CONJUNTO_SIN_NOMBRE`, `CONJUNTO_SIN_ANUNCIOS`, `ANUNCIO_SIN_VIDEO`,
`ANUNCIO_SIN_ANGULO`, `ANGULO_REPETIDO`, `VIDEO_AMBIGUO`, `VIDEO_ID_INVALIDO`,
`VIDEO_ARCHIVO_INVALIDO`, `VIDEO_ARCHIVO_INEXISTENTE`, `ANUNCIO_SIN_VIDEO_ID`,
`GEOLOCALIZACION_AUSENTE`, `GEOLOCALIZACION_INVALIDA`,
`UBICACION_FUERA_DEL_ESTANDAR`, `FUERA_DEL_ESTANDAR`, `CAMPO_DESCONOCIDO`.
