/**
 * La comprobación de la fila NO decide con una foto vieja de la hoja.
 *
 * El 2026-12-08 el smoke de KP marcó las landings en rojo diciendo que el alta
 * «no llegó a la hoja» mientras las filas 107-110 estaban escritas en `LEADS`
 * con su `ID` en su columna. Una lectura de Sheets es una FOTO, no la hoja: la
 * app y Google no son el mismo reloj, y una lectura ancha (`A:AD`) puede venir
 * corta. Por eso la comprobación tiene que RELEER en cada intento (nunca
 * reutilizar la lectura anterior) y, si la lectura ancha no trae la fila,
 * buscarla DIRIGIDA por su `ID` en su columna.
 *
 * Estas pruebas usan un doble de red: lo que se mide es la frontera (qué
 * lecturas hace y qué concluye con cada una), no Google.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buscaFila, verificarAusenciaFila, verificarFila } from "../smoke/hoja.mjs";
import { evaluarLanding, motivoSinLecturaDeHoja } from "../smoke/plan.mjs";

const HOJA = { id: "hoja-de-prueba", tab: "LEADS", columnaId: "ID" };
const CABECERA = ["ID", "SLUG", "FECHA", "NOMBRE", "TELEFONO", "EMAIL"];
const FILA = ["kp-1", "moratalaz", "08/12/2026 15:04", "SMOKE QA", "600629462", ""];

/** Credenciales con una clave RSA de verdad: el JWT del token se firma igual. */
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const CREDENCIALES = { client_email: "smoke@ejemplo.test", private_key: privateKey };

type Respuesta = { ok: boolean; status: number; json: () => Promise<unknown> };

function respuesta(cuerpo: unknown, status = 200): Respuesta {
  return { ok: status >= 200 && status < 300, status, json: async () => cuerpo };
}

type Foto = {
  /** Filas de la lectura ancha (`A:AD`), cabecera incluida. */
  ancha: string[][];
  /** Columna del `ID` (`A:A`), cabecera incluida, para la lectura dirigida. */
  columnaId: string[][];
  /** ¿La lectura dirigida trae también la fila completa (`A{n}:AD{n}`)? */
  filaDirigida: string[][] | null;
};

/**
 * Doble de red de Sheets: cada lectura ancha devuelve la foto de su turno (así
 * se simula «la fila se escribió DESPUÉS de la primera lectura»), y la lectura
 * dirigida devuelve la suya. Cuenta las lecturas pedidas.
 */
function dobleHoja(fotos: Foto[], { fallaLaAncha = false } = {}) {
  const lecturas: string[] = [];
  let anchas = 0;
  const fetchFn = vi.fn(async (url: string) => {
    if (String(url).includes("oauth2.googleapis.com")) {
      return respuesta({ access_token: "token-de-prueba" });
    }
    const crudo = String(url);
    const marca = "/values/";
    const posicion = crudo.indexOf(marca);
    const rango = decodeURIComponent(crudo.slice(posicion + marca.length).split("?")[0]);
    lecturas.push(rango);
    const foto = fotos[Math.min(anchas, fotos.length - 1)];
    if (fallaLaAncha && rango.endsWith("A:AD")) return respuesta({ error: "boom" }, 500);
    if (rango.endsWith("A:AD")) {
      anchas += 1;
      return respuesta({ values: foto.ancha });
    }
    if (rango.endsWith(":A") || rango.endsWith(":B") || rango.endsWith(":C")) {
      return respuesta({ values: foto.columnaId });
    }
    return respuesta(foto.filaDirigida ? { values: foto.filaDirigida } : {});
  });
  return { fetchFn, lecturas, anchas: () => anchas };
}

