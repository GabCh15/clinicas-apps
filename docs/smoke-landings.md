# Declarar y mantener el smoke de una landing

El smoke no prueba «que la página cargue»: comprueba **lo que declaramos de ella**
en `smoke/landings.config.mjs`. Por eso la entrada del config es el contrato, y
cambiarla es cambiar lo que se exige.

## Landing nueva con flujo nuevo

Una entrada por landing:

```js
{
  clave: "kp-moratalaz",              // nombre único; es el que sale en los logs
  clinica: "kp-dental",
  ruta: "/moratalaz",
  host: HOST_POR_CLINICA["kp-dental"],
  formulario: "#kp-lead-moratalaz-hero-form",
  campos: [                            // cada campo, con SU columna
    { sel: '…input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
    { sel: '…input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
    { sel: '…input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
  ],
  espera: "/gracias?lead_ok=1",        // destino exacto que debe alcanzar
  continuacion: { … },                 // el paso 2, si existe: su destino y sus campos
  envio: { ariaBusy: true },           // señal de «enviando…» para no pulsar dos veces
  estandar: true,                      // declara columna por campo (landings del estándar)
  hoja: { id: "…", tab: "LEADS", columnaId: "ID" },
  variantes: [ { nombre: "honeypot" }, … ],
  pixel: { espera: ["user_lead"], prohibe: [] },
}
```

Orden de trabajo:

1. La entrada en el config, con **todos** los campos y su columna.
2. La variante `honeypot` es obligatoria; añade las del flujo (un paso que no
   convierte, un teléfono inválido, un email vacío) según lo que decida el
   servidor.
3. Si el flujo tiene reglas propias, fíjalas en `smoke/plan.test.mjs` (qué debe
   esperarse) antes de correrlo en el navegador.
4. `npm run smoke:build -- <clínica>` y leer el rojo entero: qué POST, qué estado,
   qué texto vio el paciente, en qué fila y columna quedó.

`tests/smoke-cobertura.test.ts` es la red: falla si una landing de una campaña
**activa** no tiene smoke, si un campo del estándar no declara columna, si falta
`honeypot`, o si marcas algo `opcional` sin `razonOpcional` escrita.

## Cambio en un flujo que ya tiene smoke

| Cambio | Qué se toca |
| --- | --- |
| Campo nuevo o renombrado | `campos` (y `columna` si es del estándar) |
| Paso nuevo o destino del paso | `continuacion` |
| Destino distinto | `espera` |
| Píxel distinto | `pixel.espera` / `pixel.prohibe` |
| Validación nueva | una variante que la ejerza |
| Hoja, pestaña o columna | `hoja` |
| Landing que sale de uso | `opcional` + `razonOpcional` (no borrar la entrada) |

Regla: **el mismo commit**. Si el comportamiento cambia y el smoke no, el smoke
miente y la próxima vez no se le cree. Y nunca `--no-verify`.

El arnés, al abrir cada formulario, enumera sus campos reales y los compara con
`campos` en las dos direcciones: un campo declarado que ya no existe y un campo
con `name` que la entrada no declara son rojo y frenan el despliegue.
Sólo se ignoran `type="hidden"`, el honeypot y el botón de envío; cualquier otra
cosa que haya que ignorar se declara en la entrada con
`integrados: [{ name: "cupon", razon: "lo añade una integración" }]`, y el arnés
la exige igual: si el ignorado desaparece, también es rojo.

## Leer un rojo

```
no salió ninguna petición          el formulario no envió: sepa por qué (envío nativo,
                                   clic desviado) — el mensaje ya lo distingue
POST con 502                       la app recibió y falló al guardar: mira el detalle
                                   (429, cabecera, permiso)
la fila no aparece                 el alta no se guardó, o se borró (¿corrida en paralelo?)
la fila está corrida               el id aparece en otra columna: escritura desplazada
el flujo declara X y la landing
llevó a Y                          el destino declarado no coincide con el real
el campo declarado no está         la entrada declara un campo que la landing ya no tiene
sobra el campo name "X"            la landing tiene un campo que la entrada no declara:
                                   decláralo en `campos` o en `integrados` con su razón
```

Antes de llamarlo falso rojo: mira el POST y la hoja. Un rojo con destino distinto
no es falso por defecto.
