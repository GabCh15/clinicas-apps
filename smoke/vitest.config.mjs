import { defineConfig } from "vitest/config";

/**
 * Las pruebas del smoke viven aparte (no las recoge `npm test`, que sólo mira
 * `tests/**` y `src/**`). Se ejecutan con `npm run test:smoke`.
 *
 * Lo que se prueba aquí es la parte determinista: resolución de bases,
 * comparación de la URL esperada, veredicto por landing, resumen y código de
 * salida. El recorrido del navegador lo prueba el propio smoke contra una
 * landing real; un doble de ego-lite no probaría nada.
 */
export default defineConfig({
  test: {
    include: ["smoke/**/*.test.mjs"],
  },
});