/** La primera lectura NO trae la fila; a partir de la cuarta sí. */
function fotosConFilaTardia(): Foto[] {
  const sinFila = { ancha: [CABECERA], columnaId: [["ID"]], filaDirigida: null };
  const conFila = {
    ancha: [CABECERA, FILA],
    columnaId: [["ID"], ["kp-1"]],
    filaDirigida: [FILA],
  };
  return [sinFila, sinFila, sinFila, conFila];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("la comprobación de la fila relee la hoja, no una foto vieja", () => {
  it("una fila escrita después de la primera lectura se encuentra igual", async () => {
    const doble = dobleHoja(fotosConFilaTardia());
    vi.stubGlobal("fetch", doble.fetchFn);

    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-1",
      telefono: "600629462",
    });

    expect(resultado.estado).toBe("encontrada");
    expect(resultado.fila).toBe(2);
    expect(resultado.por).toBe("lead_id");
    // Se releyó: la primera lectura no bastó y no se dio por vencida.
    expect(doble.anchas()).toBeGreaterThan(1);
  });

  it("si la lectura ancha viene corta, la fila se busca dirigida por su ID", async () => {
    // La foto ancha nunca trae la fila (llegó corta o vieja); el ID sí está en
    // su columna y la fila se puede leer por su número.
    const fotos: Foto[] = [
      { ancha: [CABECERA], columnaId: [["ID"], ["kp-1"]], filaDirigida: [FILA] },
    ];
    const doble = dobleHoja(fotos);
    vi.stubGlobal("fetch", doble.fetchFn);

    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-1",
      telefono: "600629462",
    });

    expect(resultado.estado).toBe("encontrada");
    expect(resultado.fila).toBe(2);
    expect(resultado.cabecera).toEqual(CABECERA);
    expect(resultado.valores).toEqual(FILA);
  });

  it("una fila con el ID fuera de su columna se reporta corrida, no ausente", async () => {
    // El ID existe pero en la columna B: es el rojo de Lahera (fila corrida).
    const corrida = ["", "kp-1", "moratalaz", "08/12/2026 15:04", "SMOKE QA", "600629462"];
    const doble = dobleHoja([
      { ancha: [CABECERA, corrida], columnaId: [["ID"]], filaDirigida: null },
    ]);
    vi.stubGlobal("fetch", doble.fetchFn);

    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-1",
      telefono: "600629462",
    });

    expect(resultado.estado).toBe("corrida");
    expect(resultado.motivo).toContain("columna B");
  });
});

describe("la comprobación de la fila conserva lo que ya hacía", () => {
  it("la fila que ya está se encuentra con UNA lectura y sin lecturas dirigidas", async () => {
    const doble = dobleHoja([
      { ancha: [CABECERA, FILA], columnaId: [["ID"], ["kp-1"]], filaDirigida: [FILA] },
    ]);
    vi.stubGlobal("fetch", doble.fetchFn);

    const resultado = await verificarFila({ credenciales: CREDENCIALES, hoja: HOJA, leadId: "kp-1" });

    expect(resultado).toMatchObject({ estado: "encontrada", fila: 2, por: "lead_id", cabecera: CABECERA });
    expect(doble.lecturas).toEqual(["'LEADS'!A:AD"]);
  });

  it("sin la fila en la hoja, el rojo dice qué id se buscó", async () => {
    const doble = dobleHoja([
      { ancha: [CABECERA], columnaId: [["ID"]], filaDirigida: null },
    ]);
    vi.stubGlobal("fetch", doble.fetchFn);

    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-9",
      intentos: 2,
      esperaMs: 0,
    });

    expect(resultado.estado).toBe("ausente");
    expect(resultado.motivo).toBe("no hay fila con lead_id kp-9");
  });

  it("una lectura que falla se reporta como no verificable", async () => {
    const doble = dobleHoja(
      [{ ancha: [CABECERA, FILA], columnaId: [["ID"], ["kp-1"]], filaDirigida: [FILA] }],
      { fallaLaAncha: true },
    );
    vi.stubGlobal("fetch", doble.fetchFn);

    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-1",
      intentos: 1,
      esperaMs: 0,
    });

    expect(resultado.estado).toBe("no-verificable");
    expect(resultado.motivo).toBe("Sheets respondió HTTP 500 al leer «LEADS»");
  });

  it("sin credenciales no se verifica y se dice por qué", async () => {
    const resultado = await verificarFila({ credenciales: null, hoja: HOJA, leadId: "kp-1" });
    expect(resultado).toMatchObject({ estado: "no-verificable" });
    expect(String(resultado.motivo)).toContain("GOOGLE_SA_JSON");
  });
});

