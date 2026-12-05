import { describe, expect, it, vi } from "vitest";
import {
  BREVO_ENDPOINT,
  DEFAULT_NOTIFY_FROM,
  DEFAULT_NOTIFY_TO,
  commitCorto,
  construirResumen,
  enviarResumenCorrida,
  leerApiKey,
} from "../smoke/resumen.mjs";
import {
  BREVO_ENDPOINT as NOTIFY_BREVO_ENDPOINT,
  DEFAULT_NOTIFY_FROM as NOTIFY_FROM,
  DEFAULT_NOTIFY_TO as NOTIFY_TO,
} from "../functions/api/_lib/notify";

/* -------------------------------------------------------------------------- *
 * Un correo por corrida (decisión del dueño, 2026-11-12): las altas de prueba
 * ya no avisan una por una; el resultado se cuenta en UN correo de resumen a
 * los buzones internos.
 * ------------------------------------------------------------------------ */

const landing = (clave: string, clinica: string, ruta: string, opcional = false) => ({
  clave,
  clinica,
  ruta,
  opcional,
});

function entrada({
  landing: l,
  variante = null,
  estado = "verde",
  causas = [],
  leadId = null,
  telefono = null,
  hoja = { estado: "encontrada", fila: 7 },
} = {}) {
  return {
    landing: l,
    variante,
    leadId,
    telefono,
    hoja,
    evaluacion: { estado, causas, notas: [], opcional: Boolean(l.opcional) },
  };
}

const GOI = landing("goi-estetica", "goi", "/estetica");
const KP = landing("kp-moratalaz", "kp-dental", "/moratalaz");

describe("construirResumen: el asunto y el orden del cuerpo", () => {
  it("fija el asunto verde con el número de landings y el commit corto", () => {
    const { asunto } = construirResumen({
      resultados: [entrada({ landing: GOI }), entrada({ landing: KP })],
      veredicto: "verde",
      commit: "aa6c066",
    });
    expect(asunto).toBe("Smoke verde — 2 landings · aa6c066");
  });

  it("fija el asunto ROJO", () => {
    const { asunto } = construirResumen({
      resultados: [entrada({ landing: GOI, estado: "rojo", causas: ["HTTP 500 en /estetica"] })],
      veredicto: "ROJO",
      commit: "aa6c066",
    });
    expect(asunto).toBe("Smoke ROJO — 1 landings · aa6c066");
  });

  it("pone los rojos ARRIBA y los verdes ABAJO, y el rojo se ve en las primeras líneas", () => {
    const { texto } = construirResumen({
      resultados: [
        entrada({ landing: GOI, leadId: "lead-verde", telefono: "600111222" }),
        entrada({ landing: KP, estado: "rojo", causas: ["la fila no aparece en la hoja «LEADS_MORATALAZ»"] }),
      ],
      veredicto: "ROJO",
      commit: "aa6c066",
    });
    const lineas = String(texto).split("\n");
    // El veredicto está en la primera línea, antes de cualquier detalle.
    expect(lineas[0]).toBe("Smoke ROJO — 2 landings · aa6c066");
    const iRojo = lineas.findIndex((linea) => linea.startsWith("ROJO (1)"));
    const iVerde = lineas.findIndex((linea) => linea.startsWith("VERDE (1)"));
    expect(iRojo).toBeGreaterThan(0);
    expect(iVerde).toBeGreaterThan(iRojo);
    const iCausa = lineas.findIndex((linea) => linea.includes("la fila no aparece"));
    const iGoi = lineas.findIndex((linea) => linea.startsWith("goi-estetica"));
    expect(iCausa).toBeGreaterThan(iRojo);
    expect(iCausa).toBeLessThan(iVerde);
    expect(iGoi).toBeGreaterThan(iVerde);
  });

  it("lista las variantes de cada landing con su propio estado", () => {
    const { texto } = construirResumen({
      resultados: [
        entrada({ landing: GOI }),
        entrada({
          landing: GOI,
          variante: { nombre: "honeypot" },
          estado: "rojo",
          causas: ["variante «honeypot»: escribió la fila 9 en la hoja «LEADS_ESTETICA» y no debía"],
        }),
      ],
      veredicto: "ROJO",
      commit: "aa6c066",
    });
    expect(texto).toContain("goi-estetica · goi /estetica · verde");
    expect(texto).toContain("  · variante «honeypot» · rojo");
    // Una landing con una variante roja sale en el bloque de rojos.
    expect(texto).toContain("ROJO (1)");
  });

  it("incluye las filas de prueba escritas (id y teléfono) y la pista de limpieza", () => {
    const { texto } = construirResumen({
      resultados: [
        entrada({ landing: GOI, leadId: "uuid-1", telefono: "600111222" }),
        entrada({ landing: KP, variante: { nombre: "financiacion" }, leadId: "uuid-2", telefono: "600111333" }),
      ],
      veredicto: "verde",
      commit: "aa6c066",
    });
    expect(texto).toContain("FILAS DE PRUEBA ESCRITAS (2)");
    expect(texto).toContain("goi-estetica · lead_id uuid-1 · teléfono 600111222");
    expect(texto).toContain("kp-moratalaz · variante «financiacion» · lead_id uuid-2 · teléfono 600111333");
    expect(texto).toContain("npm run smoke:limpiar");
  });
});

