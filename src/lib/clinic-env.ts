/**
 * Clinic slug for the current server process.
 *
 * PRECEDENCE (runtime wins): `process.env.CLINIC` -> `import.meta.env.CLINIC`.
 *
 * This is deliberately the INVERSE of the inline expression it replaces
 * (`import.meta.env.CLINIC ?? process.env.CLINIC ?? "goi"`). That order let the
 * value baked at BUILD time win over the runtime one. Once a single shared
 * artifact serves every clinic, a baked value would make eight hosts render
 * another clinic's HTML, Meta pixel and WhatsApp number, while the API
 * endpoints — already `process.env`-first — wrote the lead to the right sheet.
 * Keeping the baked value only as a fallback leaves the per-clinic build
 * working and makes each service's `EnvironmentFile` the single source of
 * truth at runtime.
 *
 * There is NO silent default to "goi": a service that starts without a CLINIC
 * must fail loudly (spec S4) instead of serving Goi's page under another
 * clinic's domain. `assertClinicSlug` is exported as the startup guard that a
 * service (or a deploy check) can call to fail before taking traffic.
 */
import { ALLOWED_CLINICS, isAllowedClinic, type AllowedClinic } from "../config/clinic";

/**
 * Layers from lowest to highest priority: the last one wins.
 * Same convention as `SERVER_ENV_PRECEDENCE` in `src/pages/api/lead.ts`, but
 * without `locals.runtime.env` — pages render inside the Node/Cloudflare
 * server, not inside a request handler that receives `locals`.
 */
export const CLINIC_ENV_PRECEDENCE = ["import.meta.env", "process.env"] as const;

/** An empty or whitespace-only value counts as absent: `""` is not a clinic. */
function clinicValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** `process.env` of the running service, or `{}` where it does not exist. */
function runtimeEnvSource(): Record<string, string | undefined> {
  try {
    if (typeof process !== "undefined" && process.env) return process.env;
  } catch {
    // `workerd` may expose a partial `process`; treat it as absent.
  }
  return {};
}

/** `import.meta.env` of the build, or `{}` in plain Node (unit tests). */
function buildEnvSource(): Record<string, unknown> {
  try {
    return (import.meta.env ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Startup guard: validates a clinic slug against the allowlist.
 *
 * Throws naming the received value so a typo in an `EnvironmentFile` is a
 * visible startup error and not a 500 on every request (spec S4). Returns the
 * narrowed slug when it is valid.
 */
export function assertClinicSlug(value: string): AllowedClinic {
  if (!isAllowedClinic(value)) {
    throw new Error(
      `CLINIC inválido: "${value}" no es una clínica conocida. Valores válidos: ${ALLOWED_CLINICS.join(", ")}.`,
    );
  }
  return value;
}

/**
 * Resolves and validates the clinic of this process.
 *
 * `runtimeEnv` defaults to `process.env`; `buildEnv` defaults to
 * `import.meta.env`. Both parameters exist so the precedence can be asserted
 * in tests without touching the real environment.
 *
 * - missing in both layers -> throws (spec S4), never falls back to "goi".
 * - invalid slug           -> throws naming the value.
 */
export function clinicFromEnv(
  runtimeEnv?: Record<string, string | undefined>,
  buildEnv?: Record<string, unknown>,
): AllowedClinic {
  const runtime = clinicValue((runtimeEnv ?? runtimeEnvSource())?.CLINIC);
  const built = clinicValue((buildEnv === undefined ? buildEnvSource() : buildEnv)?.CLINIC);
  const clinic = runtime ?? built;
  if (!clinic) {
    throw new Error(
      "CLINIC no está definido: ni process.env.CLINIC (entorno del servicio) ni " +
        "import.meta.env.CLINIC (build) traen un slug. Cada servicio necesita su propio " +
        "CLINIC en su EnvironmentFile; el artefacto compartido se compila sin CLINIC y se " +
        "sirve con él. Ver .env.example.",
    );
  }
  return assertClinicSlug(clinic);
}