describe("el veredicto conoce la fila corrida", () => {
  const LANDING = {
    clave: "prueba",
    clinica: "kp-dental",
    ruta: "/prueba",
    host: "prueba.ejemplo",
    formulario: "#formulario",
    campos: [{ sel: '#formulario input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" }],
    espera: "/gracias?lead_ok=1",
    hoja: { id: "hoja-de-prueba", tab: "LEADS", columnaId: "ID" },
  };

  const OBSERVACION = {
    status: 200,
    urlFinal: "https://prueba.ejemplo/gracias?lead_ok=1",
    errores: [],
    excepciones: [],
    peticiones: [
      { url: "https://prueba.ejemplo/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "kp-1" } },
    ],
    pixelEventos: [],
    envio: null,
  };

  it("la fila con el ID fuera de su columna es ROJO con su motivo", () => {
    const evaluacion = evaluarLanding(LANDING, OBSERVACION, {
      hoja: { estado: "corrida", fila: 2, motivo: 'el ID está en la columna B y su columna es «ID»' },
    });
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("columna B");
  });

  it("la fila encontrada sigue diciendo en qué fila de qué hoja está", () => {
    const evaluacion = evaluarLanding(LANDING, OBSERVACION, {
      hoja: { estado: "encontrada", fila: 108, cabecera: CABECERA, valores: FILA },
    });
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.notas.join(" ")).toContain("fila 108 en la hoja «LEADS»");
  });
});

describe("un fallo del recorrido DESPUÉS del alta no excusa de leer la hoja", () => {
  it("con lead_id hay que buscar la fila aunque el recorrido haya fallado", () => {
    const observacion = {
      fallo: "campo no encontrado: input[name=objetivo]",
      peticiones: [{ url: "https://x/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "kp-1" } }],
    };
    expect(motivoSinLecturaDeHoja({ observacion, leadId: "kp-1" })).toBe(null);
  });

  it("sin lead_id y con fallo, el recorrido no llegó a enviar", () => {
    expect(motivoSinLecturaDeHoja({ observacion: { fallo: "sin botón", peticiones: [] }, leadId: null })).toBe(
      "el recorrido no llegó a enviar",
    );
  });

  it("un alta resuelta en memoria no se busca en la hoja", () => {
    const observacion = {
      peticiones: [
        { url: "https://x/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "kp-1", mock: true } },
      ],
    };
    expect(motivoSinLecturaDeHoja({ observacion, leadId: "kp-1" })).toContain("mock");
  });
});

describe("buscaFila · el ID manda en su columna", () => {
  it("encuentra por lead_id en la columna declarada", () => {
    expect(buscaFila([CABECERA, FILA], { leadId: "kp-1", columnaId: "ID" })).toMatchObject({
      estado: "encontrada",
      fila: 2,
      por: "lead_id",
    });
  });

  it("un ID en otra columna es una fila corrida, no un acierto", () => {
    const corrida = ["", "kp-1"];
    const resultado = buscaFila([["ID", "SLUG"], corrida], { leadId: "kp-1", columnaId: "ID" });
    expect(resultado.estado).toBe("corrida");
  });
});

describe("una AUSENCIA de fila tiene que sostenerse, no decidirse con una foto", () => {
  const vacia: Foto = { ancha: [CABECERA], columnaId: [["ID"]], filaDirigida: null };
  const conFila: Foto = { ancha: [CABECERA, FILA], columnaId: [["ID"], ["kp-1"]], filaDirigida: [FILA] };

  it("si la fila aparece en la TERCERA lectura, es rojo (hoy daría verde con una sola)", async () => {
    // El 08-12 el honeypot podía escribir y el arnés decía «no escribió»: esperaba
    // 5 s fijos y leía UNA vez. Aquí la hoja tarda dos lecturas en reflejarlo.
    const { fetchFn, lecturas } = dobleHoja([vacia, vacia, conFila]);
    const resultado = await verificarAusenciaFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-1",
      esperaMs: 0,
      fetchFn,
    });
    expect(resultado.estado).toBe("encontrada");
    expect(lecturas.filter((rango) => rango.endsWith("A:AD"))).toHaveLength(3);
  });

  it("tres lecturas limpias dan ausencia, y se hicieron las tres", async () => {
    const { fetchFn, lecturas } = dobleHoja([vacia]);
    const resultado = await verificarAusenciaFila({
      credenciales: CREDENCIALES,
      hoja: HOJA,
      leadId: "kp-1",
      esperaMs: 0,
      fetchFn,
    });
    expect(resultado.estado).toBe("ausente");
    expect(resultado.lecturas).toBe(3);
    expect(lecturas.filter((rango) => rango.endsWith("A:AD"))).toHaveLength(3);
  });

  it("sin credenciales no inventa veredicto", async () => {
    const resultado = await verificarAusenciaFila({ credenciales: null, hoja: HOJA, leadId: "kp-1" });
    expect(resultado.estado).toBe("no-verificable");
  });
});
