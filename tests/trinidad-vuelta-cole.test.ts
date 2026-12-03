import { describe, expect, it, vi } from "vitest";
import { handleLeadRequest } from "../functions/api/lead";
import { leadRowToAppendValues } from "../functions/api/adapters/trinidad-fonolla";
import type { LeadRow } from "../functions/api/adapters/base";
import { trinidadQuestionnaireOutcome } from "../src/lib/trinidad-questionnaire";

const lead = {
  clinic: "trinidad-fonolla",
  slug: "vuelta-cole",
  nombre: "Persona de prueba",
  hijo: "Lucía, 13 años",
  telefono: "600123456",
  email: "prueba@example.com",
  consent: true,
};

describe("Trinidad Fonollá · Vuelta al Cole", () => {
  it("guarda los datos del adolescente sin horario y redirige al confirmar el alta", async () => {
    const persistLead = vi.fn(async (_row: LeadRow) => {});
    const result = await handleLeadRequest(lead, { SHEETS_MOCK: "1" }, { persistLead });
    expect(result).toEqual({ status: 200, json: { ok: true, redirect: "/preguntas/" } });
    expect(persistLead).toHaveBeenCalledOnce();
    const [row] = persistLead.mock.calls[0];
    expect(row.horario).toBeUndefined();
    expect(leadRowToAppendValues(row, "2026-12-03T08:00:00Z")[1]).toBe(lead.hijo);
  });

  it.each([{ hijo: "" }, { email: "" }])("rechaza datos obligatorios ausentes (%o)", async (override) => {
    const persistLead = vi.fn(async (_row: LeadRow) => {});
    const result = await handleLeadRequest({ ...lead, ...override }, { SHEETS_MOCK: "1" }, { persistLead });
    expect(result.status).toBe(400);
    expect(persistLead).not.toHaveBeenCalled();
  });
});

describe("segundo paso de Trinidad Fonollá", () => {
  it.each([
    ["si", "unas", "torcidos", "principal"],
    ["si", "dedo", "otra", "principal"],
    ["no", "unas", "torcidos", "alternativa"],
    ["duda", "unas", "otra", "alternativa"],
    ["si", "ninguno", "torcidos", "alternativa"],
    ["si", "bolis", "nada", "alternativa"],
    ["si", "unas", "", "alternativa"],
    ["si", "", "torcidos", "alternativa"],
    ["", "unas", "torcidos", "alternativa"],
    ["si", "desconocido", "torcidos", "invalido"],
  ])("con dientes %s, hábito %s y señal %s elige %s", (teeth, habit, signal, outcome) => {
    const data = new FormData();
    if (teeth) data.set("dientes", teeth);
    data.set("respiracion", "duda");
    if (habit) data.set("habitos", habit);
    if (signal) data.set("senales", signal);
    expect(trinidadQuestionnaireOutcome(data)).toBe(outcome);
  });

  it("distingue el cuestionario vacío de una respuesta explícita de «No»", () => {
    const data = new FormData();
    expect(trinidadQuestionnaireOutcome(data)).toBe("omitido");
    data.set("dientes", "no");
    expect(trinidadQuestionnaireOutcome(data)).toBe("alternativa");
  });

  it("trata la respiración omitida como «No», sin alterar la ruta de conversión", () => {
    const data = new FormData();
    data.set("dientes", "si");
    data.set("habitos", "dedo");
    data.set("senales", "torcidos");
    expect(trinidadQuestionnaireOutcome(data)).toBe("principal");
  });

  it("da prioridad a «No he notado nada» incluso si el POST incluye otra señal", () => {
    const data = new FormData();
    data.set("dientes", "si");
    data.set("respiracion", "no");
    data.set("habitos", "dedo");
    data.append("senales", "torcidos");
    data.append("senales", "nada");
    expect(trinidadQuestionnaireOutcome(data)).toBe("alternativa");
  });
});
