import type { HorarioSlot } from "../../../src/lib/lead";

export type DocumentoTipo = "DNI" | "NIE" | "Otro";

export interface LeadRow {
  nombre: string;
  telefono: string;
  email?: string;
  hijo?: string;
  horario?: HorarioSlot;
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
}

export type Env = Record<string, string | undefined>;

export interface LeadAdapter {
  persistLead(row: LeadRow, env: Env): Promise<void>;
}

export const baseAdapter: LeadAdapter = {
  async persistLead(_row: LeadRow, _env: Env): Promise<void> {
    throw new Error("baseAdapter.persistLead must be overridden per clinic");
  },
};
