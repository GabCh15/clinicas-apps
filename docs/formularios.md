# Formularios de captación — reglas del repo

Reglas que valen para **todos** los formularios de pacientes de cualquier
clínica. No son preferencias de diseño: son requisitos del titular de los datos
y de las políticas de Meta, y se aplican igual en landings nuevas y viejas.

## Consentimiento: se acepta al enviar, sin casilla

El consentimiento **no es una casilla**. El formulario dice, junto al botón:

```
Al enviar aceptas la política de privacidad y que te contactemos para
informarte sobre <lo que sea este formulario>.
```

con enlace a `/privacidad`. El envío mismo es la aceptación.

Lo que **no** se hace:

```
una casilla obligatoria de "acepto"
un checkbox preseleccionado
un enlace sin texto de aceptación al lado del botón
```

En el código, el consentimiento viaja como `consent: true` desde el propio
formulario, porque el acto de enviar ya lo expresa. El servidor sigue exigiendo
`consent === true` en todos los flujos de pacientes: no es opcional, solo deja
de pedirse con un clic.

Motivo: la casilla añade fricción sin añadir garantía —el titular ya declara la
base jurídica en `/privacidad`— y en la práctica se marcaba sin leer.

## Email opcional en pacientes

En formularios de pacientes el email **no** es obligatorio. En reclutamiento
(RRHH) sí lo es: ahí el email es el canal de respuesta.

## Nada de campos libres de salud

Ni `<textarea>`, ni campos de texto donde el paciente describa síntomas. Las
preguntas de salud van con opciones cerradas (`radio`, `checkbox`) o no van.
Es requisito de las restricciones de datos de salud de Meta.

## `/privacidad` siempre enlazada

Todo formulario de pacientes enlaza a `/privacidad` de **su** clínica. El texto
lo resuelve `PRIVACY_CONTROLLERS`: no se escribe un responsable a mano.

## Cómo se comprueba

Los tests de cada landing verifican que:

1. el formulario no tiene checkbox de consentimiento;
2. existe el texto «Al enviar aceptas» con enlace a `/privacidad`;
3. el email no lleva `required`;
4. no hay `textarea` ni campos libres de salud.
