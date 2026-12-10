import { describe, expect, it } from "vitest";
import { adapterFor } from "../functions/api/adapters/registry";
import { getClinicConfig, isSlugAllowed, rootPageCopyFor } from "../src/config/clinic";

describe("Ficha de Jane Doe", () => {
  it("muestra su nombre y omite datos de contacto sin verificar", () => {
    expect(rootPageCopyFor("jane-doe")).toMatchObject({ h1: "Jane Doe", contact: [] });
  });

  it("reserva /estructura para Jane Doe", () => {
    expect(isSlugAllowed("jane-doe", "estructura")).toBe(true);
    expect(isSlugAllowed("kp-dental", "estructura")).toBe(false);
  });

  it("se publica sin píxel, WhatsApp ni captación", () => {
    expect(getClinicConfig("jane-doe")).toMatchObject({ pixelId: "", whatsapp: "" });
    expect(adapterFor("jane-doe")).toBeUndefined();
  });
});
