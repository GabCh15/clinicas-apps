// Helpers puros para el UX optimista de FormLeadDentalara.
// Paso 2 corre una carrera entre la respuesta y un timeout nombrado:
// si gana el timeout, navega igual y deja el fetch con keepalive por detrás.

export const REDIRECT_TIMEOUT_MS = 1200;

export const STEP1_PENDING_ERROR =
  "No pudimos guardar tus datos. Inténtalo de nuevo.";

export type RaceResult<T> =
  | { winner: "response"; value: T }
  | { winner: "timeout" };

export function raceWithTimeout<T>(
  response: Promise<T>,
  ms: number = REDIRECT_TIMEOUT_MS,
): Promise<RaceResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RaceResult<T>>((resolve) => {
    timer = setTimeout(() => resolve({ winner: "timeout" }), ms);
  });
  return Promise.race([
    response.then(
      (value): RaceResult<T> => {
        if (timer !== undefined) clearTimeout(timer);
        return { winner: "response", value };
      },
      (err) => {
        if (timer !== undefined) clearTimeout(timer);
        throw err;
      },
    ),
    timeout,
  ]);
}
