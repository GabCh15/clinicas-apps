# Arquitectura — índice de consulta

No hace falta leerlo entero: sirve para contestar rápido. Si algo no está aquí,
no lo afirmo: lo verifico en el código.

## El camino de un lead

```
formulario (Astro + JS)
  → POST /api/lead
  → functions/api/_lib/validate.ts      valida y normaliza (sin texto libre de salud)
  → functions/api/adapters/<clinica>.ts escribe la fila en la hoja (por NOMBRE de columna)
  → functions/api/_lib/notify.ts        un correo Brevo + push Expo
  → redirección al destino de la landing
  → src/components/PixelManager.astro   dispara user_lead en la página de gracias
```

Puntos únicos que gobiernan todo (tocar con cuidado, afectan a las nueve):

| archivo | decide |
| --- | --- |
| `functions/api/lead.ts` | gate del aviso, spam sin conversión, redirecciones, paso 2 de KP |
| `functions/api/_lib/validate.ts` | campos válidos por landing; el bug del horario de Trinidad vivió aquí |
| `functions/api/_lib/notify.ts` | destinatarios (clínica + internos), asunto, Brevo |
| `functions/api/_lib/leadEmail.ts` | «Le interesa: <servicio>» por landing |
| `src/components/PixelManager.astro` | qué evento y en qué página; `window.__pixelEventos` para el smoke |

## Clínicas

| slug | hoja de leads | landing con campaña | conversión |
| --- | --- | --- | --- |
| `kp-dental` | `1rx9ky…OE4U` · 🟩 LEADS_MORATALAZ / ⭕ LEADS_AVASTURIAS | `/moratalaz`, `/av-asturias` | `/gracias?lead_ok=1` si califica |
| `lahera-dental` | `1uVF-k7…op-o` · LEADS | `/impl` → `/preguntas` | `/gracias?lead_ok=1` si califica |
| `goi` | `13UH-my…ciB5Q` · LEADS_ESTETICA | `/estetica` | `/gracias?lead_ok=1` |
| `doctor-touron` | `1IRZj-…rutE` · LEADS_IMPLANTES | `/impl` | `/gracias?lead_ok=1` |
| `barbara-lizaur` | `1tRX9r…XqF0` · LEADS | `/impl` | `/gracias?lead_ok=1` |
| `trinidad-fonolla` | `1gT3nl…fc5Y` · LEADS | `/sonrisa` | `/gracias?lead_ok=1`; niño sano → `/gracias-cordoba/` |
| `sanchez-arranz` | `1ed8OE…VLxU` | sin campaña viva | `/gracias?lead_ok=1` |
| `dentalara` | `1TaTVk…MxU` | sin campaña viva | `/gracias?lead_ok=1` |

Fades ya no está en desarrollo activo: su código vive en `old/fades/` y su hoja
(`1Esnd6…JThk`) y su cuenta de Meta no se tocaron. Cómo revivirla, en
`old/README.md`.

Una hoja por clínica, una sola pestaña `LEADS` de 34 columnas (estándar en
`docs/hojas-estandar.md`): `FECHA, NOMBRE, TELEFONO, EMAIL, ORIGEN, CAMPAÑA,
DETALLE, ENVIO WHATSAPP, MOTIVO DE CONSULTA, INTENTO #1–#4, …, ID, SLUG, UTM_*`.

## Los cuatro controles

| control | comando | qué garantiza |
| --- | --- | --- |
| smoke del build | `npm run smoke:build` | el build nuevo funciona en un navegador real antes de subirlo |
| smoke en producción | `npm run smoke` | lo desplegado sigue funcionando, con variantes |
| puerta de push | `npm run desplegar` + hook | a `main` no entra nada sin smoke verde |
| cobertura | `npm test` → `tests/smoke-cobertura.test.ts` | ninguna landing con formulario queda sin smoke |

## Cuando algo se rompe, por síntoma

| síntoma | dónde mirar |
| --- | --- |
| «Ups, no hemos podido enviar tus datos» / 502 | el adaptador de esa clínica y la cabecera de su hoja |
| llega el lead pero no el aviso | `notify.ts` y `CLINIC_NOTIFY_TO` |
| dos avisos del mismo paciente | `esReenvioReciente` en `lead.ts` (ventana 10 min) |
| no hay conversión en Meta | `PixelManager` y el destino: sin `lead_ok=1` no dispara |
| 404 en un anuncio | el destino del creativo; `BL | V13` apunta a `/impl.` |
| el lead no aparece en la hoja | el smoke lo dice primero: `npm run smoke -- <clinica>` |

## Reglas que no se negocian

Formularios de paciente sin texto libre médico ni `<textarea>`; email opcional
(en RRHH obligatorio); consentimiento implícito al enviar, nunca checkbox;
componentes compartidos pero páginas duplicadas por clínica; una campaña = una
sede; píxel nunca compartido entre clínicas; columna que falta degrade (escribe
el resto + log), nunca aborte; ningún lead se pierde sin copia.
