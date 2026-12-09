# Hojas de leads — estándar de escritura

Cómo escribe el código en las hojas de una clínica. Vale hoy para KP Dental y es
el contrato a replicar en el resto de clínicas.

## Cinco reglas que no se rompen

1. **El código no toca formato.** Ni colores, ni anchos, ni bordes, ni
   combinaciones. Cero `repeatCell`, cero copia de estilos. La única excepción
   aceptada es la que la propia hoja ya define: la fecha se escribe como valor y
   hereda el formato de fecha de su columna.
2. **Nada de plantillas ni clones.** No se copia una fila ni una pestaña como
   molde: si la clínica agrega o mueve columnas, el molde queda viejo y escribe
   cualquier cosa.
3. **Todo por nombre.** Cada columna se resuelve leyendo el nombre de la fila 1
   de la pestaña viva. Si un nombre no está, se corta con un error explícito; no
   se adivina la posición.
4. **Nunca sobre una fórmula.** Si la celda destino ya tiene una fórmula, no se
   escribe. Se rellena sólo lo vacío.
5. **La fila se calcula, no se deja al azar.** `values.append` se deja engañar
   por una hoja formateada: se va al fondo. La primera fila libre es la última
   con `NOMBRE` más uno.

## Cuando hay nombres repetidos

Un bloque de cabecera pegado a la derecha de la pestaña repite nombres como
`NOMBRE` o `CONTACTO WHATSAPP`. Si el código resuelve todos los índices que
coinciden, escribe la fila dos veces: una en la columna que la clínica ve y otra
en un bloque fantasma, y Google puede rechazar la escritura entera. **Manda
siempre la primera aparición del nombre, de izquierda a derecha**, y la fila se
escribe una sola vez.

## Dos clases de pestaña

**Pestaña de campaña** (`LEADS_IMPLANTES`, una por campaña): es la vista de la
clínica. Los valores se escriben legibles. Queda **congelada como histórico**
cuando la clínica pasa al estándar.

**Pestaña consolidada** (`LEADS`): es la cola técnica. Ahí da igual la
legibilidad; mandan los datos crudos.

## El estándar: una sola `LEADS` por clínica (decisión del 2/12/2026)

Cada clínica tiene **una única pestaña de leads**, llamada `LEADS`, con las 34
columnas del bloque estándar (las mismas que hoy tienen GOI, Sánchez,
Trinidad, Dentalara, Bárbara y KP en su `LEADS_PRUEBA`). Las pestañas por
campaña no se borran: se dejan congeladas como histórico y dejan de recibir
filas.

**Las columnas propias de una clínica no se agregan a la cabecera: van a
`DETALLE`.** Ahí se escribe una línea por dato, con etiqueta:

```
Horario de llamada: Tarde
Forma de pago: Mensualidades
Nómina o aval: Sí
Cuota: 150-400 €/mes
```

Así la cabecera es la misma en todas las clínicas y lo particular no se pierde:
se lee en una celda. `DETALLE` es de la app; `MOTIVO DE CONSULTA` es de la
clínica y la app no la escribe nunca.

Estado de la migración:

| Clínica | Estado |
| --- | --- |
| Bárbara Lizaur | migrada (`LEADS` de 34 columnas, campaña congelada) |
| Lahera | migrada de origen |
| Doctor Touron | migrada: escribe en `LEADS` y `LEADS_IMPLANTES` queda congelada como histórico |
| GOI | a medias: conviven `LEADS` técnica y `LEADS_PRUEBA` |
| resto | pendiente, con su `LEADS` canónica de 12 columnas |

Nadie migra de golpe: cada clínica pasa cuando su campaña arranca con el
estándar. La pestaña de campaña de una clínica migrada **no se borra**: se deja
como histórico, deja de recibir filas y el código no la escribe ni la lee.

**Doctor Touron, cerrada (09-12).** La web de WordPress de la clínica **deja de
usarse**: no queda ninguna otra fuente de leads, así que todo cae en su `LEADS`.
El dueño ocultó `LEADS_OLD` y `LEADS_IMPLANTES`; la única pestaña viva es `LEADS`,
con las 260 filas migradas. No hay dual-write que mantener ni pestaña paralela que
sincronizar.

La cabecera viva manda sobre la tabla: en Doctor Touron la `LEADS` real tiene 30
columnas (faltan cuatro de la clínica) y el dueño puso el bloque técnico delante
(`ID`, `SLUG`, `UTM_*`). Por eso todo se alinea por NOMBRE contra la fila 1 y
nadie escribe por posición.

## Qué escribe el código en una pestaña de campaña

