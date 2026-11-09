/** Helpers compartidos del ejecutor de campañas. Sin red, sin env, sin fs. */

export const esObjeto = (valor) =>
  valor !== null && typeof valor === "object" && !Array.isArray(valor);

/** Un valor presente: string no vacío o número finito. */
export const noVacio = (valor) =>
  (typeof valor === "string" && valor.trim() !== "") ||
  (typeof valor === "number" && Number.isFinite(valor));

/** Los ids de Meta (píxel, página, cuenta) se mandan como string. */
export const aTexto = (valor) => String(valor);

/** Meta factura en unidades menores: 25 € -> 2500. */
export const aUnidadesMenores = (importe) => Math.round(importe * 100);
