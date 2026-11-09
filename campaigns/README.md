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
```

En seco: valida el plan contra el estándar y el contrato, y arma el payload
exacto que se enviaría a la API de Meta, sin llamar a la red. Sale con 0 si el
plan es válido, 1 si no cumple el estándar (lista los errores con código y
ruta) y 2 si el uso o la lectura fallan. La ejecución real (T4) todavía no está
implementada: sin `--dry-run` el comando no crea nada.

Códigos de error que puede devolver el validador: `CLINICA_INEXISTENTE`,
`CONTRATO_NO_COINCIDE`, `CONTRATO_PIXEL_AUSENTE`, `CONTRATO_PAGINA_AUSENTE`,
`CONTRATO_DOMINIO_AUSENTE`, `CONTRATO_SEDE_SIN_COORDENADAS`,
`CONTRATO_SEDE_SIN_LANDING`, `SEDE_INEXISTENTE`, `ESTRUCTURA_INVALIDA`,
`PRESUPUESTO_AUSENTE`, `PRESUPUESTO_CBO_EN_CONJUNTO`,
`PRESUPUESTO_ABO_EN_CAMPANA`, `PRESUPUESTO_INVALIDO`,
`PRESUPUESTO_TIPO_INVALIDO`, `MONEDA_NO_SOPORTADA`, `SIN_CONJUNTOS`,
`CONJUNTO_SIN_NOMBRE`, `CONJUNTO_SIN_ANUNCIOS`, `ANUNCIO_SIN_VIDEO`,
`ANUNCIO_SIN_ANGULO`, `ANGULO_REPETIDO`, `GEOLOCALIZACION_AUSENTE`,
`GEOLOCALIZACION_INVALIDA`, `UBICACION_FUERA_DEL_ESTANDAR`,
`FUERA_DEL_ESTANDAR`, `CAMPO_DESCONOCIDO`.
