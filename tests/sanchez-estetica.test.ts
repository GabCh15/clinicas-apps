import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import {
  SANCHEZ_ESTETICA_HEADER,
  SANCHEZ_RAW_HEADER,
  SANCHEZ_RAW_TAB,
  SANCHEZ_TAB_ESTETICA,
  SANCHEZ_TAB_IMPLANTES,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  SANCHEZ_VUELTA_COLE_HEADER,
  clearSanchezMock,
  getSanchezMock,
  leadRowToEsteticaValues,
  leadRowToRawValues,
  resetSanchezFetch,
  resolveSanchezTab,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";
import type { LeadRow } from "../functions/api/adapters/base";

const root = join(__dirname, "..");

/** Estetica lead: valoración form (consulta + slug), empty email allowed. */
const esteticaRow: LeadRow = {
  nombre: "Laura García",
  telefono: "612345678",
  email: "",
  slug: "estetica",
  consulta: "Quiero una valoración",
  consent: true,
  clinic: "sanchez-arranz",
  utms: { utm_source: "meta", utm_campaign: "estetica" },
};

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    client_email: "test@proj.iam.gserviceaccount.com",
    private_key: pem,
  });
}

interface Append {
  tab: string;
  values: string[][];
  range: string;
}

/**
 * Google Sheets seam: answers the live header per tab (so name alignment is a
 * no-op for the real headers) and records every append. Never hits network.
 */
function mockSheets() {
  const appends: Append[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.includes("/values/") && (init?.method ?? "GET") === "GET") {
      const range = decodeURIComponent(url.split("/values/")[1] ?? "").split(":")[0];
      const tab = range.split("!")[0].replace(/^'|'$/g, "");
      const live =
        tab === SANCHEZ_TAB_ESTETICA
          ? SANCHEZ_ESTETICA_HEADER
          : tab === SANCHEZ_TAB_VUELTA_COLE
            ? SANCHEZ_VUELTA_COLE_HEADER
            : tab === SANCHEZ_RAW_TAB
              ? SANCHEZ_RAW_HEADER
              : SANCHEZ_ESTETICA_HEADER;
      return Response.json({ values: [live] });
    }
    if ((init?.method ?? "GET") === "PUT") return Response.json({});
    if (url.includes(":append")) {
      const decoded = decodeURIComponent(url.split("/values/")[1] ?? "");
      const range = decoded.split(":append")[0];
      const tab = range.split("!")[0].replace(/^'|'$/g, "");
      const parsed = JSON.parse(String(init?.body)) as { values: string[][] };
      appends.push({ tab, values: parsed.values, range });
      return Response.json({ updates: { updatedRange: "X!A2:L2" } });
    }
    return Response.json({});
  };
  setSanchezFetch(fn);
  return { appends };
}

