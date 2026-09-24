import type { Env, LeadAdapter, LeadRow } from "./adapters/base";
import { validateLead, type LeadInput } from "./_lib/validate";

export interface LeadResponse {
  status: number;
  json: Record<string, unknown>;
}

const hits = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_HITS = 20;

export function isRateLimited(key: string, now = Date.now()): boolean {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > MAX_HITS;
}

export function clearRateLimit(): void {
  hits.clear();
}

function redirectFor(clinic: string): string {
  return clinic === "sanchez-arranz" ? "/tkp-implantes" : "/gracias";
}

export async function handleLeadRequest(
  body: LeadInput,
  env: Env,
  adapter: LeadAdapter,
  opts: { ip?: string } = {},
): Promise<LeadResponse> {
  if (opts.ip && isRateLimited(opts.ip)) return { status: 429, json: { ok: false, error: "rate_limited" } };
  const v = validateLead(body);
  if (!v.ok) return { status: 400, json: { ok: false, error: v.error } };
  if (v.spam) return { status: 200, json: { ok: true, redirect: redirectFor(body.clinic) } };
  const row: LeadRow = v.row;
  try {
    await adapter.persistLead(row, env);
  } catch {
    return { status: 500, json: { ok: false, error: "persist_failed" } };
  }
  return { status: 200, json: { ok: true, redirect: redirectFor(body.clinic) } };
}
