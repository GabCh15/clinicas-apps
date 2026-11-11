/**
 * Mapeo etiqueta (fila 1 bonita) → clave interna, por hoja GOI.
 *
 * Fuente de las etiquetas: fila 1 VIVA de las 3 hojas del spreadsheet GOI
 * (unificada el 2026-10-02: mismo concepto = misma etiqueta en las 3;
 * sin claves técnicas en cabecera). `liveKeys` refleja el orden real de
 * columnas de cada hoja. `technicalKeys` queda vacío: toda columna viva
 * tiene etiqueta bonita. `labelToKey` cubre TODA etiqueta viva —incluida
 * UTM_CAMPAIGN, que solo existe en LEADS NIÑOS— para que el vocabulario
 * sea completo.
 */

export const GOI_TAB_IMPLANTES = "LEADS_IMPLANTES";
export const GOI_TAB_NINOS = "LEADS NIÑOS";
export const GOI_TAB_VUELTA_COLE = "LEADS_VUELTA AL COLE";

export interface GoiSheetColumns {
  /** Nombre del tab vivo. */
  tab: string;
  /** Tab backup del que se leyeron las etiquetas originales. */
  backupTab: string;
  /** Etiqueta bonita → clave interna. Sin duplicados en ambos lados. */
  labelToKey: Record<string, string>;
  /** Orden de columnas vivas (claves, izquierda → derecha). */
  liveKeys: string[];
  /** Claves vivas sin etiqueta original (cabecera = la clave). */
  technicalKeys: string[];
}

/** Etiquetas unificadas (fila 1 viva, 2026-10-02), en orden de columnas. */
const UNIFIED_LABELS: Array<[string, string]> = [
  ["FECHA", "FECHA_ENTRADA"],
  ["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA", "MOTIVO_CONSULTA"],
  ["NOMBRE Y EDAD DEL NIÑO", "NINO_NOMBRE_EDAD"],
  ["NOMBRE", "NOMBRE"],
  ["MÓVIL", "MOVIL"],
  ["EMAIL", "EMAIL"],
  ["INTENTO DE CONTACTO #1", "INTENTO_1"],
  ["INTENTO DE CONTACTO #2", "INTENTO_2"],
  ["INTENTO DE CONTACTO #3", "INTENTO_3"],
  ["ENLACE WHATSAPP", "ENLACE_WHATSAPP"],
  ["ENVIO WHATSAPP", "ENVIO_WHATSAPP"],
  ["FECHA CITA", "CITA_FECHA"],
  ["¿AGENDADO?", "AGENDADO"],
  ["RECORDATORIO DE ASISTENCIA 24H", "RECORDATORIO_24H"],
  ["RECORDATORIO DE ASISTENCIA 3H", "RECORDATORIO_3H"],
  ["¿ACUDIÓ?", "ACUDIO"],
  ["¿COMPRÓ?", "COMPRO"],
  ["¿COMPRÓ MÁS?", "COMPRO_MAS"],
  ["OBSERVACIONES", "OBSERVACIONES"],
  ["PRESUPUESTO (€)", "PRESUPUESTO_EUR"],
  ["ACEPTADO (€)", "ACEPTADO_EUR"],
  ["FACTURACIÓN (€)", "FACTURACION_EUR"],
  ["ESTADO", "ESTADO"],
  ["OBSERVACIONES POST PRESUPUESTO", "OBS_POST_PRESUPUESTO"],
  ["ACTUALIZACIÓN SEMANAL", "ACTUALIZACION_SEMANAL"],
  ["MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE", "MOTIVO_ACTUALIZACION"],
  ["ID", "ID"],
  ["UTM_SOURCE", "UTM_SOURCE"],
  ["UTM_MEDIUM", "UTM_MEDIUM"],
];

function unifiedLabelToKey(extra: Array<[string, string]> = []): Record<string, string> {
  return Object.fromEntries([...UNIFIED_LABELS, ...extra]);
}

