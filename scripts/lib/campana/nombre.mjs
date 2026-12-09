/**
 * S17 · el nombre de la campaña y el de cada conjunto se DERIVAN; el plan no los
 * escribe (`NOMBRE_EN_PLAN` / `NOMBRE_EN_CONJUNTO`).
 *
 * Plantillas del estándar (`campaigns/estandar.yaml`, bloque `nombre`):
 *
 *   campaña:  <CLÍNICA> | [<SEDE> | ]<MOTIVO> | <CBO|ABO> <PRESUPUESTO> | <CANAL> | <PERIODO>
 *   conjunto: <CLÍNICA> | [<SEDE> | ]<MOTIVO> | <NN>
 *
 * - CLÍNICA: `nombre_corto` del contrato, en mayúsculas (GOI, KP).
 * - SEDE: sólo cuando el contrato tiene más de una sede; si no, no aparece.
 * - MOTIVO: diccionario cerrado `nombre.motivos` del estándar, por landing de la
 *   campaña (`plan.landing`) o, si el plan no la declara, por landing de la sede
 *   en el contrato. Si la landing no está, es error: el motivo no se inventa.
 * - PRESUPUESTO: el importe del plan (campaña en CBO, conjunto en ABO).
 * - CANAL: campo `canal` del plan (`nombre.canal_por_defecto` si falta).
 * - PERIODO: `MESAAAA` del reloj — tres letras en español, mayúsculas, sin
 *   separador (`NOV2026`). Se calcula con una función pura sobre la fecha.
 *
 * Puro: sin red, sin env, sin fs y con la fecha inyectable, para poder testearlo.
 */

import { esObjeto, noVacio } from "./util.mjs";

/** Tres letras, español, mayúsculas (S17). */
const MESES = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];

/** Canal por defecto cuando el plan no lo declara (S17). */
export const CANAL_POR_DEFECTO = "LANDING";

/** S17 · `NOV2026`: tres letras del mes, sin guion, seguidas del año. */
export function periodo(fecha = new Date()) {
  return `${MESES[fecha.getMonth()]}${fecha.getFullYear()}`;
}

/** La landing de la sede se compara sin barra final, sin mayúsculas y con barra inicial. */
export function normalizarLanding(landing) {
  const limpio = String(landing).trim().toLowerCase().replace(/\/+$/, "");
  return limpio.startsWith("/") ? limpio : `/${limpio}`;
}

/** S17 · MOTIVO del diccionario cerrado del estándar, o undefined si no está. */
export function motivoDeLanding(estandar, landing) {
  const motivos = esObjeto(estandar?.nombre) ? estandar.nombre.motivos : undefined;
  if (!esObjeto(motivos) || !noVacio(landing)) return undefined;
  const buscada = normalizarLanding(landing);
  for (const [clave, motivo] of Object.entries(motivos)) {
    if (normalizarLanding(clave) === buscada && noVacio(motivo)) return String(motivo).trim();
  }
  return undefined;
}

/**
 * S17 · la landing de la campaña: la que declara el plan y, si no declara
 * ninguna, la de la sede en el contrato.
 *
 * Una sede puede servir varias landings (GOI tiene /imp, /alineadores,
 * /estetica y /peques en Ciudad Real), así que la landing es un dato de la
 * campaña, no de la sede. El nombre derivado (MOTIVO) y el link del creativo
 * salen de ESTA misma función: nunca un nombre que diga una landing y un
 * creativo que apunte a otra.
 */
export function landingDePlan(plan, contrato, sede = plan?.sede) {
  if (noVacio(plan?.landing)) return String(plan.landing).trim();
  const sedes = esObjeto(contrato?.sedes) ? contrato.sedes : {};
  const datosDeSede = esObjeto(sedes[sede]) ? sedes[sede] : {};
  return noVacio(datosDeSede.landing) ? String(datosDeSede.landing).trim() : undefined;
}

/** CANAL del plan, o el del estándar, siempre en mayúsculas y de una palabra. */
export function canalDelPlan(plan, estandar) {
  const delPlan = noVacio(plan?.canal) ? plan.canal : undefined;
  const delEstandar = esObjeto(estandar?.nombre) ? estandar.nombre.canal_por_defecto : undefined;
  const canal = noVacio(delPlan) ? String(delPlan) : noVacio(delEstandar) ? String(delEstandar) : CANAL_POR_DEFECTO;
  return canal.trim().toUpperCase();
}

/** El importe del presupuesto que manda en la estructura (S1), sin decimales de más. */
function importeDelPlan(plan) {
  const presupuesto =
    plan?.estructura === "CBO" ? plan?.presupuesto_campana : plan?.presupuesto_conjunto;
  const importe = esObjeto(presupuesto) ? presupuesto.importe : undefined;
  if (typeof importe !== "number" || !Number.isFinite(importe)) return "";
  return Number.isInteger(importe) ? String(importe) : String(importe).replace(".", ",");
}

const dosDigitos = (numero) => String(numero).padStart(2, "0");

/** S17 · `<nombre del conjunto> · <ángulo>`: el anuncio no se nombra a mano. */
export function nombreDeAnuncio(conjunto, angulo) {
  return `${conjunto} · ${angulo}`;
}

/**
 * S17 · resuelve los nombres derivados de un plan ya validado.
 *
 * @param {{ plan: any, estandar: any, contrato: any, fecha?: Date }} documentos
 * @returns {{
 *   campana: string, conjuntos: string[], motivo: string, periodo: string,
 *   canal: string, clinica: string, conSede: boolean, sede: string | null
 * }}
 * @throws {Error} si el contrato no trae `nombre_corto`, si la sede no tiene
 *   landing o si la landing no está en el diccionario de motivos. El validador
 *   reporta esos casos como errores; acá no se inventa ningún nombre.
 */
export function derivarNombres({ plan, estandar, contrato, fecha = new Date() } = {}) {
  if (!noVacio(contrato?.nombre_corto)) {
    throw new Error("el contrato no tiene nombre_corto: no hay CLÍNICA para el nombre (S17)");
  }
  const clinica = String(contrato.nombre_corto).trim().toUpperCase();

  const sedes = esObjeto(contrato.sedes) ? contrato.sedes : {};
  const conSede = Object.keys(sedes).length > 1;
  const datosDeSede = esObjeto(sedes[plan?.sede]) ? sedes[plan.sede] : undefined;
  const sede =
    conSede && noVacio(datosDeSede?.nombre)
      ? String(datosDeSede.nombre).replace(/\s+/g, " ").trim().toUpperCase()
      : null;

  const landing = landingDePlan(plan, contrato, plan?.sede);
  const motivo = motivoDeLanding(estandar, landing);
  if (motivo === undefined) {
    throw new Error(
      `la landing "${landing ?? "(sin landing)"}" de la campaña (sede "${plan?.sede}") no está en el diccionario nombre.motivos del estándar (S17)`,
    );
  }

  const canal = canalDelPlan(plan, estandar);
  const epoca = periodo(fecha);
  const equipo = [clinica, ...(sede === null ? [] : [sede]), motivo].join(" | ");

  return {
    campana: `${equipo} | ${plan.estructura} ${importeDelPlan(plan)} | ${canal} | ${epoca}`,
    conjuntos: plan.conjuntos.map((_conjunto, i) => `${equipo} | ${dosDigitos(i + 1)}`),
    motivo,
    periodo: epoca,
    canal,
    clinica,
    conSede,
    sede,
  };
}
