/**
 * La limpieza gasta MENOS PETICIONES y un 429 no tumba el run.
 *
 * Motivo real: el smoke de producción pasaba 41/41 y el run se ponía rojo en el
 * paso siguiente, `smoke:limpiar`, con `Sheets respondió HTTP 429 al leer
 * «LEADS»`. La limpieza corre justo después del smoke completo (que ya gastó
 * cuota) y volvía a leer cada pestaña entera, más una lectura POR FILA antes de
 * borrar. La cuota de Sheets son peticiones por minuto y usuario, no celdas: lo
 * que ahorra cuota es juntar rangos en un `batchGet`, no leer menos celdas.
 *
 * Lo que se mide aquí, con un doble de red:
 * - que cada libro se lea en UNA petición (cabecera + filas de LEADS y WHATSAPP),
 * - que las relecturas de las candidatas vayan en bloque, no una por fila,
 * - que la cabecera se lea UNA vez por pestaña,
 * - que un 429 persistente termine en verde con aviso y código 0,
 * - que un 500 o un 403 sigan terminando en rojo.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { main } from "../smoke/limpiar.mjs";
import {
  borrarFilasVerificadas,
  columnasDeCabecera,
  columnasDeCabeceraWhatsApp,
  crearRitmo,
  esCuotaAgotada,
  filasDePrueba,
  filasDePruebaWhatsApp,
} from "../smoke/limpiar-plan.mjs";
import { CuotaAgotadaError } from "../smoke/limpiar-plan.mjs";

/** Credenciales con una clave RSA de verdad: el JWT del token se firma igual. */
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const CREDENCIALES = { client_email: "smoke@ejemplo.test", private_key: privateKey };

const CABECERA_LEADS = ["ID", "SLUG", "FECHA ENTRADA", "NOMBRE", "TELEFONO", "EMAIL"];
const CABECERA_WHATSAPP = ["FECHA", "LANDING", "SLUG", "BOTON", "SECCION"];

/** Hoja de mentira: cabecera + filas, con dos altas de prueba en LEADS. */
const MODELO = {
  LEADS: [
    CABECERA_LEADS,
    ["goi-1", "estetica", "01/12/2026", "Ana Real", "600999111", "ana@example.com"],
    ["goi-2", "estetica", "02/12/2026", "SMOKE QA", "600111222", "smoke@example.com"],
    ["goi-3", "estetica", "02/12/2026", "Luis Real", "600999222", "luis@example.com"],
    ["goi-4", "estetica", "03/12/2026", "SMOKE QA", "600333444", "smoke@example.com"],
    ["goi-5", "estetica", "03/12/2026", "Marta Real", "600999333", "marta@example.com"],
  ],
  WHATSAPP: [
    CABECERA_WHATSAPP,
    ["02/12/2026", "https://goi.publiparadentistas.com/estetica?test=1", "estetica", "whatsapp", "hero"],
    ["02/12/2026", "https://goi.publiparadentistas.com/estetica", "estetica", "whatsapp", "hero"],
  ],
};

type TipoDePeticion = "token" | "metadatos" | "lectura" | "relectura" | "escritura";

type Respuesta = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
};

function respuesta(cuerpo: unknown, status = 200): Respuesta {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => cuerpo,
    text: async () => JSON.stringify(cuerpo),
  };
}

function letraAIndice(letra: string): number {
  let indice = 0;
  for (const caracter of letra) indice = indice * 26 + (caracter.charCodeAt(0) - 64);
  return indice - 1;
}

/** Las filas de un rango A1 del modelo, como las devolvería Sheets. */
function leerDelModelo(rango: string): string[][] {
  const encontrado = /^'([^']+)'!([A-Z]+)(\d+)?:([A-Z]+)(\d+)?$/.exec(rango);
  if (!encontrado) return [];
  const filas = (MODELO as Record<string, string[][]>)[encontrado[1]] ?? [];
  const desdeFila = encontrado[3] ? Number(encontrado[3]) : 1;
  const hastaFila = encontrado[5] ? Number(encontrado[5]) : filas.length;
  const desdeColumna = letraAIndice(encontrado[2]);
  const hastaColumna = letraAIndice(encontrado[4]);
  const salida: string[][] = [];
  for (let fila = desdeFila; fila <= Math.min(hastaFila, filas.length); fila += 1) {
    const celdas = (filas[fila - 1] ?? []).slice(desdeColumna, hastaColumna + 1);
    while (celdas.length > 0 && String(celdas[celdas.length - 1] ?? "").trim() === "") celdas.pop();
    salida.push(celdas);
  }
  while (salida.length > 0 && salida[salida.length - 1].every((celda) => String(celda ?? "").trim() === "")) {
    salida.pop();
  }
  return salida;
}

