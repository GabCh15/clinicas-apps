/**
 * El arnés del smoke espacia las landings.
 *
 * Motivo real: cada alta del smoke cuesta varias llamadas a Google Sheets y el
 * recorrido abría todas las landings seguidas, así que la ráfaga chocaba con el
 * límite por minuto (`502 sheets_read_failed:429:RESOURCE_EXHAUSTED`) y dejaba
 * el smoke en rojo intermitente por una causa que no era del producto. No es un
 * reintento: es ritmo entre landing y landing.
 *
 * Se prueba con una pestaña de mentira: lo único que se mide es CUÁNDO se navega.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";

/** Pestaña mínima: apunta los instantes de `goto` y responde lo justo. */
function pestanaFalsa() {
  const navegaciones: number[] = [];
  const page = {
    cdp: async () => ({}),
    goto: async () => {
      navegaciones.push(Date.now());
      return null;
    },
    url: async () => "http://localhost:4321/",
    waitForFunction: async () => true,
    waitForSelector: async () => null,
    evaluate: async () => 200,
    waitForTimeout: (ms: number) => new Promise((resolver) => setTimeout(resolver, ms)),
    waitForLoadState: async () => null,
    click: async () => null,
    fill: async () => null,
    mouse: { click: async () => null },
  };
  const task = {
    pages: async () => [page],
    newPage: async () => page,
    finish: async () => null,
  };
  const taskSpace = async () => task;
  return { taskSpace, listTaskSpaces: async () => [], navegaciones };
}

describe("el espaciado entre landings del arnés", () => {
  it("deja pasar la espera configurada entre una landing y la siguiente", async () => {
    const { taskSpace, listTaskSpaces, navegaciones } = pestanaFalsa();
    const arnes = crearArnes({ taskSpace, listTaskSpaces, esperaEntreLandingsMs: 120 });
    await arnes.abrirLanding("http://localhost:4321/a");
    await arnes.abrirLanding("http://localhost:4321/b");
    expect(navegaciones).toHaveLength(2);
    expect(navegaciones[1] - navegaciones[0]).toBeGreaterThanOrEqual(110);
    await arnes.cerrar();
  });

  it("con espera 0 no espera nada (la primera landing nunca espera)", async () => {
    const { taskSpace, listTaskSpaces, navegaciones } = pestanaFalsa();
    const arnes = crearArnes({ taskSpace, listTaskSpaces, esperaEntreLandingsMs: 0 });
    await arnes.abrirLanding("http://localhost:4321/a");
    await arnes.abrirLanding("http://localhost:4321/b");
    expect(navegaciones[1] - navegaciones[0]).toBeLessThan(110);
    await arnes.cerrar();
  });

  it("la espera por defecto se puede fijar con el entorno del smoke", async () => {
    process.env.SMOKE_ESPERA_ENTRE_LANDINGS_MS = "150";
    try {
      const { taskSpace, listTaskSpaces, navegaciones } = pestanaFalsa();
      const arnes = crearArnes({ taskSpace, listTaskSpaces });
      await arnes.abrirLanding("http://localhost:4321/a");
      await arnes.abrirLanding("http://localhost:4321/b");
      expect(navegaciones[1] - navegaciones[0]).toBeGreaterThanOrEqual(140);
      await arnes.cerrar();
    } finally {
      delete process.env.SMOKE_ESPERA_ENTRE_LANDINGS_MS;
    }
  });
});
