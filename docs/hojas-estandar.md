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
clínica. Los valores se escriben legibles.

**Pestaña consolidada** (`LEADS`): es la cola técnica. Ahí da igual la
legibilidad; mandan los datos crudos.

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

Fecha ISO en `FECHA ENTRADA`, `manana`/`mediodia`/`tarde` sin adornar, y los
campos técnicos: `ID`, `CATEGORIA`, `SLUG`, `UTM_SOURCE`, `UTM_MEDIUM`,
`UTM_CAMPAIGN`, `UTM_CONTENT`, `UTM_TERM`. Ambas pestañas llevan el **mismo ID**
para poder cruzarlas.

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