/** Rangos de la consulta `batchGet` (`ranges=…&ranges=…`). */
function rangosDe(url: string): string[] {
  const consulta = url.slice(url.indexOf("?") + 1);
  return consulta
    .split("&")
    .filter((parte) => parte.startsWith("ranges="))
    .map((parte) => decodeURIComponent(parte.slice("ranges=".length)));
}

/** Un rango suelto de una fila de datos (`'LEADS'!A5:AH5`): es una relectura. */
const esRelectura = (rangos: string[]) =>
  rangos.length > 0 &&
  rangos.every((rango) => {
    const encontrado = /^'[^']+'!A(\d+):[A-Z]+(\d+)$/.exec(rango);
    return encontrado !== null && encontrado[1] === encontrado[2] && Number(encontrado[1]) >= 2;
  });

/**
 * Doble de red de la limpieza: cuenta CADA petición y clasifica qué hace.
 * `falla` devuelve ese estado SIEMPRE (un límite persistente) en ese tipo.
 */
function dobleHoja({ falla }: { falla?: { en: TipoDePeticion; status: number } } = {}) {
  const peticiones: { tipo: TipoDePeticion; url: string; rangos: string[] }[] = [];
  const borradas: string[] = [];
  const fetchFn = async (url: string, init?: { method?: string; body?: string }) => {
    const texto = String(url);
    if (texto.includes("oauth2.googleapis.com")) {
      peticiones.push({ tipo: "token", url: texto, rangos: [] });
      return respuesta({ access_token: "token-de-prueba" });
    }
    let tipo: TipoDePeticion;
    let rangos: string[] = [];
    if (texto.includes(":batchUpdate")) {
      tipo = "escritura";
    } else if (texto.includes("/values:batchGet")) {
      rangos = rangosDe(texto);
      tipo = esRelectura(rangos) ? "relectura" : "lectura";
    } else if (texto.includes("/values/")) {
      tipo = "lectura";
      const marca = "/values/";
      rangos = [decodeURIComponent(texto.slice(texto.indexOf(marca) + marca.length).split("?")[0])];
    } else {
      tipo = "metadatos";
    }
    peticiones.push({ tipo, url: texto, rangos });

    if (falla && falla.en === tipo) return respuesta({ error: { code: falla.status } }, falla.status);

    if (tipo === "metadatos") {
      return respuesta({
        sheets: Object.keys(MODELO).map((title, indice) => ({
          properties: { title, sheetId: 100 + indice, gridProperties: { rowCount: 1000, columnCount: 34 } },
        })),
      });
    }
    if (tipo === "lectura" || tipo === "relectura") {
      return respuesta({ valueRanges: rangos.map((rango) => ({ range: rango, values: leerDelModelo(rango) })) });
    }
    // Escritura: `deleteDimension` de una fila. Se apunta para comprobar el daño.
    const peticion = JSON.parse(String(init?.body ?? "{}"));
    for (const peticionHoja of peticion.requests ?? []) {
      const rango = peticionHoja?.deleteDimension?.range;
      if (!rango) continue;
      const tab = rango.sheetId === 100 ? "LEADS" : "WHATSAPP";
      borradas.push(`${tab}:${rango.startIndex + 1}`);
    }
    return respuesta({});
  };
  return { fetchFn, peticiones, borradas };
}

/** Recoge lo que la limpieza imprimiría. */
function recoger() {
  const lineas: string[] = [];
  return {
    lineas,
    log: (linea: string) => lineas.push(String(linea)),
    error: (linea: string) => lineas.push(String(linea)),
    texto: () => lineas.join("\n"),
  };
}