| Columna | Valor | Detalle |
| --- | --- | --- |
| `FECHA ENTRADA` | instante de entrada, hora de Madrid | fecha **real**, formato `dd/mm/aaaa hh:mm`, para poder ordenar y filtrar |
| `HORARIO PARA LLAMAR / MOTIVO DE CONSULTA` | `Mañana`, `Mediodía`, `Tarde` | el formulario manda `manana`, `mediodia`, `tarde` |
| `NOMBRE` | tal cual lo escribió el paciente | |
| `MÓVIL` | teléfono | se escribe como **texto** para no perder el `+34` |
| `EMAIL` | tal cual, o vacío | es opcional en el formulario |
| `CONTACTO WHATSAPP` | fórmula `HYPERLINK` con `INDIRECT("D" & ROW())` | una por fila: la fila nueva no hereda formato |
| `¿ AGENDADO ?`, `RECORDATORIO 24 H`, `RECORDATORIO 3 H`, `¿ ACUDIÓ ?`, `¿ COMPRÓ ?`, `¿ COMPRÓ MÁS ?`, `ESTADO`, `MOTIVO DE ACTUALIZACIÓN` | **sin valor** | se le aplica la regla de desplegable, con las mismas opciones que la fila de referencia |
| el resto | **nada** | intentos, envío, observaciones, presupuesto, facturación: son de la clínica |

Los nombres de columna admiten alias razonables: `MÓVIL` o `TELEFONO`. Lo que no
se hace es caer en la columna vecina.

## Qué escribe en la pestaña consolidada `LEADS`

> **Superado.** Con la migración a una sola pestaña `LEADS` (2026-12) la forma
> vigente es la de «Estándar de columnas y tipos», al final de este documento.
> Esta tabla describe el modelo anterior de dos pestañas y se conserva como
> historia de por qué la consolidada técnica existió.

La consolidada tiene una forma única, la misma en las ocho hojas, y la manda el
dueño — no este documento:

| # | Columna | Valor |
| --- | --- | --- |
| A | `ID` | identificador del lead, el mismo que en su pestaña de campaña |
| B | `FECHA ENTRADA` | fecha **ISO cruda** (la consolidada es la cola técnica) |
| C | `NOMBRE` | tal cual |
| D | `MÓVIL` | tal cual, como texto |
| E | `EMAIL` | tal cual, o vacío |
| F | `SLUG` | la landing de origen |
| G–K | `UTM_SOURCE`, `UTM_MEDIUM`, `UTM_CAMPAIGN`, `UTM_CONTENT`, `UTM_TERM` | el dato crudo de la campaña |
| L | `CAMPAÑA` | el **nombre legible** de la campaña, resuelto en código a partir del id que lleva `UTM_CAMPAIGN`; si el id no está en el catálogo, se deja el id crudo tal cual (nunca una celda vacía que parezca "sin campaña") |

`UTM_CAMPAIGN` guarda el **id crudo** que manda Meta y `CAMPAÑA` el nombre con el
que la clínica reconoce la campaña: las dos columnas conviven, ninguna sustituye
a la otra.

**No hay `CATEGORIA`.** Esa columna la inventó el contrato y nunca la llenó nadie;
el dueño decidió quitarla el 2026-11-17. Tampoco viajan los campos de landing
(`motivo`, `niño`): esos son la vista de trabajo de la clínica y se quedan en su
pestaña de campaña. Ambas pestañas llevan el **mismo ID** para poder cruzarlas.

Regla de la casa: **toda landing tiene su pestaña de campaña y toda landing
escribe también en `LEADS`**.

La escritura a `LEADS` es best-effort: si falla, se registra
(`kp_dental_leads_ingesta_error`) y el lead se conserva en su pestaña de campaña.

## Coste por lead

Máximo tres peticiones a la API, y ninguna lectura de más de 2.000 filas:

1. una lectura que trae la cabecera y la columna `NOMBRE`;
2. una escritura con los valores de la fila;
3. una escritura de las reglas de desplegable.

La versión anterior leía hasta 1.500 filas en bloques de 200 —ocho peticiones—
y en producción devolvía 502. No se repite.

## Zona horaria
La hoja tiene **una sola** zona horaria para todo el archivo
(`spreadsheetProperties.timeZone`), no una por espectador. La de KP está en
`Europe/Madrid` con `locale` `es_ES`; sin eso las horas se muestran con el
desfase de la zona configurada, que por defecto suele ser la de la cuenta que
creó el archivo.

## Estado por clínica

| Clínica | Pestaña de campaña | Consolidada `LEADS` |
| --- | --- | --- |
| KP Dental | `LEADS_IMPLANTES`, con este estándar | creada |
| Goi | pendiente de estandarizar | creada |
| Doctor Touron | `LEADS_IMPLANTES`, congelada como histórico | migrada (30 columnas; bloque técnico primero) |
| Sánchez Arranz, Dentalara, Bárbara Lizaur | pendientes | pendientes |