export const GOI_SHEETS_COLUMNS: Record<string, GoiSheetColumns> = {
  [GOI_TAB_IMPLANTES]: {
    tab: GOI_TAB_IMPLANTES,
    backupTab: "LEADS_IMPLANTES_BACKUP_20261002",
    labelToKey: unifiedLabelToKey(),
    liveKeys: [
      "FECHA_ENTRADA",
      "MOTIVO_CONSULTA",
      "NINO_NOMBRE_EDAD",
      "NOMBRE",
      "MOVIL",
      "EMAIL",
      "INTENTO_1",
      "INTENTO_2",
      "INTENTO_3",
      "ENLACE_WHATSAPP",
      "ENVIO_WHATSAPP",
      "CITA_FECHA",
      "AGENDADO",
      "RECORDATORIO_24H",
      "RECORDATORIO_3H",
      "ACUDIO",
      "COMPRO",
      "COMPRO_MAS",
      "OBSERVACIONES",
      "PRESUPUESTO_EUR",
      "ACEPTADO_EUR",
      "FACTURACION_EUR",
      "ESTADO",
      "OBS_POST_PRESUPUESTO",
      "ACTUALIZACION_SEMANAL",
      "MOTIVO_ACTUALIZACION",
      "ID",
      "UTM_SOURCE",
      "UTM_MEDIUM",
    ],
    technicalKeys: [],
  },
  [GOI_TAB_NINOS]: {
    tab: GOI_TAB_NINOS,
    backupTab: "LEADS NIÑOS_BACKUP_20261002",
    labelToKey: unifiedLabelToKey([["UTM_CAMPAIGN", "UTM_CAMPAIGN"]]),
    liveKeys: [
      "FECHA_ENTRADA",
      "MOTIVO_CONSULTA",
      "NINO_NOMBRE_EDAD",
      "NOMBRE",
      "MOVIL",
      "EMAIL",
      "INTENTO_1",
      "INTENTO_2",
      "INTENTO_3",
      "ENLACE_WHATSAPP",
      "ENVIO_WHATSAPP",
      "CITA_FECHA",
      "AGENDADO",
      "RECORDATORIO_24H",
      "RECORDATORIO_3H",
      "ACUDIO",
      "COMPRO",
      "COMPRO_MAS",
      "OBSERVACIONES",
      "PRESUPUESTO_EUR",
      "ACEPTADO_EUR",
      "FACTURACION_EUR",
      "ESTADO",
      "OBS_POST_PRESUPUESTO",
      "ACTUALIZACION_SEMANAL",
      "MOTIVO_ACTUALIZACION",
      "ID",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
    ],
    technicalKeys: [],
  },
  [GOI_TAB_VUELTA_COLE]: {
    tab: GOI_TAB_VUELTA_COLE,
    backupTab: "LEADS_VUELTA AL COLE_BACKUP_20261002",
    labelToKey: unifiedLabelToKey(),
    liveKeys: [
      "FECHA_ENTRADA",
      "MOTIVO_CONSULTA",
      "NINO_NOMBRE_EDAD",
      "NOMBRE",
      "MOVIL",
      "EMAIL",
      "INTENTO_1",
      "INTENTO_2",
      "INTENTO_3",
      "ENLACE_WHATSAPP",
      "ENVIO_WHATSAPP",
      "CITA_FECHA",
      "AGENDADO",
      "RECORDATORIO_24H",
      "RECORDATORIO_3H",
      "ACUDIO",
      "COMPRO",
      "COMPRO_MAS",
      "OBSERVACIONES",
      "PRESUPUESTO_EUR",
      "ACEPTADO_EUR",
      "FACTURACION_EUR",
      "ESTADO",
      "OBS_POST_PRESUPUESTO",
      "ACTUALIZACION_SEMANAL",
      "MOTIVO_ACTUALIZACION",
      "ID",
      "UTM_SOURCE",
      "UTM_MEDIUM",
    ],
    technicalKeys: [],
  },
};

/** Config de una hoja GOI por nombre de tab (undefined si no es hoja GOI). */
export function goiSheetColumns(tab: string): GoiSheetColumns | undefined {
  return GOI_SHEETS_COLUMNS[tab];
}

/** Clave interna para una etiqueta bonita (undefined si no existe). */
export function goiKeyForLabel(tab: string, label: string): string | undefined {
  return goiSheetColumns(tab)?.labelToKey[label];
}

/**
 * Etiqueta bonita para una clave interna. Sin claves técnicas: toda clave
 * viva tiene etiqueta; una clave desconocida devuelve la propia clave.
 */
export function goiLabelForKey(tab: string, key: string): string {
  const cols = goiSheetColumns(tab);
  if (!cols) return key;
  for (const [label, k] of Object.entries(cols.labelToKey)) {
    if (k === key) return label;
  }
  return key;
}