/** Red sin esperas: la prueba no espera de verdad. */
const redRapida = (fetchFn: unknown) => ({
  fetchFn,
  ritmo: crearRitmo({ intervaloMs: 0 }),
  esperaMs: 0,
  intentos: 3,
});

const contar = (doble: ReturnType<typeof dobleHoja>, tipo: TipoDePeticion) =>
  doble.peticiones.filter((peticion) => peticion.tipo === tipo).length;

describe("la limpieza gasta pocas peticiones", () => {
  it("lee cabecera y filas de las dos pestañas del libro en UNA petición", async () => {
    const doble = dobleHoja();
    const salida = recoger();
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida,
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(0);
    // LEADS + WHATSAPP del mismo libro: cabecera y filas, todo en un batchGet.
    expect(contar(doble, "lectura")).toBe(1);
    const [lectura] = doble.peticiones.filter((peticion) => peticion.tipo === "lectura");
    expect(lectura.rangos).toHaveLength(4);
    // La cabecera, UNA vez por pestaña (y en la misma petición que las filas).
    expect(lectura.rangos.filter((rango) => /!A1:[A-Z]+1$/.test(rango))).toHaveLength(2);
  });

  it("relee las candidatas en bloque: una petición para todo el libro, no una por fila", async () => {
    const doble = dobleHoja();
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida: recoger(),
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(0);
    // Dos candidatas en LEADS (filas 3 y 5) y una en WHATSAPP (fila 2).
    expect(contar(doble, "relectura")).toBe(1);
    const [relectura] = doble.peticiones.filter((peticion) => peticion.tipo === "relectura");
    expect(relectura.rangos).toHaveLength(3);
    // Los rangos cruzan pestañas del mismo libro: la petición es del libro.
    expect(relectura.rangos).toContain("'LEADS'!A3:AH3");
    expect(relectura.rangos).toContain("'WHATSAPP'!A2:AH2");
    // Los borrados siguen siendo una escritura por fila, de abajo arriba.
    expect(doble.borradas).toEqual(["LEADS:5", "LEADS:3", "WHATSAPP:2"]);
    expect(contar(doble, "escritura")).toBe(3);
  });

  it("no pide la pestaña entera ni abre el rango por los dos lados", async () => {
    const doble = dobleHoja();
    await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida: recoger(),
      red: redRapida(doble.fetchFn),
    });

    const todos = doble.peticiones.flatMap((peticion) => peticion.rangos);
    expect(todos.length).toBeGreaterThan(0);
    // Nada de `A:AD` (la pestaña entera) ni rangos abiertos por abajo.
    expect(todos.filter((rango) => /^'[^']+'![A-Z]+:[A-Z]+$/.test(rango))).toEqual([]);
    // Todo acotado: fila de inicio y fila de fin explícitas.
    for (const rango of todos) expect(rango).toMatch(/^'[^']+'![A-Z]+\d+:[A-Z]+\d+$/);
  });

  it("sin filas de prueba sigue gastando una sola lectura por libro", async () => {
    const doble = dobleHoja();
    const leadsOriginal = MODELO.LEADS;
    const whatsappOriginal = MODELO.WHATSAPP;
    MODELO.LEADS = [CABECERA_LEADS, ["goi-1", "estetica", "01/12/2026", "Ana Real", "600999111", ""]];
    MODELO.WHATSAPP = [
      CABECERA_WHATSAPP,
      ["02/12/2026", "https://goi.publiparadentistas.com/estetica", "estetica", "whatsapp", "hero"],
    ];
    try {
      const codigo = await main({
        argv: ["goi-estetica"],
        credenciales: CREDENCIALES,
        salida: recoger(),
        red: redRapida(doble.fetchFn),
      });
      expect(codigo).toBe(0);
      expect(contar(doble, "lectura")).toBe(1);
      expect(contar(doble, "relectura")).toBe(0);
      expect(contar(doble, "escritura")).toBe(0);
    } finally {
      MODELO.LEADS = leadsOriginal;
      MODELO.WHATSAPP = whatsappOriginal;
    }
  });
});

