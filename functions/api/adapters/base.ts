import type { EdadTramo, HorarioSlot } from "../../../src/lib/lead";

export type DocumentoTipo = "DNI" | "NIE" | "Otro";

export interface LeadRow {
  nombre: string;
  telefono: string;
  email?: string;
  hijo?: string;
  horario?: HorarioSlot;
  /** Tramo de edad infantil (solo variante jornada con fields.edad). */
  edad?: EdadTramo;
  /** Familia implantes (sanchez-arranz lote): opcionales por slug. */
  slug?: string;
  consulta?: string;
  situacion?: string;
  /** Financiación (Moratalaz): respuestas cerradas, cada una en su columna. */
  forma_pago?: string;
  nomina?: string;
  cuota_mensual?: string;
  documento?: DocumentoTipo;
  consent: true;
  clinic: string;
  utms: Record<string, string>;
  fbc?: string;
  fbp?: string;
  lead_id?: string;
  step?: number;
  estado?: string;
  /** Reclutamiento dentalara (comercial): selects paso 2. */
  autonomo?: string;
  exp_venta?: string;
  cierre_3k?: string;
  exp_dental?: string;
  exp_cierres?: string;
  /** Reclutamiento dentalara (TCAE): selects paso 2. */
  titulacion?: string;
  experiencia?: string;
  manejo_radio?: string;
  manejo_orto?: string;
  manejo_cirugia?: string;
  manejo_esterilizacion?: string;
  manejo_gesden?: string;
  /**
   * Valor combinado de la columna única MANEJO del tab TCAE real
   * (p. ej. "RADIO:Sí · ORTO:No"). Passthrough del parse inverso para
   * que el merge del paso 2 no pierda lo ya escrito cuando el paso 2
   * no reenvía los 5 manejos por separado.
   */
  manejo?: string;
  apoyo_recepcion?: string;
  /** Reclutamiento dentalara (ambas ofertas): texto libre paso 2, máx 2000. */
  motivacion?: string;
  /** Lead de prueba: el aviso va SOLO a buzones internos, nunca al cliente. */
  test?: boolean;
}

export type Env = Record<string, string | undefined>;

export interface PersistResult {
  /** True cuando el adapter resolvió en mock en memoria (sin tocar el Sheet). */
  mocked?: boolean;
  /**
   * ID estable de la fila (edad temprana: uuid en col A de
   * LEADS_EDAD_TEMPRANA; el ?id= del redirect de peques). Patrón calcado
   * de Dentalara reclutamiento (lead_id opaco paso 1 → paso 2).
   */
  id?: string | null;
  /**
   * Datos del paciente ya escritos en la hoja. El paso 2 llega solo con el id:
   * sin esto el aviso de "cuestionario completado" no sabe a quien pertenece.
   */
  contacto?: { nombre?: string; telefono?: string; email?: string };
}

export interface LeadAdapter {
  persistLead(row: LeadRow, env: Env): Promise<void | PersistResult>;
}

export const baseAdapter: LeadAdapter = {
  async persistLead(_row: LeadRow, _env: Env): Promise<void> {
    throw new Error("baseAdapter.persistLead must be overridden per clinic");
  },
};
