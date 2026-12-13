import { describe, expect, it } from "vitest";
import { CLINIC_NOTIFY_TO, DEFAULT_NOTIFY_TO, resolveNotifyTo } from "../functions/api/_lib/notify";

/**
 * Los destinatarios de un aviso salen SOLO de constantes: el mapa por clínica y
 * la base del código. Nada de entorno. Si esto cambia, el test lo dice.
 */
describe("Destinatarios de los avisos · constantes y nada más", () => {
  it("Lahera manda a los tres buzones que dio la clínica", () => {
    const lista = resolveNotifyTo("lahera-dental").split(",").map((s) => s.trim().toLowerCase());
    expect(lista).toEqual(
      expect.arrayContaining([
        "info@laheradental.com",
        "laheradentalmarketing@gmail.com",
        "laheradental@gmail.com",
      ]),
    );
  });

  it("la base del código recibe siempre, y sin duplicados", () => {
    const lista = resolveNotifyTo("lahera-dental").split(",").map((s) => s.trim());
    for (const buzón of DEFAULT_NOTIFY_TO.split(",")) expect(lista).toContain(buzón);
    expect(new Set(lista.map((s) => s.toLowerCase())).size).toBe(lista.length);
  });

  it("una clínica sin declarar recibe solo la base", () => {
    expect(resolveNotifyTo("clinica-sin-declarar").split(",").map((s) => s.trim())).toEqual(
      DEFAULT_NOTIFY_TO.split(",").map((s) => s.trim()),
    );
    expect(CLINIC_NOTIFY_TO["clinica-sin-declarar"]).toBeUndefined();
  });

  it("el mapa no guarda buzones repetidos dentro de una misma clínica", () => {
    for (const [clinic, buzones] of Object.entries(CLINIC_NOTIFY_TO)) {
      const normal = buzones.map((b) => b.trim().toLowerCase());
      expect(new Set(normal).size, clinic).toBe(normal.length);
    }
  });
});