describe("un 429 no es un fallo del despliegue", () => {
  it("si la cuota no afloja, la limpieza termina en verde y lo dice con un número", async () => {
    const doble = dobleHoja({ falla: { en: "relectura", status: 429 } });
    const salida = recoger();
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida,
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(0);
    // Las tres candidatas (2 de LEADS y 1 de WHATSAPP) quedaron sin borrar.
    expect(salida.texto()).toContain("smoke:limpiar · incompleta por cuota: 3 filas sin borrar");
    // Se dice que fue cuota, y se ve el error de verdad (no se tapa).
    expect(salida.texto()).toContain("Sheets respondió HTTP 429");
    expect(salida.texto()).not.toContain("con error: revisa los mensajes");
    // Y no se borró nada: no hay verde que tape un borrado a medias.
    expect(doble.borradas).toEqual([]);
    expect(contar(doble, "escritura")).toBe(0);
  });

  it("si la cuota se acaba leyendo, tampoco tumba el run", async () => {
    const doble = dobleHoja({ falla: { en: "lectura", status: 429 } });
    const salida = recoger();
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida,
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(0);
    expect(salida.texto()).toContain("incompleta por cuota:");
    expect(salida.texto()).toContain("libro(s) sin revisar por cuota");
    expect(doble.borradas).toEqual([]);
  });

  it("un 429 al borrar tampoco deja el paso en rojo", async () => {
    const doble = dobleHoja({ falla: { en: "escritura", status: 429 } });
    const salida = recoger();
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida,
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(0);
    expect(salida.texto()).toContain("filas sin borrar");
  });
});

describe("lo que sí es un fallo sigue fallando", () => {
  it("un 500 al leer deja la limpieza en rojo", async () => {
    const doble = dobleHoja({ falla: { en: "lectura", status: 500 } });
    const salida = recoger();
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida,
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(1);
    expect(salida.texto()).toContain("Sheets respondió HTTP 500");
    expect(salida.texto()).not.toContain("incompleta por cuota");
  });

  it("un 500 al borrar deja la limpieza en rojo", async () => {
    const doble = dobleHoja({ falla: { en: "escritura", status: 500 } });
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida: recoger(),
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(1);
  });

  it("un permiso denegado (403) no se reintenta y se ve enseguida", async () => {
    const doble = dobleHoja({ falla: { en: "lectura", status: 403 } });
    const codigo = await main({
      argv: ["goi-estetica"],
      credenciales: CREDENCIALES,
      salida: recoger(),
      red: redRapida(doble.fetchFn),
    });

    expect(codigo).toBe(1);
    // Sin reintento: una lectura, una respuesta.
    expect(contar(doble, "lectura")).toBe(1);
  });
});

describe("el ritmo entre peticiones", () => {
  it("espacia cada petición el intervalo y un 429 lo dobla, con techo", async () => {
    const esperas: number[] = [];
    let ahora = 0;
    const ritmo = crearRitmo({
      intervaloMs: 100,
      maxMs: 400,
      ahora: () => ahora,
      dormir: async (ms: number) => {
        esperas.push(ms);
        ahora += ms;
      },
    });

    await ritmo.antesDePedir();
    expect(esperas).toEqual([]);
    expect(ritmo.intervalo()).toBe(100);

    ahora += 40; // llegó antes de tiempo: espera lo que falta
    await ritmo.antesDePedir();
    expect(esperas).toEqual([60]);

    ritmo.castigar();
    expect(ritmo.intervalo()).toBe(200);
    ritmo.castigar();
    ritmo.castigar();
    expect(ritmo.intervalo()).toBe(400);
    ritmo.castigar();
    expect(ritmo.intervalo()).toBe(400);

    for (let vez = 0; vez < 20; vez += 1) ritmo.aliviar();
    expect(ritmo.intervalo()).toBe(100);
  });
});

