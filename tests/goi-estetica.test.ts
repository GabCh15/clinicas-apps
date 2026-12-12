import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import { goiAdapter, GOI_LEADS_HEADER, resetGoiFetch, setGoiFetch } from "../functions/api/adapters/goi";
import { handleLeadRequest } from "../functions/api/lead";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  return JSON.stringify({
    client_email: "goi-test@proj.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
  });
}

describe("GOI /estetica", () => {
  afterEach(() => resetGoiFetch());
  it("la ruta monta la landing GOI y corta el resto de clínicas", () => {
    const route = read("src/pages/estetica.astro");
    const goi = read("src/clinics/goi/estetica.astro");

    expect(route).toContain('import GoiEstetica from "../clinics/goi/estetica.astro"');
    expect(route).toContain('clinic === "goi" ? <GoiEstetica />');
    expect(route).toContain('if (clinic !== "goi") return new Response("Not found", { status: 404 });');
    expect(goi).toContain("Tú sabes qué es");
    expect(goi).toContain("la haría perfecta");
    expect(goi).toContain('slug = "estetica"');
    expect(goi).toContain('fields: { hijo: false, horario: slug !== "alineadores" }');
    expect(goi).toContain("La clínica dental en Ciudad Real donde el estándar es la excelencia");
    expect(goi).toContain('/img/goi-estetica/equipo-goi.webp');
    expect(goi).toContain('instanceId="goi-estetica-resultados"');
    expect(goi).toContain('instanceId="goi-estetica-equipo"');
    expect(goi).toContain("Esto es lo que puedes conseguir");
    expect(new Set(goi.match(/\/img\/goi-estetica\/antes-despues-[1-4]\.webp/g) ?? []).size).toBe(4);
    expect(goi).toContain('nombre: "Helena D."');
    expect(goi).not.toContain("https://share.google/");
    expect(isSlugAllowed("goi", "estetica")).toBe(true);
    expect(isSlugAllowed("lahera-dental", "estetica")).toBe(false);
  });

  it("duplica la landing en /alineadores con atribución propia y acceso exclusivo de GOI", () => {
    const page = read("src/pages/alineadores.astro");
    const landing = read("src/clinics/goi/estetica.astro");

    expect(page).toContain('import GoiEstetica from "../clinics/goi/estetica.astro"');
    expect(page).toContain('slug="alineadores"');
    expect(page).toContain('headline="Tú sabes exactamente cuáles son los dientes que hacen que tu sonrisa no se vea armónica"');
    expect(landing).toContain('slug?: "estetica" | "alineadores"');
    expect(landing).toContain('fields: { hijo: false, horario: slug !== "alineadores" }');
    expect(landing).toContain('font-size: 26.6px !important');
    expect(landing).toContain('import FormLeadKp from "../../components/FormLeadKp.astro"');
    expect(landing).toContain('class="alineadores-hero-form');
    expect(landing).toContain('instanceId="goi-alineadores-hero"');
    expect(landing).toContain('submitLabel: "Enviar"');
    expect(landing).toContain('consentPurpose: "informarme sobre alineadores dentales"');
    expect(landing).toContain('nameRequired: false');
    expect(landing).toContain('errorPrompt: "Déjanos tu número y te llamamos"');
    expect(landing).toContain('errorPhoneOnly: true');
    expect(landing).toContain('background: #1f9fbc !important');
    expect(landing).toContain('background: #ffdd57 !important');
    expect(landing).toContain('"Dientes torcidos", "Dientes montados", "Dientes separados", "Mandíbula que no encaja"');
    expect(landing).toContain('class="alignment-examples');
    expect(landing).toContain('aria-labelledby="alineadores-ejemplos-titulo"');
    expect(landing).toContain('id="alineadores-ejemplos-titulo"');
    expect(landing).toContain('/img/goi-estetica/ejemplo-dientes-torcidos.png');
    expect(landing).toContain('/img/goi-estetica/ejemplo-dientes-montados.png');
    expect(landing).toContain('/img/goi-estetica/ejemplo-dientes-separados.png');
    expect(landing).toContain('/img/goi-estetica/ejemplo-mandibula-no-encaja.png');
    expect(landing).toContain('width: 100%');
    expect(landing).toContain('slug === "alineadores" ? "Alinea tus dientes · Ciudad Real" : "Estética dental · Ciudad Real"');
    expect(new Set(landing.match(/\/img\/goi-estetica\/alineadores-antes-despues-[1-3]\.webp/g) ?? []).size).toBe(3);
    expect(isSlugAllowed("goi", "alineadores")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "alineadores")).toBe(false);
    expect(isSlugAllowed("lahera-dental", "alineadores")).toBe(false);
  });

  it.each([
    ["estetica", "Estética"],
    ["alineadores", "Estética"],
  ])("ruta el envío real de %s a LEADS, con ORIGEN %s y sin tocar pestañas viejas", async (slug, origen) => {
    const sa = await makeSaJson();
    const escrituras: string[] = [];
    const rows: string[][] = [];
    setGoiFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      const decoded = decodeURIComponent(url);
      // Lectura del grid: cabecera + filas en UNA petición.
      const gridRange = /[?&]ranges=([^&]+)/.exec(decoded)?.[1];
      if (decoded.includes("includeGridData") && gridRange) {
        const rowData = [GOI_LEADS_HEADER, ...rows].map((cells) => ({
          values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
        }));
        return Response.json({ sheets: [{ properties: { title: "LEADS" }, data: [{ rowData }] }] });
      }
      if ((init?.method ?? "GET") === "PUT") {
        const rango = decoded.slice(decoded.indexOf("/values/") + "/values/".length).split("?")[0] ?? "";
        const fila = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
        // Fila entera sobre `A{n}` = el alta anclada.
        if (fila.length > 1 && /^'LEADS'!A\d+/.test(rango)) {
          escrituras.push(rango);
          rows.push(fila);
          return Response.json({});
        }
        return Response.json({});
      }
      return Response.json({ values: [GOI_LEADS_HEADER] });
    });

    const res = await handleLeadRequest(
      {
        clinic: "goi",
        slug,
        nombre: "Lucía",
        telefono: "600123123",
        email: "",
        horario: "tarde",
        consent: true,
        utms: {},
      },
      { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa },
      goiAdapter,
    );

    expect(res.status).toBe(200);
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
    // Una sola escritura, ANCLADA en la columna A, en la única pestaña de leads
    // de la clínica: `:append` colocaba la fila una columna a la derecha.
    expect(escrituras).toEqual(["'LEADS'!A2:AH2"]);
    const cell = Object.fromEntries(GOI_LEADS_HEADER.map((name, i) => [name, rows[0][i] ?? ""]));
    expect(cell["ORIGEN"]).toBe(origen);
    expect(cell["SLUG"]).toBe(slug);
  });

  it("el formulario GOI exige horario y acepta email vacío", () => {
    const result = validateLead({
      clinic: "goi",
      slug: "estetica",
      nombre: "Laura",
      telefono: "600123123",
      email: "",
      horario: "tarde",
      consent: true,
      utms: {},
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.row.slug).toBe("estetica");
      expect(result.row.horario).toBe("tarde");
    }
  });

  it("alineadores exige nombre y horario vacíos, pero sigue exigiendo teléfono", () => {
    const sinNombre = validateLead({
      clinic: "goi",
      slug: "alineadores",
      nombre: "",
      telefono: "600123123",
      email: "",
      consent: true,
      utms: {},
    });
    expect(sinNombre.ok).toBe(false);
    if (!sinNombre.ok) expect(sinNombre.error).toBe("invalid_nombre");

    const valid = validateLead({
      clinic: "goi",
      slug: "alineadores",
      nombre: "Ana",
      telefono: "600123123",
      email: "",
      consent: true,
      utms: {},
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.row.nombre).toBe("Ana");
      expect(valid.row.horario).toBeUndefined();
    }

    const invalid = validateLead({
      clinic: "goi",
      slug: "alineadores",
      nombre: "Ana",
      telefono: "",
      email: "",
      consent: true,
      utms: {},
    });
    expect(invalid).toEqual({ ok: false, error: "invalid_telefono" });
  });

  it("la página de gracias GOI conserva el nuevo acabado de alineadores", () => {
    const thanks = read("src/pages/gracias.astro");
    expect(thanks).toContain('bg-[#1F9FBC] px-5 py-[25px]');
    expect(thanks).toContain('text-[30px]');
    expect(thanks).toContain('HEMOS RECIBIDO TU<br />SOLICITUD');
    expect(thanks).toContain('bg-[#DFEBF5]');
    expect(thanks).toContain('src="/img/goi-implantes/equipo-goi.png"');
    expect(thanks).toContain('alt="Patricia y Javier, equipo de Clínica Dental Goi"');
  });
});
