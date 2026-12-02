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
columnas del bloque estándar (las mismas que hoy tienen GOI, Sánchez, Fades,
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
| GOI | a medias: conviven `LEADS` técnica y `LEADS_PRUEBA` |
| resto | pendiente, con su `LEADS` canónica de 12 columnas |

Nadie migra de golpe: cada clínica pasa cuando su campaña arranca con el
estándar.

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
| Sánchez Arranz, Dentalara, Fades, Doctor Touron, Bárbara Lizaur | pendientes | pendientes |
