import type { HorarioSlot } from "./lead";

export const KP_INCOMPLETE_STEP_DELAY_MS = 5_000;
export const KP_INCOMPLETE_STEP_REDIRECT = "/gracias-2?lead_ok=1";

/**
 * El contacto ya está guardado al llegar al paso 2. Tras la espera, sólo se
 * abandona el formulario si todavía falta el horario o una situación útil.
 */
export function shouldRedirectIncompleteKpStep(
  horario: string | null | undefined,
  situacion: string | null | undefined,
): boolean {
  const validSlots: readonly string[] = ["manana", "mediodia", "tarde"] satisfies readonly HorarioSlot[];
  return !validSlots.includes(horario ?? "") || (situacion ?? "").trim().length < 2;
}
