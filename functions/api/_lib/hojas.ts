/**
 * La ÚNICA resolución del id de hoja de una clínica: la usan los adaptadores de
 * leads y los caminos que no pasan por un adaptador (el clic de WhatsApp).
 *
 * Antes cada camino la resolvía a su manera: el clic de WhatsApp leía
 * `SHEET_ID_<CLINICA>` a mano SIN valor por defecto, y los adaptadores tenían
 * cada uno su copia (`sheetIdFor` en tres de ellos —uno muerto—, el registro y el
 * molde). La copia del clic de WhatsApp no tenía valor por defecto, así que en
 * producción —donde esa variable no está— el endpoint respondía `recorded:false`
 * a TODOS los clics (`whatsapp_click_sheet_skipped_missing_sheet_id:kp-dental`) y
 * no guardó una sola fila. Las otras copias construían el nombre de la variable
 * sin cambiar los guiones (`SHEET_ID_DOCTOR-TOURON`), así que para una clínica
 * con guion nunca coincidían. Aquí hay una sola regla: la variable de entorno
 * manda y, si falta, se usa el id por defecto que ya usa el adaptador de esa
 * clínica.
 *
 * Los ids NO se inventan ni se vuelven a escribir a mano: se importan de la
 * constante exportada por cada adaptador, que sigue siendo su dueño. Por eso la
 * deriva es imposible y `tests/hojas-resolucion.test.ts` la sigue vigilando.
 */
import type { Env } from "../adapters/base";
// Un import por clínica, con su origen: si un adaptador renombra su constante,
// esto deja de compilar en vez de quedarse con un id viejo.
import { GOI_SHEET_ID_DEFAULT } from "../adapters/goi";
import { FADES_SHEET_ID_DEFAULT } from "../adapters/fades";
import { DOCTOR_TOURON_SHEET_ID_DEFAULT } from "../adapters/doctor-touron";
import { BARBARA_LIZAUR_SHEET_ID_DEFAULT } from "../adapters/barbara-lizaur";
import { TRINIDAD_FONOLLA_SHEET_ID_DEFAULT } from "../adapters/trinidad-fonolla";
import { KP_DENTAL_SHEET_ID_DEFAULT } from "../adapters/kp-dental";
import { LAHERA_DENTAL_SHEET_ID } from "../adapters/lahera-dental";

/**
 * Id por defecto de la hoja de cada clínica, tomado del adaptador que ya lo
 * usaba para sus leads (misma hoja para el clic de WhatsApp, como antes).
 *
 * `template` no está: su adaptador no tiene hoja (sólo `SHEET_ID_TEMPLATE` del
 * entorno), así que sin variable no hay destino y no se inventa uno. Tampoco
 * están las clínicas que no existen en `ALLOWED_CLINICS`.
 *
 * Se construye en la PRIMERA llamada y no al cargar el módulo: los adaptadores
 * importan `hojaDeClinica` y este módulo importa la constante de cada adaptador,
 * así que al cargar hay un ciclo. Leer las constantes en el cuerpo del módulo
 * las tocaría antes de inicializarse (`ReferenceError`); leerlas en la primera
 * llamada ya tiene todos los módulos cargados.
 */
let porDefecto: Readonly<Record<string, string>> | undefined;

export function hojasPorDefecto(): Readonly<Record<string, string>> {
  return (porDefecto ??= {
    // functions/api/adapters/goi.ts
    goi: GOI_SHEET_ID_DEFAULT,
    // functions/api/adapters/fades.ts
    fades: FADES_SHEET_ID_DEFAULT,
    // functions/api/adapters/doctor-touron.ts
    "doctor-touron": DOCTOR_TOURON_SHEET_ID_DEFAULT,
    // functions/api/adapters/barbara-lizaur.ts
    "barbara-lizaur": BARBARA_LIZAUR_SHEET_ID_DEFAULT,
    // functions/api/adapters/trinidad-fonolla.ts
    "trinidad-fonolla": TRINIDAD_FONOLLA_SHEET_ID_DEFAULT,
    // functions/api/adapters/kp-dental.ts
    "kp-dental": KP_DENTAL_SHEET_ID_DEFAULT,
    // functions/api/adapters/lahera-dental.ts
    "lahera-dental": LAHERA_DENTAL_SHEET_ID,
  });
}

/**
 * Nombre de la variable con la hoja de la clínica: `SHEET_ID_KP_DENTAL` para
 * `kp-dental` (guiones a guiones bajos), el mismo que ya usaba el clic de
 * WhatsApp y los adaptadores que lo leen.
 */
export function nombreVarHoja(clinic: string): string {
  return `SHEET_ID_${clinic.trim().toUpperCase().replace(/-/g, "_")}`;
}

/**
 * Hoja de la clínica: `SHEET_ID_<CLINICA>` si está (recortada y no vacía) y,
 * si no, el id por defecto de su adaptador. `undefined` sólo si la clínica no
 * tiene adaptador con hoja y tampoco hay variable: no hay destino que inventar.
 */
export function hojaDeClinica(clinic: string, env: Env): string | undefined {
  const fromEnv = env[nombreVarHoja(clinic)]?.trim();
  if (fromEnv) return fromEnv;
  return hojasPorDefecto()[clinic.trim().toLowerCase()];
}