Fades salió del desarrollo activo y vive en `old/fades/` (su hoja no se tocó):
cómo revivirla, en `old/README.md`.

## Estándar de columnas y tipos (una sola `LEADS`, 2026-12)

La pestaña `LEADS` de cada clínica tiene **34 columnas, en este orden**. La
columna y su tipo no se negocian; el orden tampoco. Quien escribe cada una
decide cómo se lee la hoja: lo que escribe la app se puede recalcular, lo que
escribe la clínica no se toca jamás.

| # | Columna | Tipo | Quién escribe |
| --- | --- | --- | --- |
| A | `FECHA` | fecha real (no texto) | la app |
| B | `NOMBRE` | texto | la app |
| C | `TELEFONO` | **texto** (conserva `+` y ceros) | la app |
| D | `EMAIL` | texto, opcional | la app |
| E | `ORIGEN` | texto corto: el servicio de la landing | la app |
| F | `CAMPAÑA` | texto: nombre legible de la campaña | la app |
| G | `DETALLE` | texto `etiqueta: valor · etiqueta: valor` | la app |
| H | `ENVIO WHATSAPP` | texto o fecha | la clínica |
| I | `MOTIVO DE CONSULTA` | texto | la clínica |
| J–M | `INTENTO DE CONTACTO #1..#4` | texto libre (fecha + nota) | la clínica |
| N | `FECHA CITA` | **texto original**, nunca normalizado | la clínica |
| O | `¿AGENDADO?` | desplegable SÍ/NO | la clínica |
| P | `RECORDATORIO 24H` | desplegable SÍ/NO | la clínica |
| Q | `¿ACUDIÓ?` | desplegable SÍ/NO | la clínica |
| R | `¿COMPRÓ?` | desplegable SÍ/NO | la clínica |
| S | `¿COMPRÓ MÁS?` | desplegable SÍ/NO | la clínica |
| T | `FORMA DE PAGO` | desplegable de la clínica | la clínica |
| U | `OBSERVACIONES` | texto | la clínica |
| V | `PRESUPUESTO (€)` | número | la clínica |
| W | `ACEPTADO (€)` | número | la clínica |
| X | `FACTURACIÓN (€)` | número | la clínica |
| Y | `ESTADO` | desplegable con la lista de la clínica | la clínica |
| Z | `ANOTACIONES` | texto | la clínica |
| AA | *(vacía)* | reservada | nadie |
| AB | `ID` | texto opaco (hash determinista) | la app |
| AC | `SLUG` | texto: la landing | la app |
| AD–AH | `UTM_SOURCE`, `UTM_MEDIUM`, `UTM_CAMPAIGN`, `UTM_CONTENT`, `UTM_TERM` | texto | la app |

### Regla de fechas

1. **`FECHA` es una fecha real**, no texto: serial de Sheets con el patrón
   `dd/mm/yyyy hh:mm`. Así se ordena y se filtra por fecha de verdad. Vale igual
   para GOI, TF, BL y las que migren después.
2. **`FECHA CITA` es de la clínica**: se guarda el texto tal cual lo escribió,
   sin normalizar y sin formato impuesto. La clínica escribe ahí lo que quiere.
3. **La fecha de alta nunca se toma de una cita futura.** Si un lead no trae
   fecha, se usa la cita solo si ya pasó; si no, la del lead anterior + 1 día.
   Un alta no puede ser futura.
4. Al migrar, se ordena por `FECHA` antes de escribir, y se escribe **sin
   insertar filas** (`OVERWRITE`): insertar empuja el diseño de la hoja hacia
   abajo y los datos caen sin desplegables.
5. Una corrección posterior toca **una columna y una celda a la vez**. Nunca se
   reescribe el bloque entero desde un respaldo: eso borra lo que la clínica
   haya editado a mano.

## El ancla del alta va por `NOMBRE`, y no se cambia

Cuando la app da de alta un lead, busca la última fila con `NOMBRE` y escribe
debajo. Esa elección NO se cambia por «última fila con contenido»: los
desplegables de las columnas cerradas existen hasta la fila 1000 y **cuentan como
contenido**, así que el alta se iría a la fila 1001. Ya pasó.

Consecuencia que hay que respetar: **`NOMBRE` es obligatorio en toda fila de lead**.
Si una fila con datos no tiene nombre y queda la última, el siguiente alta escribe
encima. Por eso los adaptadores escriben `NOMBRE` siempre, y las filas migradas
también lo llevan.

## Una sola corrida de smoke a la vez

El ritmo de la limpieza (~50 peticiones/minuto) protege a una corrida de sí misma,
no de la suma con otra: dos smokes a la vez pasan del techo de Sheets y llegan los
429. La regla es una corrida a la vez, y la sostiene la persona que los lanza: no
hay cerrojo en el código, por decisión explícita (lo lleva el dueño).
