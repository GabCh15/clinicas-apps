/**
 * Guards puros del píxel (testeables sin DOM).
 * El inline de PixelManager.astro replica esta lógica; aquí vive la
 * especificación para que los tests de contrato la fijen.
 */

const LEAD_PATHS = new Set([
  "/gracias",
  "/gracias-reclutamiento",
  "/tkp-implantes",
  "/tkp-jornada-infantil",
]);

export function normalizePathname(pathname: string): string {
  const q = pathname.indexOf("?");
  const clean = q >= 0 ? pathname.slice(0, q) : pathname;
  return clean.endsWith("/") && clean.length > 1 ? clean.slice(0, -1) : clean;
}

export function isLeadPath(pathname: string): boolean {
  return LEAD_PATHS.has(normalizePathname(pathname));
}

export function shouldFireLead(args: {
  pathname: string;
  leadOk: boolean;
  fired: boolean;
}): boolean {
  if (!isLeadPath(args.pathname)) return false;
  if (!args.leadOk) return false;
  if (args.fired) return false;
  return true;
}