describe("Sánchez Arranz /estetica", () => {
  afterEach(() => {
    resetSanchezFetch();
    clearSanchezMock();
  });

  it("conserva la landing Sánchez y comparte la ruta con GOI", () => {
    const file = join(root, "src/pages/estetica.astro");
    expect(existsSync(file)).toBe(true);
    const source = readFileSync(file, "utf8");
    expect(source).toContain('slug: "estetica"');
    expect(source).toContain('instanceId="estetica-hero"');
    expect(source).toContain('instanceId="estetica-final"');
    expect(source).not.toContain("showEdadRadio");
    expect(source).toContain('nombrePlaceholder: "Dinos tu nombre y apellido"');
    expect(source).toContain('emailPlaceholder: "Tu email (opcional)"');
    expect(source).toContain("fields: { hijo: false, motivo: true }");
    expect(isSlugAllowed("sanchez-arranz", "estetica")).toBe(true);
    expect(isSlugAllowed("goi", "estetica")).toBe(true);
    expect(isSlugAllowed("fades", "estetica")).toBe(false);
  });

  it("el motivo del catálogo cerrado cae en la columna CONSULTA de la hoja", () => {
    const result = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Laura García",
      telefono: "612345678",
      email: "",
      slug: "estetica",
      motivo: "Estética dental",
      consent: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.row.consulta).toBe("Estética dental");
      expect(leadRowToEsteticaValues(result.row, "2026-10-21T15:06:34.499Z")[4]).toBe("Estética dental");
    }
  });

  it("acepta el motivo con tilde descompuesta (NFD de teclados/IMEs)", () => {
    const nfd = "Estética dental".normalize("NFD");
    expect(nfd).not.toBe("Estética dental");
    const result = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Laura García",
      telefono: "612345678",
      email: "",
      slug: "estetica",
      motivo: nfd,
      consent: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.row.consulta).toBe("Estética dental");
  });

  it("un motivo fuera del catálogo se rechaza sin guardar nada", () => {
    expect(
      validateLead({
        clinic: "sanchez-arranz",
        nombre: "Laura García",
        telefono: "612345678",
        email: "",
        slug: "estetica",
        motivo: "Me duele al masticar",
        consent: true,
      }),
    ).toEqual({ ok: false, error: "invalid_consulta" });
  });

  it("exige nombre, permite email vacío y no exige edad", () => {
    const result = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Laura García",
      telefono: "612345678",
      email: "",
      slug: "estetica",
      consent: true,
    });
    expect(result.ok).toBe(true);

    const withoutName = validateLead({
      clinic: "sanchez-arranz",
      nombre: "",
      telefono: "612345678",
      email: "",
      slug: "estetica",
      consent: true,
    });
    expect(withoutName).toEqual({ ok: false, error: "invalid_nombre" });
  });

  it("enruta estetica a su pestaña propia LEADS_ESTETICA", () => {
    expect(SANCHEZ_TAB_ESTETICA).toBe("LEADS_ESTETICA");
    expect(resolveSanchezTab({ slug: "estetica" })).toBe(SANCHEZ_TAB_ESTETICA);
    expect(resolveSanchezTab({ slug: "estetica" })).toBe("LEADS_ESTETICA");
  });

  it("la pestaña estetica usa el header real de 6 columnas", () => {
    expect(SANCHEZ_ESTETICA_HEADER).toEqual([
      "FECHA ENTRADA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
      "CONSULTA",
      "SLUG",
    ]);
  });

  it("leadRowToEsteticaValues emite el orden exacto de 6 valores", () => {
    const values = leadRowToEsteticaValues(esteticaRow, "F");
    expect(values).toHaveLength(SANCHEZ_ESTETICA_HEADER.length);
    expect(values).toEqual(["F", "Laura García", "612345678", "", "Quiero una valoración", "estetica"]);
  });

  it("mock: estetica escribe en LEADS_ESTETICA + LEADS bruta, nunca en vuelta-cole", async () => {
    await sanchezArranzAdapter.persistLead(esteticaRow, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_ESTETICA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_RAW_TAB)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_VUELTA_COLE)).toHaveLength(0);
  });

  it("persist: appendea la fila estetica en LEADS_ESTETICA y la bruta en LEADS", async () => {
    const sa = await makeSaJson();
    const { appends } = mockSheets();
    await sanchezArranzAdapter.persistLead(esteticaRow, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    expect(appends).toHaveLength(2);
    const estetica = appends.find((a) => a.tab === SANCHEZ_TAB_ESTETICA);
    const raw = appends.find((a) => a.tab === SANCHEZ_RAW_TAB);
    expect(estetica).toBeDefined();
    expect(raw).toBeDefined();
    expect(appends.some((a) => a.tab === SANCHEZ_TAB_VUELTA_COLE)).toBe(false);
    // Misma fecha ISO en familia y bruta; valores en el orden del header.
    // Estética appendea acotada a A:F (el formato del cliente no la desplaza).
    expect(estetica!.range).toBe(`'${SANCHEZ_TAB_ESTETICA}'!A:F`);
    expect(estetica!.values[0]).toHaveLength(6);
    expect(raw!.range).toBe(`'${SANCHEZ_RAW_TAB}'`);
    const fecha = raw!.values[0][0];
    expect(estetica!.values[0]).toEqual(leadRowToEsteticaValues(esteticaRow, fecha));
    expect(raw!.values[0]).toEqual(leadRowToRawValues(esteticaRow, fecha));
  });

  it("las familias existentes conservan su pestaña (regresión)", () => {
    expect(SANCHEZ_TAB_VUELTA_COLE).toBe("LEADS_VUELTA AL COLE");
    expect(resolveSanchezTab({ slug: "vuelta-cole" })).toBe("LEADS_VUELTA AL COLE");
    expect(resolveSanchezTab({ slug: "implantes" })).toBe("LEADS IMPLANTES");
    expect(resolveSanchezTab({ slug: "lp-a1" })).toBe(SANCHEZ_TAB_IMPLANTES);
    expect(resolveSanchezTab({ slug: undefined })).toBe("LEADS_JORNADA");
    expect(resolveSanchezTab({})).toBe(SANCHEZ_TAB_INFANTIL);
  });
});
