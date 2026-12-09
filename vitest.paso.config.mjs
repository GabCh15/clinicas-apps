import { defineConfig } from "vitest/config";

/**
 * Pruebas DE PASO: las que se escriben para entender un fallo una vez y no se
 * quedan en la suite.
 *
 * La separación es la regla: `tests/` es la suite del repo —todo lo que hay ahí
 * está en git y corre en CI— y esto es lo que estás mirando ahora mismo. Si una
 * prueba de paso se vuelve permanente, se mueve a `tests/` y se añade a git en
 * el mismo commit.
 *
 * Vive bajo `.tmp/`, que git ignora, así que no hace falta borrarla.
 */
export default defineConfig({
  test: {
    include: [".tmp/pruebas/**/*.test.ts"],
  },
});
