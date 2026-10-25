import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateLead } from "../functions/api/_lib/validate";
import {
  resolveDoctorTouronCampaign,
  leadRowToAppendValues,
} from "../functions/api/adapters/doctor-touron";
import { ensureHeaderAndAppend } from "../functions/api/adapters/sheets";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("doctor touron jornada-implantes-octubre", () => {
  it("el formulario envía slug fijo jornada-implantes-octubre", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('slug: "jornada-implantes-octubre"');
  });

  it("email opcional en el formulario (sin required, con placeholder)", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('placeholder="Tu email (opcional)"');
    expect(src).not.toMatch(/name="email"[^>]*required/);
  });

  it("validate acepta el slug y lo guarda en la fila; email opcional", () => {
    const r = validateLead({
      clinic: "doctor-touron",
      slug: "jornada-implantes-octubre",
      nombre: "Ana",
      telefono: "612345678",
      horario: "manana",
      consent: true,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.slug).toBe("jornada-implantes-octubre");
      expect(r.row.email).toBeUndefined();
    }
  });

  it("CAMPAÑA usa utm_campaign y si no hay, el slug (sin mezclar orígenes)", () => {
    const base = { nombre: "Ana", telefono: "612345678", consent: true as const, clinic: "doctor-touron", utms: {} };
    expect(resolveDoctorTouronCampaign({ ...base, slug: "jornada-implantes-octubre" })).toBe("jornada-implantes-octubre");
    expect(
      resolveDoctorTouronCampaign({ ...base, slug: "jornada-implantes-octubre", utms: { utm_campaign: "oct-meta" } }),
    ).toBe("oct-meta");
    expect(resolveDoctorTouronCampaign({ ...base })).toBe("");
  });

  it("la fila serializada lleva la campaña resuelta en la última columna", () => {
    const row = {
      nombre: "Ana",
      telefono: "612345678",
      consent: true as const,
      clinic: "doctor-touron",
      utms: {},
      slug: "jornada-implantes-octubre",
    };
    expect(leadRowToAppendValues(row, "F")[5]).toBe("jornada-implantes-octubre");
  });

  it("placeAfterLastContentRow: escribe con PUT en A justo debajo del último lead (sin POST append)", async () => {
    const live = ["FECHA", "HORARIO", "NOMBRE", "MÓVIL", "EMAIL", "CAMPAÑA"];
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
      if (method === "GET" && decodeURIComponent(url).includes("!1:1")) {
        return Response.json({ values: [live] });
      }
      if (method === "GET") {
        const m = decodeURIComponent(url).match(/A(\d+):BK(\d+)/);
        // Solo el primer bloque trae contenido; el resto vacío (fin de hoja).
        if (m && Number(m[1]) > 1) return Response.json({ values: [] });
        // Escaneo A:BK: cabecera + 2 leads + fila de totales con SUM.
        return Response.json({
          values: [
            live,
            ["2026-10-24T10:00:00.000Z", "manana", "A", "600000001", "", ""],
            ["", "", "", "", "", ""],
            ["", "", "", "", "", ""],
            ["", "", "", "", "", "=SUM(F1:F4)"],
          ],
        });
      }
      return Response.json({});
    }) as typeof fetch;
    const where = await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "LEADS_IMPLANTES",
      header: [...live],
      row: ["F", "manana", "Prueba", "600000099", "", "jornada-implantes-octubre"],
      placeAfterLastContentRow: true,
    });
    // La última fila con contenido es la 5 (totales con SUM): PUT en A6:F6.
    expect(where).toBe("'LEADS_IMPLANTES'!A6:F6");
    expect(calls.some((c) => c.method === "POST" && c.url.includes(":append"))).toBe(false);
    const put = calls.find((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A6:F6"));
    expect(put).toBeDefined();
    expect(JSON.parse(put!.body!).values).toEqual([
      ["F", "manana", "Prueba", "600000099", "", "jornada-implantes-octubre"],
    ]);
  });
});