describe("lo que la limpieza ya hacía", () => {
  it("una pestaña vacía no es un error: se dice y se sigue", async () => {
    const doble = dobleHoja();
    const leadsOriginal = MODELO.LEADS;
    const whatsappOriginal = MODELO.WHATSAPP;
    MODELO.LEADS = [];
    MODELO.WHATSAPP = [];
    const salida = recoger();
    try {
      const codigo = await main({
        argv: ["goi-estetica"],
        credenciales: CREDENCIALES,
        salida,
        red: redRapida(doble.fetchFn),
      });
      expect(codigo).toBe(0);
      expect(salida.texto()).toContain("la pestaña está vacía — nada que borrar");
      expect(contar(doble, "escritura")).toBe(0);
    } finally {
      MODELO.LEADS = leadsOriginal;
      MODELO.WHATSAPP = whatsappOriginal;
    }
  });

  it("una cabecera sin NOMBRE sigue parando la limpieza de esa pestaña", async () => {
    const doble = dobleHoja();
    const leadsOriginal = MODELO.LEADS;
    MODELO.LEADS = [["FECHA", "EMAIL"], ["02/12/2026", "smoke@example.com"]];
    const salida = recoger();
    try {
      const codigo = await main({
        argv: ["goi-estetica"],
        credenciales: CREDENCIALES,
        salida,
        red: redRapida(doble.fetchFn),
      });
      expect(codigo).toBe(1);
      expect(salida.texto()).toContain("la cabecera no tiene NOMBRE ni TELEFONO");
      expect(salida.texto()).toContain("no se toca nada");
    } finally {
      MODELO.LEADS = leadsOriginal;
    }
  });

  it("un argumento desconocido sale con código 2 sin tocar la red", async () => {
    const doble = dobleHoja();
    const codigo = await main({ argv: ["--todo"], credenciales: CREDENCIALES, salida: recoger(), red: redRapida(doble.fetchFn) });
    expect(codigo).toBe(2);
    expect(doble.peticiones).toEqual([]);
  });
});

describe("la ventana no descoloca las filas", () => {  it("una pestaña leída desde su fila 2 numera las filas como la hoja", () => {
    const { columnas } = columnasDeCabecera(["FECHA", "NOMBRE", "TELEFONO"]);
    const filas = [[], ["02/12/2026", "SMOKE QA", "600111222"]];
    expect(filasDePrueba(filas, { columnas, filaInicial: 1 }).borrar[0].numeroFila).toBe(2);
    // Si la lectura empezara en la fila 40, el borrado apunta a la 41.
    expect(filasDePrueba(filas, { columnas, filaInicial: 40 }).borrar[0].numeroFila).toBe(41);
  });

  it("en WHATSAPP el desfase se aplica igual", () => {
    const { columnas } = columnasDeCabeceraWhatsApp(["FECHA", "LANDING"]);
    const filas = [[], ["02/12/2026", "https://x.test/a?test=1"]];
    expect(filasDePruebaWhatsApp(filas, { columnas, filaInicial: 7 }).borrar[0].numeroFila).toBe(8);
  });
});

describe("cuota agotada, distinguida del fallo de verdad", () => {
  it("un 429 se reconoce como cuota y un 500 no", () => {
    expect(esCuotaAgotada(new CuotaAgotadaError("Sheets respondió HTTP 429 al leer «LEADS»"))).toBe(true);
    expect(esCuotaAgotada(new Error("Sheets respondió HTTP 500 al leer «LEADS»"))).toBe(false);
    expect(esCuotaAgotada(null)).toBe(false);
  });

  it("borrarFilasVerificadas para en seco con cuota y dice cuántas quedaron", async () => {
    const { columnas } = columnasDeCabecera(["FECHA", "NOMBRE", "TELEFONO"]);
    const resultado = await borrarFilasVerificadas({
      filas: [
        { numeroFila: 2, nombre: "SMOKE QA", telefono: "600111222" },
        { numeroFila: 5, nombre: "SMOKE QA", telefono: "600333444" },
      ],
      columnas,
      leerFila: async () => {
        throw new CuotaAgotadaError("Sheets respondió HTTP 429 al leer «LEADS»");
      },
      borrarRango: async () => {
        throw new Error("no se debería llamar");
      },
    });
    expect(resultado).toEqual({ borradas: 0, saltadas: 0, fallos: 0, cuota: true, pendientes: 2 });
  });
});
