/**
 * ¿Este lead de financiación merece que Meta reciba la conversión?
 *
 * Moratalaz pidió entrenar al píxel solo con quien puede costearse el
 * tratamiento: si llega alguien que no puede pagar, el lead se guarda igual y se
 * le llama, pero no se le manda `user_lead` a Meta. Así la optimización aprende
 * del perfil que sí cierra, no del que no.
 *
 * Los conjuntos son cerrados y vienen del formulario (`forma_pago` y
 * `cuota_mensual`); un valor desconocido se trata como NO calificado: ante la
 * duda, no se ensucia el aprendizaje del píxel.
 */
export const CALIFICA_PAGO = { PAGO_UNICO: "pago-unico", MENSUALIDADES: "mensualidades", AHORA_NO: "ahora-no" } as const;
export const CALIFICA_CUOTA = { MENOS_150: "menos-150", DE_150_A_400: "150-400", MAS_400: "mas-400" } as const;

/** Cuota mínima mensual que cuenta como lead de calidad (en euros). */
export const CUOTA_MINIMA_META = 150;

export interface DatosFinanciacion {
  forma_pago?: string | null;
  cuota_mensual?: string | null;
}

/**
 * Paga al contado → sí. Paga a plazos con cuota de 150 € o más → sí.
 * Paga a plazos por debajo de 150 €, o dice que ahora no puede → no.
 */
export function calificaParaMeta(datos: DatosFinanciacion): boolean {
  const forma = (datos.forma_pago ?? "").trim();
  const cuota = (datos.cuota_mensual ?? "").trim();
  if (forma === CALIFICA_PAGO.PAGO_UNICO) return true;
  if (forma === CALIFICA_PAGO.MENSUALIDADES) {
    return cuota === CALIFICA_CUOTA.DE_150_A_400 || cuota === CALIFICA_CUOTA.MAS_400;
  }
  return false;
}
