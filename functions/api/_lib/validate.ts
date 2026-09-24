import { isAllowedClinic } from "../../../src/config/clinic";
import type { DocumentoTipo, LeadRow } from "../adapters/base";

export const DOCUMENTOS = ["DNI", "NIE", "Otro"] as const;

export interface LeadInput {
  clinic: string;
  nombre: string;
  telefono: string;
  email?: string;
  hijo?: string;
  horario?: string;
  slug?: string;
  consulta?: string;
  situacion?: string;
  documento?: string;
  consent: unknown;
  hp?: string;
  utms?: Record<string, unknown>;
  fbc?: string;
  fbp?: string;
  lead_id?: string;
  step?: number;
  estado?: string;
}

export type ValidateResult =
  | { ok: true; spam: boolean; row: LeadRow }
  | { ok: false; error: string };

const UTM_ALLOW = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

export function sanitizeUtms(raw: Record<string, unknown> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of UTM_ALLOW) {
    const v = raw[k];
    if (typeof v === "string" && v.length > 0 && v.length <= 300) out[k] = v;
  }
  return out;
}

export function normalizePhoneEs(input: string): string | null {
  const digits = input.replace(/[^\d+]/g, "");
  let d = digits;
  if (d.startsWith("+")) {
    if (!d.startsWith("+34")) return null;
    d = d.slice(3);
  } else if (d.startsWith("0034")) {
    d = d.slice(4);
  } else if (d.startsWith("34") && d.length === 11) {
    d = d.slice(2);
  }
  if (!/^[6789]\d{8}$/.test(d)) return null;
  return `+34${d}`;
}

function isEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

export function validateLead(input: LeadInput): ValidateResult {
  if (!isAllowedClinic(input.clinic)) return { ok: false, error: "invalid_clinic" };
  const spam = typeof input.hp === "string" && input.hp.trim().length > 0;
  const nombre = (input.nombre ?? "").trim();
  if (nombre.length < 2 || nombre.length > 120) return { ok: false, error: "invalid_nombre" };
  const tel = normalizePhoneEs(String(input.telefono ?? ""));
  if (!tel) return { ok: false, error: "invalid_telefono" };
  if (input.consent !== true) return { ok: false, error: "invalid_consent" };
  const email = (input.email ?? "").trim();
  if (!isEmail(email)) {
    return { ok: false, error: "invalid_email" };
  }
  const HORARIOS = ["manana", "mediodia", "tarde"] as const;
  const isSanchez = input.clinic === "sanchez-arranz";
  if (typeof input.horario === "string" && input.horario.length > 0) {
    if (!(HORARIOS as readonly string[]).includes(input.horario)) {
      return { ok: false, error: "invalid_horario" };
    }
  } else if (!isSanchez) {
    return { ok: false, error: "invalid_horario" };
  }
  const hijo = typeof input.hijo === "string" ? input.hijo.trim() : "";
  if (hijo.length > 120) return { ok: false, error: "invalid_hijo" };
  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug.length > 120) return { ok: false, error: "invalid_slug" };
  const consulta = typeof input.consulta === "string" ? input.consulta.trim() : "";
  if (consulta.length > 120) return { ok: false, error: "invalid_consulta" };
  const situacion = typeof input.situacion === "string" ? input.situacion.trim() : "";
  if (situacion.length > 300) return { ok: false, error: "invalid_situacion" };
  const documento = typeof input.documento === "string" ? input.documento.trim() : "";
  if (documento && !(DOCUMENTOS as readonly string[]).includes(documento)) {
    return { ok: false, error: "invalid_documento" };
  }
  const row: LeadRow = {
    nombre,
    telefono: tel,
    consent: true,
    clinic: input.clinic,
    utms: sanitizeUtms((input.utms ?? {}) as Record<string, unknown>),
  };
  row.email = email;
  if (hijo) row.hijo = hijo;
  if (slug) row.slug = slug;
  if (consulta) row.consulta = consulta;
  if (situacion) row.situacion = situacion;
  if (documento) row.documento = documento as DocumentoTipo;
  if (typeof input.horario === "string" && (HORARIOS as readonly string[]).includes(input.horario)) {
    row.horario = input.horario as (typeof HORARIOS)[number];
  }
  if (typeof input.fbc === "string" && input.fbc) row.fbc = input.fbc;
  if (typeof input.fbp === "string" && input.fbp) row.fbp = input.fbp;
  if (typeof input.lead_id === "string" && input.lead_id) row.lead_id = input.lead_id;
  if (typeof input.step === "number" && Number.isFinite(input.step)) row.step = input.step;
  if (typeof input.estado === "string" && input.estado) row.estado = input.estado;
  return { ok: true, spam, row };
}
