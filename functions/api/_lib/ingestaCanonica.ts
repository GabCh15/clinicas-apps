/**
 * Ingesta consolidada `LEADS`: una fila por lead, con los datos técnicos.
 *
 * Regla de la casa (decisión del dueño): TODA landing tiene su pestaña de
 * campaña con lo que la clínica necesita para trabajar, y además toda landing
 * escribe en `LEADS` una fila con lo que la clínica NO necesita pero sí se
 * quiere medir: fecha ISO cruda, identificador, categoría, slug y los cinco UTMs.
 *
 * La cabecera canónica la declara `sheetContract` (`requiredIngestaHeader()`), no
 * este módulo: una sola definición para las ocho clínicas.
 *
 * Ninguna escritura aquí puede ser bloqueante. La pestaña de campaña ya está
 * escrita cuando esto corre, así que un fallo se registra y el lead no se pierde
 * ni el paciente ve un error.
 */
import { ensureHeaderAndAppend } from "../adapters/sheets";
import type { FetchLike } from "../adapters/sheets";
import type { LeadRow } from "../adapters/base";
import { requiredIngestaHeader } from "./sheetContract";

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a de 64 bits → 16 caracteres hex. Determinista y sin dependencias. */
export function fnv1a64Hex(entrada: string): string {
  let hash = FNV_OFFSET_64;
  for (let i = 0; i < entrada.length; i += 1) {
    hash ^= BigInt(entrada.charCodeAt(i));
    hash = (hash * FNV_PRIME_64) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Identificador estable del lead: mismo nombre, mismo móvil y mismo instante dan
 * el mismo ID. Sirve para reconocer un reenvío y para no duplicar a mano.
 */
export function ingestaId(prefijo: string, row: LeadRow, fechaISO: string): string {
  const base = [row.nombre, row.telefono, fechaISO].join("|").trim().toLowerCase();
  return `${prefijo}-${fnv1a64Hex(base)}`;
}

/** Valores en el orden de `requiredIngestaHeader()`. */
export function ingestaRowValues(prefijo: string, row: LeadRow, fechaISO: string): string[] {
  const utm = (clave: string): string => {
    const valor = row.utms?.[clave];
    return typeof valor === "string" ? valor.trim() : "";
  };
  return [
    fechaISO,
    row.nombre,
    row.telefono,
    row.email ?? "",
    ingestaId(prefijo, row, fechaISO),
    // `LeadRow` no lleva categoría propia: se usa lo que la landing declare.
    row.consulta ?? "",
    row.slug ?? "",
    utm("utm_source"),
    utm("utm_medium"),
    utm("utm_campaign"),
    utm("utm_content"),
    utm("utm_term"),
  ];
}

/** Escribe la fila consolidada. Lanza si falla: el llamador decide si es crítico. */
export async function appendIngesta(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  row: LeadRow;
  fechaISO: string;
  prefijo: string;
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, tab, row, fechaISO, prefijo } = args;
  await ensureHeaderAndAppend({
    fetchFn,
    accessToken,
    sheetId,
    tab,
    header: requiredIngestaHeader(),
    row: ingestaRowValues(prefijo, row, fechaISO),
  });
}
