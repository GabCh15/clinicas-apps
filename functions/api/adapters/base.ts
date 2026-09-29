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
}

export type Env = Record<string, string | undefined>;

export interface PersistResult {
  /** True cuando el adapter resolvió en mock en memoria (sin tocar el Sheet). */
  mocked?: boolean;
  /**
   * Rango del append ("TAB!A<n>:L<n>") para identidad de fila, cuando el
   * adapter lo devuelve (edad temprana: el ?r= del redirect de peques).
   */
  range?: string | null;
}

export interface LeadAdapter {
  persistLead(row: LeadRow, env: Env): Promise<void | PersistResult>;
}

export const baseAdapter: LeadAdapter = {
  async persistLead(_row: LeadRow, _env: Env): Promise<void> {
    throw new Error("baseAdapter.persistLead must be overridden per clinic");
  },
};