describe("enviarResumenCorrida: mismo Brevo, solo buzones internos", () => {
  const RUTA_ENV_INEXISTENTE = "/ruta/que/no/existe/.env";

  function dobleBrevo(status = 201) {
    const llamadas: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
      llamadas.push({ url, init });
      return { status } as Response;
    }) as unknown as typeof fetch;
    return { fetchFn, llamadas };
  }

  it("manda UN POST a Brevo con el asunto del resumen y sin el buzón de la clínica", async () => {
    const { fetchFn, llamadas } = dobleBrevo();
    const resultado = await enviarResumenCorrida({
      resultados: [
        entrada({ landing: GOI, leadId: "uuid-1", telefono: "600111222" }),
        entrada({ landing: KP, estado: "rojo", causas: ["HTTP 500 en /moratalaz"] }),
      ],
      veredicto: "ROJO",
      commit: "aa6c066",
      env: { BREVO_API_KEY: "brevo_resumen_key" },
      archivoEnv: RUTA_ENV_INEXISTENTE,
      fetchFn,
    });

    expect(resultado).toEqual({ enviado: true, asunto: "Smoke ROJO — 2 landings · aa6c066" });
    expect(llamadas).toHaveLength(1);
    const [{ url, init }] = llamadas;
    expect(url).toBe(BREVO_ENDPOINT);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["api-key"]).toBe("brevo_resumen_key");
    const payload = JSON.parse(String(init.body));
    expect(payload.sender).toEqual({ email: DEFAULT_NOTIFY_FROM });
    expect(payload.to.map((r: { email: string }) => r.email)).toEqual(DEFAULT_NOTIFY_TO.split(","));
    expect(payload.to.map((r: { email: string }) => r.email.toLowerCase())).not.toContain(
      "info@clinicadentalgoi.es",
    );
    expect(payload.subject).toBe("Smoke ROJO — 2 landings · aa6c066");
    expect(payload.textContent).toContain("HTTP 500 en /moratalaz");
    expect(payload.textContent).toContain("teléfono 600111222");
  });

  it("sin BREVO_API_KEY no llama a Brevo y lo dice: la corrida sigue", async () => {
    const { fetchFn, llamadas } = dobleBrevo();
    const resultado = await enviarResumenCorrida({
      resultados: [entrada({ landing: GOI })],
      veredicto: "verde",
      commit: "aa6c066",
      env: {},
      archivoEnv: RUTA_ENV_INEXISTENTE,
      fetchFn,
    });
    expect(resultado.enviado).toBe(false);
    expect(resultado.motivo).toBe("sin BREVO_API_KEY");
    expect(llamadas).toHaveLength(0);
  });

  it("un rechazo de Brevo se devuelve, no se lanza", async () => {
    const { fetchFn } = dobleBrevo(500);
    const resultado = await enviarResumenCorrida({
      resultados: [entrada({ landing: GOI })],
      veredicto: "verde",
      commit: "aa6c066",
      env: { BREVO_API_KEY: "k" },
      archivoEnv: RUTA_ENV_INEXISTENTE,
      fetchFn,
    });
    expect(resultado).toEqual({ enviado: false, motivo: "Brevo respondió 500" });

    const roto = vi.fn(async () => {
      throw new Error("red caída");
    }) as unknown as typeof fetch;
    const segunda = await enviarResumenCorrida({
      resultados: [],
      veredicto: "verde",
      commit: null,
      env: { BREVO_API_KEY: "k" },
      archivoEnv: RUTA_ENV_INEXISTENTE,
      fetchFn: roto,
    });
    expect(segunda).toEqual({ enviado: false, motivo: "red caída" });
  });

  it("PRESERVE: la clave se lee del entorno y, si falta, del `.env` del repo", () => {
    expect(leerApiKey({ BREVO_API_KEY: "  brevo_env  " }, { archivoEnv: RUTA_ENV_INEXISTENTE })).toBe(
      "brevo_env",
    );
    expect(leerApiKey({}, { archivoEnv: RUTA_ENV_INEXISTENTE })).toBeNull();
  });
});

describe("constantes compartidas con el aviso de lead", () => {
  it("mismo endpoint, remitente y buzones internos que functions/api/_lib/notify.ts", () => {
    expect(BREVO_ENDPOINT).toBe(NOTIFY_BREVO_ENDPOINT);
    expect(DEFAULT_NOTIFY_FROM).toBe(NOTIFY_FROM);
    expect(DEFAULT_NOTIFY_TO).toBe(NOTIFY_TO);
  });

  it("sin git no hay commit corto, pero el resumen se construye igual", () => {
    expect(commitCorto("/ruta/que/no/existe")).toBeNull();
    const { asunto } = construirResumen({ resultados: [], veredicto: "verde", commit: null });
    expect(asunto).toBe("Smoke verde — 0 landings · sin-commit");
  });
});
