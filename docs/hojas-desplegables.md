# Los desplegables de las hojas de leads

Una hoja de leads tiene seis desplegables en las columnas `V` a `AA`. Este es el
estándar, y es igual en las siete hojas (las seis clínicas y la plantilla):

| Columna | Título | Opciones |
| --- | --- | --- |
| `V` | ¿AGENDADO? | `Sí` · `No` |
| `W` | RECORDATORIO 24H | `Sí` · `No` |
| `X` | ¿ACUDIÓ? | `Sí` · `No` · `No, no avisa` · `No, reagenda` · `No, cancela` |
| `Y` | ¿COMPRÓ? | `Sí` · `No` · `Pendiente de Responder` |
| `Z` | ¿COMPRÓ MÁS? | `Sí` · `No` |
| `AA` | FORMA DE PAGO | `Prontopago` · `Financia` · `Por tto realizado` · `Otro` |

Y en `U` **FECHA CITA** va un **calendario** (`DATE_IS_VALID`) en toda la columna,
también en la plantilla:

```bash
node scripts/hojas/desplegables.mjs fecha-cita
```

No corrige nada: lo que la clínica escriba y no sea una fecha se queda marcado en
rojo, que es justo lo que se quiere ver. La fecha de alta (`FECHA`) no lleva
calendario: la escribe la app en formato `dd/mm/yyyy hh:mm`.

Solo `¿ACUDIÓ?` lleva la lista larga: es la única columna donde tiene sentido
distinguir entre no avisar, reagendar y cancelar. Las demás son `Sí`/`No`, salvo
`¿COMPRÓ?` (`Y`), que además tiene `Pendiente de Responder` (fondo `#ffe5a0`, para
el paciente que se lo está pensando).

Cada opción lleva su color. Ese color no es decoración: la clínica lee la hoja
de un vistazo y el verde o el rojo le dicen el estado sin leer el texto.

## Comprobar

```bash
node scripts/hojas/desplegables.mjs verificar
```

Lee cada columna por separado y dice cuántas celdas tienen cada regla. Lo
correcto es **una sola regla por columna y la del estándar**:

```
barbara-lizaur     V:ok  W:ok  X:ok  Y:ok  Z:ok
```

## Aplicar

```bash
node scripts/hojas/desplegables.mjs aplicar                # las siete hojas
node scripts/hojas/desplegables.mjs aplicar kp-dental      # solo una
```

El script **no escribe valores**: usa `PASTE_DATA_VALIDATION`, que solo copia la
validación. Se puede lanzar con las clínicas trabajando.

Qué hace, y por qué así:

1. Copia la pestaña `LEADS` de la plantilla `INICIALES` al libro destino con
   `spreadsheets.sheets.copyTo`. Esa copia **viaja con los colores** de cada
   opción.
2. Pega la **fila 2** de cada columna sobre toda la columna del destino. Una
   sola fila basta: Sheets la replica. Tiene que ser una fila **con**
   validación; pegar una fila vacía borra las reglas del destino en vez de
   rellenarlas.
3. Borra la pestaña temporal.
4. Vuelve a verificar.

### Por qué no basta con la API de validación

`setDataValidation`, `copyPaste` con `PASTE_DATA_VALIDATION` desde una celda
normal y `repeatCell` copian **la regla** y dejan las opciones **sin color**. El
color de cada opción vive dentro de la definición del desplegable y la API v4 no
lo expone ni lo escribe: no aparece en `dataValidation`, no se puede leer de una
celda, y en estas hojas no hay ninguna regla de formato condicional de la que
venga. Tampoco sirve leer el fondo de la celda: está «sin fondo», el color es del
chip.

La única forma de mover el color es mover una pestaña entera (`copyTo`) y pegar
desde ella. Por eso la plantilla `INICIALES` es la fuente: es la que conserva los
colores de referencia.

### Si se pierden los colores

Pasó una vez, aplicando la regla con `repeatCell`: se quedó la regla correcta y
se fue el chip. Se recupera así:

1. En `INICIALES`, `Archivo › Historial de versiones`: restaurar una versión
   anterior al destrozo. La plantilla no tiene leads, así que no se pierde nada.
2. `node scripts/hojas/desplegables.mjs aplicar` para repartirla otra vez.

## Antes de cambiar una regla: migrar los valores

Un desplegable nuevo marca en rojo lo que no encaja. Antes de aplicarlo hay que
mirar qué hay escrito y decidir caso por caso:

- Si el valor viejo **significa lo mismo** con otra caja (`SÍ` → `Sí`), se
  reescribe el valor.
- Si es de la lista vieja y no encaja (`No, cancela` en `¿AGENDADO?`), se pone
  el valor válido y **el texto original queda como nota de la celda**, para no
  perder lo que escribió la clínica.
- Si es texto libre que no es una respuesta (una nota en `¿COMPRÓ MÁS?`), se
  deja el texto como nota y la celda vacía. No se inventa un `No`.

## Límites conocidos

- **Las filas que oculta un filtro no aceptan cambios de validación por API.**
  La escritura devuelve `200` y la regla no cambia; tampoco cambia copiando la
  pestaña de la plantilla, ni con la fila visible, ni con una opción inventada de
  prueba. Descartado antes que fuera por celdas combinadas (no hay), por
  protección (solo cubren `A`..`N`), por fórmulas (son textos) o por caché de
  lectura. La causa es el **filtro básico**: en estas hojas filtra `V`
  (`¿AGENDADO?`) ocultando los `No`, y esas filas quedan fuera del alcance de la
  escritura. Por eso `aplicar` **quita el filtro, escribe y lo repone** con sus
  mismos criterios. Si algún día se ve una columna a medias, mirar si esa hoja
  tiene filtro.
- **`includeGridData` comprime el array `values`** cuando una fila tiene celdas
  vacías, así que indexar por posición dentro de una fila da resultados falsos.
  Por eso todo se lee y se verifica **columna a columna**.
- **Sheets devuelve `429` con facilidad** cuando se encadenan muchas lecturas:
  el script reintenta con espera creciente y, si aun así falla, lo dice por libro
  en vez de dar la hoja por rota.
- **La API de Drive está deshabilitada** en el proyecto de la cuenta de
  servicio: no se pueden listar revisiones ni restaurar versiones por API. Eso
  se hace en la interfaz.
