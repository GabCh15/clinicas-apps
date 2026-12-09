import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { clienteMeta } from "../scripts/lib/campana/meta.mjs";
import { ejecutarPlan } from "../scripts/lib/campana/ejecutar.mjs";
import { escribirComprobante, marcaDeFecha } from "../scripts/lib/campana/comprobante.mjs";
import { construirPayload } from "../scripts/lib/campana/payload.mjs";
import { formatearTexto } from "../scripts/lib/campana/texto.mjs";
import { periodo } from "../scripts/lib/campana/nombre.mjs";

/**
 * Ejecución real (T4, S12): el mismo payload del dry-run, ahora creado en Meta.
 *
 * Nada acá llama a la red de verdad: la librería recibe un `buscar` simulado y
 * el CLI apunta a un servidor HTTP local (CAMPANA_API_URL) que imita a la Graph
 * API. El servidor devuelve ids correlativos y también puede rechazar un paso
 * para poder mirar el rollback.
 */
const RAIZ = process.cwd();
const TOKEN = "token-de-prueba-no-se-imprime";

function leerYaml(rel: string): any {
  return parseYaml(readFileSync(join(RAIZ, rel), "utf8"));
}

const ESTANDAR = leerYaml("campaigns/estandar.yaml");
const CONTRATO_GOI = leerYaml("campaigns/clinicas/goi.yaml");
const PLAN_GOI = leerYaml("campaigns/planes/goi-alineadores.yaml");
const PAYLOAD = construirPayload({ plan: PLAN_GOI, estandar: ESTANDAR, contrato: CONTRATO_GOI });

const DIRECCION_CIUDAD_REAL = "Calle Alamillo Alto 4, local 2, Ciudad Real (España)";

/** A qué paso de la ejecución corresponde cada ruta de la API. */
function tipoDeRuta(ruta: string): string {
  if (ruta.endsWith("/advideos")) return "videos";
  if (ruta.endsWith("/campaigns")) return "campanas";
  if (ruta.endsWith("/adsets")) return "conjuntos";
  if (ruta.endsWith("/adcreatives")) return "creativos";
  if (ruta.endsWith("/ads")) return "anuncios";
  return "objeto";
}

const respuestaOk = (cuerpo: any) => ({ ok: true, status: 200, json: async () => cuerpo });
const respuestaError = () => ({
  ok: false,
  status: 400,
  json: async () => ({
    error: { message: "Invalid parameter", code: 100, error_subcode: 33 },
  }),
});

type Llamada = {
  metodo: string;
  tipo: string;
  ruta: string;
  params: Record<string, string>;
  autorizacion: string | null;
  cuerpo: unknown;
};

/** API simulada en memoria: ids correlativos desde 1001 y fallos a pedido. */
function apiFalsa({
  fallarEn,
  fallarAlBorrar,
}: {
  fallarEn?: (tipo: string, params: Record<string, string>) => boolean;
  fallarAlBorrar?: (id: string) => boolean;
} = {}) {
  const llamadas: Llamada[] = [];
  let ultimo = 1000;
  const buscar = async (destino: URL, init: any) => {
    const llamada: Llamada = {
      metodo: init?.method ?? "GET",
      tipo: tipoDeRuta(destino.pathname),
      ruta: destino.pathname,
      params: Object.fromEntries(destino.searchParams),
      autorizacion: init?.headers?.authorization ?? null,
      cuerpo: init?.body,
    };
    // La miniatura del vídeo (GET /<video_id>?fields=picture) no es una fase del
    // alta: se responde sin registrarla para que las secuencias sigan legibles.
    if ((init?.method ?? "GET") === "GET" && /\/[0-9]+$/.test(destino.pathname)) {
      return respuestaOk({ picture: "https://example.test/video-thumb.jpg" });
    }
    llamadas.push(llamada);
    if (llamada.metodo === "DELETE") {
      const id = destino.pathname.split("/").pop() as string;
      return fallarAlBorrar?.(id) ? respuestaError() : respuestaOk({ success: true });
    }
    if (fallarEn?.(llamada.tipo, llamada.params)) return respuestaError();
    ultimo += 1;
    return respuestaOk({ id: String(ultimo) });
  };
  return { buscar, llamadas };
}

const orden = (llamadas: Llamada[]) => llamadas.map((l) => `${l.metodo} ${l.tipo}`);
const idsBorrados = (llamadas: Llamada[]) =>
  llamadas.filter((l) => l.metodo === "DELETE").map((l) => l.ruta.split("/").pop());

async function ejecutar(opciones: Parameters<typeof apiFalsa>[0] = {}, payload: any = PAYLOAD) {
  const api = apiFalsa(opciones);
  const cliente = clienteMeta({ token: TOKEN, buscar: api.buscar });
  const resultado = await ejecutarPlan({ payload, cliente });
  return { ...api, resultado };
}

describe("ejecución real · orden y estado (S12)", () => {
  it("crea campaña → conjuntos → creativos → anuncios, en ese orden", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    expect(orden(llamadas)).toEqual([
      "POST campanas",
      "POST conjuntos",
      "POST conjuntos",
      "POST creativos",
      "POST creativos",
      "POST anuncios",
      "POST anuncios",
    ]);
  });

  it("crea todo en PAUSED, también conjuntos y anuncios", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    const deTipo = (tipo: string) => llamadas.filter((l) => l.tipo === tipo);
    expect(deTipo("campanas")[0].params.status).toBe("PAUSED");
    for (const conjunto of deTipo("conjuntos")) expect(conjunto.params.status).toBe("PAUSED");
    for (const anuncio of deTipo("anuncios")) expect(anuncio.params.status).toBe("PAUSED");
  });

  it("encadena los ids: cada conjunto a la campaña y cada anuncio a su conjunto", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    const campana = llamadas.find((l) => l.tipo === "campanas")!;
    const conjuntos = llamadas.filter((l) => l.tipo === "conjuntos");
    const anuncios = llamadas.filter((l) => l.tipo === "anuncios");
    expect(resultado.ids.campana).toBe("1001");
    expect(conjuntos.map((c) => c.params.campaign_id)).toEqual(["1001", "1001"]);
    expect(resultado.ids.conjuntos.map((c: any) => c.id)).toEqual(["1002", "1003"]);
    expect(anuncios.map((a) => a.params.adset_id)).toEqual(["1002", "1003"]);
    expect(campana.params.name).toBe(PAYLOAD.campana.nombre);
  });

  it("manda el targeting y el promoted_object del payload en seco, sin reinterpretarlo (S14)", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    const conjuntos = llamadas.filter((l) => l.tipo === "conjuntos");
    PAYLOAD.conjuntos.forEach((conjunto: any, i: number) => {
      expect(JSON.parse(conjuntos[i].params.targeting)).toEqual(conjunto.targeting);
      expect(JSON.parse(conjuntos[i].params.promoted_object)).toEqual(conjunto.promoted_object);
      expect(conjuntos[i].params.daily_budget).toBe(String(conjunto.daily_budget));
      expect(conjuntos[i].params.optimization_goal).toBe(conjunto.optimization_goal);
      expect(conjuntos[i].params.billing_event).toBe(conjunto.billing_event);
    });
  });

  it("el creativo usa el video_id real del plan, el link y los url_tags del estándar (S6)", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    const creativos = llamadas.filter((l) => l.tipo === "creativos");
    PAYLOAD.conjuntos.forEach((conjunto: any, i: number) => {
      const anuncio = conjunto.anuncios[0];
      const spec = JSON.parse(creativos[i].params.object_story_spec);
      expect(spec).toEqual({
        page_id: anuncio.creative.page_id,
        video_data: {
          video_id: anuncio.video_id,
          image_url: "https://example.test/video-thumb.jpg",
          title: anuncio.titulo,
          message: anuncio.texto_principal,
          call_to_action: {
            type: anuncio.creative.call_to_action_type,
            value: { link: anuncio.creative.link },
          },
        },
      });
      expect(creativos[i].params.url_tags).toBe(anuncio.creative.url_tags);
    });
  });

  it("el nombre derivado es el que se crea en Meta: campaña y conjuntos (S17)", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    const enLaApi = llamadas.find((l) => l.tipo === "campanas")!.params.name;
    expect(enLaApi).toBe(`GOI | ALINEADORES | ABO 15 | LANDING | ${periodo()}`);
    expect(llamadas.filter((l) => l.tipo === "conjuntos").map((l) => l.params.name)).toEqual([
      "GOI | ALINEADORES | 01",
      "GOI | ALINEADORES | 02",
    ]);
    expect(llamadas.filter((l) => l.tipo === "anuncios").map((l) => l.params.name)).toEqual([
      "GOI | ALINEADORES | 01 · alineadores-invisibles",
      "GOI | ALINEADORES | 02 · dientes-sin-brackets",
    ]);
  });

  it("el creativo lleva el título y el texto principal del plan: el anuncio no sale mudo (S16)", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    const creativos = llamadas.filter((l) => l.tipo === "creativos");
    const anuncios = PLAN_GOI.conjuntos.map((conjunto: any) => conjunto.anuncios[0]);
    creativos.forEach((llamada, i) => {
      const spec = JSON.parse(llamada.params.object_story_spec);
      expect(spec.video_data.title).toBe(anuncios[i].titulo);
      expect(spec.video_data.message).toBe(anuncios[i].texto_principal);
      // S8 · la dirección de la sede del plan cierra el texto.
      expect(spec.video_data.message.endsWith(DIRECCION_CIUDAD_REAL)).toBe(true);
    });
  });

  it("el token viaja en la cabecera y nunca en la URL ni en el resultado", async () => {
    const { llamadas, resultado } = await ejecutar();
    expect(resultado.ok).toBe(true);
    for (const llamada of llamadas) {
      expect(llamada.autorizacion).toBe(`Bearer ${TOKEN}`);
      expect(JSON.stringify(llamada.params)).not.toContain(TOKEN);
      expect(llamada.ruta).not.toContain(TOKEN);
    }
    expect(JSON.stringify(resultado)).not.toContain(TOKEN);
  });
});

describe("atomicidad (S12): o la campaña entera o nada", () => {
  it("si falla el creativo, borra los conjuntos y la campaña en orden inverso", async () => {
    const { llamadas, resultado } = await ejecutar({
      fallarEn: (tipo) => tipo === "creativos",
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.error.message).toContain("Invalid parameter");
    // Se creó: campaña (1001) y dos conjuntos (1002, 1003).
    expect(resultado.creado.map((c: any) => `${c.tipo} ${c.id}`)).toEqual([
      "campaña 1001",
      "conjunto 1002",
      "conjunto 1003",
    ]);
    // Se borra en el orden inverso exacto al de creación.
    expect(idsBorrados(llamadas)).toEqual(["1003", "1002", "1001"]);
    expect(orden(llamadas).slice(-3)).toEqual(["DELETE objeto", "DELETE objeto", "DELETE objeto"]);
    expect(resultado.borrado.map((c: any) => `${c.tipo} ${c.id}`)).toEqual([
      "conjunto 1003",
      "conjunto 1002",
      "campaña 1001",
    ]);
    expect(resultado.fallos).toEqual([]);
  });

  it("si falla un anuncio, borra también los creativos ya creados", async () => {
    // Falla el segundo anuncio: 1001 campaña, 1002/1003 conjuntos,
    // 1004/1005 creativos, 1006 anuncio.
    const { llamadas, resultado } = await ejecutar({
      fallarEn: (tipo, params) => tipo === "anuncios" && params.name.endsWith("dientes-sin-brackets"),
    });
    expect(resultado.ok).toBe(false);
    expect(idsBorrados(llamadas)).toEqual(["1006", "1005", "1004", "1003", "1002", "1001"]);
  });

  it("si falla la campaña no hay nada que borrar", async () => {
    const { llamadas, resultado } = await ejecutar({ fallarEn: (tipo) => tipo === "campanas" });
    expect(resultado.ok).toBe(false);
    expect(resultado.creado).toEqual([]);
    expect(resultado.borrado).toEqual([]);
    expect(idsBorrados(llamadas)).toEqual([]);
  });

  it("un fallo al borrar se reporta con los ids huérfanos y sigue borrando el resto", async () => {
    const { llamadas, resultado } = await ejecutar({
      fallarEn: (tipo) => tipo === "creativos",
      fallarAlBorrar: (id) => id === "1002",
    });
    expect(resultado.ok).toBe(false);
    // Intentó borrar los tres, aunque uno falló.
    expect(idsBorrados(llamadas)).toEqual(["1003", "1002", "1001"]);
    expect(resultado.borrado.map((c: any) => c.id)).toEqual(["1003", "1001"]);
    expect(resultado.fallos).toEqual([
      {
        tipo: "conjunto",
        id: "1002",
        etiqueta: PAYLOAD.conjuntos[0].nombre,
        mensaje: "Invalid parameter (code 100, subcode 33)",
      },
    ]);
  });

  it("no inventa ids cuando la API no los devuelve: lo trata como paso fallido", async () => {
    const cliente = clienteMeta({
      token: TOKEN,
      buscar: async (destino: URL, init: any) =>
        init?.method === "DELETE" ? respuestaOk({ success: true }) : respuestaOk({}),
    });
    const resultado = await ejecutarPlan({ payload: PAYLOAD, cliente });
    expect(resultado.ok).toBe(false);
    expect(resultado.error.message).toContain("no devolvió id");
  });

  it("reporta el detalle que da Meta cuando rechaza un valor (S14: se reporta, no se reinterpreta)", async () => {
    const cliente = clienteMeta({
      token: TOKEN,
      buscar: async () => ({
        ok: false,
        status: 400,
        json: async () => ({
          error: {
            message: "Invalid parameter",
            code: 100,
            error_subcode: 4834011,
            error_user_title: 'Debes indicar "True" o "False" en el campo is_adset_budget_sharing_enabled',
            error_user_msg: "Debes indicar True o False si no estás usando el presupuesto de la campaña.",
          },
        }),
      }),
    });
    const resultado = await ejecutarPlan({ payload: PAYLOAD, cliente });
    expect(resultado.ok).toBe(false);
    expect(resultado.error.message).toContain("is_adset_budget_sharing_enabled");
    expect(resultado.error.message).toContain("subcode 4834011");
  });
});

describe("vídeos: la subida entra en la atomicidad (S12)", () => {
  const temporales: string[] = [];
  afterEach(() => {
    while (temporales.length > 0) rmSync(temporales.pop()!, { recursive: true, force: true });
  });

  /** Un archivo de vídeo de mentira: acá sólo importa que exista y se lea. */
  function videoDeMentira(): string {
    const carpeta = mkdtempSync(join(tmpdir(), "campana-video-"));
    temporales.push(carpeta);
    const ruta = join(carpeta, "gl6.mp4");
    writeFileSync(ruta, "no-es-un-video-de-verdad");
    return ruta;
  }

  function planConArchivo(ruta: string) {
    const plan = {
      version: 1,
      clinica: "goi",
      sede: "ciudad-real",
      landing: "/alineadores",
      estructura: "ABO",
      presupuesto_conjunto: { tipo: "diario", importe: 15, moneda: "EUR" },
      conjuntos: [
        {
          geolocalizacion: {
            tipo: "ciudad",
            clave: "680130",
            nombre: "Ciudad Real",
            pais: "ES",
            radio_millas: 19,
          },
          anuncios: [
            {
              video: "GL_6",
              video_archivo: ruta,
              angulo: "alineadores-invisibles",
              titulo: "Alineadores invisibles en Ciudad Real",
              texto_principal: `Corrige tu sonrisa sin que nadie lo note. ${DIRECCION_CIUDAD_REAL}`,
            },
          ],
        },
      ],
    };
    return construirPayload({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI });
  }

  it("con video_archivo sube el vídeo primero y usa el id devuelto en el creativo", async () => {
    const ruta = videoDeMentira();
    const payload = planConArchivo(ruta);
    const { llamadas, resultado } = await ejecutar({}, payload);
    expect(resultado.ok).toBe(true);
    // El vídeo va antes que la campaña: si no se sube, no se crea nada.
    expect(orden(llamadas)).toEqual([
      "POST videos",
      "POST campanas",
      "POST conjuntos",
      "POST creativos",
      "POST anuncios",
    ]);
    const subida = llamadas[0];
    expect(subida.cuerpo).toBeInstanceOf(FormData);
    const formulario = subida.cuerpo as FormData;
    expect(formulario.get("name")).toBe("GL_6");
    expect((formulario.get("source") as File).name).toBe("gl6.mp4");
    const spec = JSON.parse(llamadas.find((l) => l.tipo === "creativos")!.params.object_story_spec);
    expect(spec.video_data.video_id).toBe("1001");
    expect(resultado.ids.conjuntos[0].videos).toEqual(["1001"]);
  });

  it("si un paso posterior falla, el vídeo subido también se borra y se reporta", async () => {
    const payload = planConArchivo(videoDeMentira());
    const { llamadas, resultado } = await ejecutar({ fallarEn: (tipo) => tipo === "creativos" }, payload);
    expect(resultado.ok).toBe(false);
    // Creación: vídeo 1001, campaña 1002, conjunto 1003. Rollback al revés.
    expect(resultado.creado.map((c: any) => `${c.tipo} ${c.id}`)).toEqual([
      "vídeo 1001",
      "campaña 1002",
      "conjunto 1003",
    ]);
    expect(idsBorrados(llamadas)).toEqual(["1003", "1002", "1001"]);
    expect(resultado.borrado.map((c: any) => c.tipo)).toEqual(["conjunto", "campaña", "vídeo"]);
  });

  it("un fallo al borrar el vídeo subido se reporta con su id huérfano", async () => {
    const payload = planConArchivo(videoDeMentira());
    const { resultado } = await ejecutar(
      { fallarEn: (tipo) => tipo === "campanas", fallarAlBorrar: (id) => id === "1001" },
      payload,
    );
    expect(resultado.ok).toBe(false);
    expect(resultado.fallos).toEqual([
      {
        tipo: "vídeo",
        id: "1001",
        etiqueta: payload.conjuntos[0].anuncios[0].video_archivo,
        mensaje: "Invalid parameter (code 100, subcode 33)",
      },
    ]);
  });

  it("el comprobante guarda el id que devolvió la subida", async () => {
    const ruta = videoDeMentira();
    const destino = mkdtempSync(join(tmpdir(), "campana-creados-"));
    temporales.push(destino);
    const payload = planConArchivo(ruta);
    const { resultado } = await ejecutar({}, payload);
    const { ruta: archivo } = escribirComprobante({
      carpeta: destino,
      plan: "campaigns/planes/goi-alineadores.yaml",
      payload,
      ids: resultado.ids,
      fecha: new Date(2026, 1, 14, 18, 30),
    });
    const comprobante = parseYaml(readFileSync(archivo, "utf8"));
    expect(comprobante.conjuntos[0].anuncios[0]).toMatchObject({
      video: "GL_6",
      video_id: "1001",
      video_archivo: ruta,
      creativo: "1004",
      anuncio: "1005",
    });
    // S17 · el comprobante guarda el nombre resuelto, no el del plan.
    expect(comprobante.campana.nombre).toBe(`GOI | ALINEADORES | ABO 15 | LANDING | ${periodo()}`);
    expect(comprobante.conjuntos[0].nombre).toBe("GOI | ALINEADORES | 01");
  });

  it("en seco el vídeo por archivo no toca la red y se marca pendiente de subir", () => {
    const payload = planConArchivo("videos/gl6.mp4");
    expect(payload.conjuntos[0].anuncios[0]).not.toHaveProperty("video_id");
    expect(payload.conjuntos[0].anuncios[0].video_archivo).toBe("videos/gl6.mp4");
    const texto = formatearTexto(payload);
    expect(texto).toContain("videos/gl6.mp4");
    expect(texto).toContain("pendiente de subir");
  });
});

describe("comprobante de la ejecución", () => {
  const carpeta = () => mkdtempSync(join(tmpdir(), "campana-creados-"));

  it("nombra el archivo <slug>-<AAAAMMDD-HHMM>.yaml", () => {
    expect(marcaDeFecha(new Date(2026, 1, 14, 18, 30))).toBe("20260214-1830");
    expect(marcaDeFecha(new Date(2026, 11, 1, 9, 5))).toBe("20261201-0905");
  });

  it("escribe los ids devueltos, el plan de origen y la fecha, sin secretos", async () => {
    const destino = carpeta();
    try {
      const { resultado } = await ejecutar();
      expect(resultado.ok).toBe(true);
      const fecha = new Date(2026, 1, 14, 18, 30);
      const { ruta, documento } = escribirComprobante({
        carpeta: destino,
        plan: "campaigns/planes/goi-alineadores.yaml",
        payload: PAYLOAD,
        ids: resultado.ids,
        fecha,
      });
      expect(ruta).toBe(join(destino, "goi-alineadores-20260214-1830.yaml"));
      const enDisco = parseYaml(readFileSync(ruta, "utf8"));
      expect(enDisco).toEqual({
        version: 1,
        fecha: fecha.toISOString(),
        plan: "campaigns/planes/goi-alineadores.yaml",
        cuenta: PAYLOAD.cuenta,
        clinica: "goi",
        campana: { nombre: PAYLOAD.campana.nombre, id: "1001" },
        conjuntos: PAYLOAD.conjuntos.map((conjunto: any, i: number) => ({
          nombre: conjunto.nombre,
          id: resultado.ids.conjuntos[i].id,
          anuncios: conjunto.anuncios.map((anuncio: any, j: number) => ({
            nombre: anuncio.nombre,
            angulo: anuncio.angulo,
            video: anuncio.video,
            video_id: anuncio.video_id,
            creativo: resultado.ids.conjuntos[i].creativos[j],
            anuncio: resultado.ids.conjuntos[i].anuncios[j],
          })),
        })),
      });
      expect(enDisco).toEqual(documento);
      const crudo = readFileSync(ruta, "utf8");
      expect(crudo).not.toContain(TOKEN);
      expect(crudo).not.toMatch(/access_token/);
    } finally {
      rmSync(destino, { recursive: true, force: true });
    }
  });
});

describe("CLI · --execute contra una API simulada", () => {
  const temporales: string[] = [];
  const servidores: Server[] = [];

  afterEach(() => {
    while (servidores.length > 0) servidores.pop()!.close();
    while (temporales.length > 0) rmSync(temporales.pop()!, { recursive: true, force: true });
  });

  /** Servidor local que imita la Graph API y registra lo que recibe. */
  async function apiLocal(
    opciones: {
      fallarEn?: (metodo: string, tipo: string) => boolean;
      fallarAlBorrar?: (id: string) => boolean;
    } = {},
  ) {
    const peticiones: Llamada[] = [];
    let ultimo = 1000;
    const servidor = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if ((req.method ?? "GET") === "GET" && /\/[0-9]+$/.test(url.pathname)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ picture: "https://example.test/video-thumb.jpg" }));
        return;
      }
      const tipo = tipoDeRuta(url.pathname);
      const id = url.pathname.split("/").pop() as string;
      peticiones.push({
        metodo: req.method ?? "GET",
        tipo,
        ruta: url.pathname,
        params: Object.fromEntries(url.searchParams),
        autorizacion: req.headers.authorization ?? null,
        cuerpo: null,
      });
      // El cuerpo (multipart de un vídeo) se consume antes de responder.
      req.on("data", () => {});
      req.on("end", () => {
        const falla =
          opciones.fallarEn?.(req.method ?? "GET", tipo) ||
          (req.method === "DELETE" && opciones.fallarAlBorrar?.(id));
        if (falla) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Invalid parameter", code: 100, error_subcode: 33 } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(req.method === "DELETE" ? { success: true } : { id: String(++ultimo) }));
      });
    });
    servidores.push(servidor);
    await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
    const { port } = servidor.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}`, peticiones };
  }

  function comprobantes() {
    const destino = mkdtempSync(join(tmpdir(), "campana-creados-"));
    temporales.push(destino);
    return destino;
  }

  /**
   * El servidor simulado vive en este proceso: hay que esperar al hijo sin
   * bloquear el bucle de eventos, o no contesta nunca.
   */
  function correr(
    args: string[],
    entorno: Record<string, string | undefined>,
  ): Promise<{ estado: number | null; stdout: string; stderr: string }> {
    return new Promise((listo) => {
      const hijo = spawn(process.execPath, ["scripts/campana.mjs", ...args], {
        cwd: RAIZ,
        env: { ...process.env, ...entorno },
      });
      let stdout = "";
      let stderr = "";
      hijo.stdout.setEncoding("utf8").on("data", (trozo) => (stdout += trozo));
      hijo.stderr.setEncoding("utf8").on("data", (trozo) => (stderr += trozo));
      hijo.on("close", (estado) => listo({ estado, stdout, stderr }));
    });
  }

  it("crea todo, imprime los ids y deja el comprobante", async () => {
    const api = await apiLocal();
    const destino = comprobantes();
    const { estado, stdout, stderr } = await correr(
      ["campaigns/planes/goi-alineadores.yaml", "--execute"],
      { META_ACCESS_TOKEN: TOKEN, CAMPANA_API_URL: api.url, CAMPANA_COMPROBANTES: destino },
    );
    expect(stderr).toBe("");
    expect(estado).toBe(0);
    expect(stdout).toContain(PAYLOAD.campana.nombre);
    expect(stdout).toContain("1001");
    expect(stdout).toContain("PAUSED");
    expect(stdout).not.toContain(TOKEN);
    const archivos = readdirSync(destino);
    expect(archivos).toHaveLength(1);
    expect(archivos[0]).toMatch(/^goi-alineadores-\d{8}-\d{4}\.yaml$/);
    const comprobante = parseYaml(readFileSync(join(destino, archivos[0]), "utf8"));
    expect(comprobante.campana.id).toBe("1001");
    expect(comprobante.plan).toBe("campaigns/planes/goi-alineadores.yaml");
    expect(comprobante.conjuntos.map((c: any) => c.id)).toEqual(["1002", "1003"]);
    // Y la API recibió el token en la cabecera, no en la URL.
    expect(api.peticiones.every((p) => p.autorizacion === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.stringify(api.peticiones.map((p) => p.params))).not.toContain(TOKEN);
  });

  it("si la API rechaza el creativo, sale con 3, cuenta qué se creó y qué se borró y no deja comprobante", async () => {
    const api = await apiLocal({ fallarEn: (metodo, tipo) => metodo === "POST" && tipo === "creativos" });
    const destino = comprobantes();
    const { estado, stdout, stderr } = await correr(
      ["campaigns/planes/goi-alineadores.yaml", "--execute"],
      { META_ACCESS_TOKEN: TOKEN, CAMPANA_API_URL: api.url, CAMPANA_COMPROBANTES: destino },
    );
    expect(estado).toBe(3);
    expect(stderr).toContain("Invalid parameter");
    expect(stderr).toContain("se borró");
    expect(stdout).not.toContain(TOKEN);
    expect(stderr).not.toContain(TOKEN);
    expect(readdirSync(destino)).toEqual([]);
    // La campaña y los dos conjuntos se borraron: nada quedó en la cuenta.
    expect(
      api.peticiones.filter((p) => p.metodo === "DELETE").map((p) => p.ruta.split("/").pop()),
    ).toEqual(["1003", "1002", "1001"]);
  });

  it("si el rollback deja huérfanos, sale con 4 y nombra los ids", async () => {
    const api = await apiLocal({
      fallarEn: (metodo, tipo) => metodo === "POST" && tipo === "creativos",
      fallarAlBorrar: (id) => id === "1002",
    });
    const destino = comprobantes();
    const { estado, stderr } = await correr(
      ["campaigns/planes/goi-alineadores.yaml", "--execute"],
      { META_ACCESS_TOKEN: TOKEN, CAMPANA_API_URL: api.url, CAMPANA_COMPROBANTES: destino },
    );
    expect(estado).toBe(4);
    expect(stderr).toContain("ERROR GRAVE");
    expect(stderr).toContain("1002");
  });

  it("con un plan que sube el vídeo, crea el vídeo primero y lo guarda en el comprobante", async () => {
    const api = await apiLocal();
    const destino = comprobantes();
    const carpetaVideo = mkdtempSync(join(tmpdir(), "campana-video-"));
    temporales.push(carpetaVideo);
    const archivo = join(carpetaVideo, "gl6.mp4");
    writeFileSync(archivo, "no-es-un-video-de-verdad");
    const plan = {
      version: 1,
      clinica: "goi",
      sede: "ciudad-real",
      landing: "/alineadores",
      estructura: "ABO",
      presupuesto_conjunto: { tipo: "diario", importe: 15, moneda: "EUR" },
      conjuntos: [
        {
          geolocalizacion: {
            tipo: "ciudad",
            clave: "680130",
            nombre: "Ciudad Real",
            pais: "ES",
            radio_millas: 19,
          },
          anuncios: [
            {
              video: "GL_6",
              video_archivo: archivo,
              angulo: "alineadores-invisibles",
              titulo: "Alineadores invisibles en Ciudad Real",
              texto_principal: `Corrige tu sonrisa sin que nadie lo note. ${DIRECCION_CIUDAD_REAL}`,
            },
          ],
        },
      ],
    };
    const rutaPlan = join(carpetaVideo, "plan-subida.yaml");
    writeFileSync(rutaPlan, JSON.stringify(plan), "utf8");
    const { estado, stdout } = await correr([rutaPlan, "--execute"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: api.url,
      CAMPANA_COMPROBANTES: destino,
    });
    expect(estado).toBe(0);
    expect(api.peticiones.map((p) => p.tipo)).toEqual([
      "videos",
      "campanas",
      "conjuntos",
      "creativos",
      "anuncios",
    ]);
    expect(stdout).toContain("VÍDEO");
    const comprobante = parseYaml(readFileSync(join(destino, readdirSync(destino)[0]), "utf8"));
    expect(comprobante.conjuntos[0].anuncios[0]).toMatchObject({ video_id: "1001", video_archivo: archivo });
  });

  it("sin META_ACCESS_TOKEN sale con 2, lo nombra y no toca la red", async () => {
    const api = await apiLocal();
    const destino = comprobantes();
    const { estado, stderr } = await correr(["campaigns/planes/goi-alineadores.yaml", "--execute"], {
      META_ACCESS_TOKEN: undefined,
      CAMPANA_API_URL: api.url,
      CAMPANA_COMPROBANTES: destino,
    });
    expect(estado).toBe(2);
    expect(stderr).toContain("META_ACCESS_TOKEN");
    expect(api.peticiones).toEqual([]);
    expect(readdirSync(destino)).toEqual([]);
  });

  it("un plan sin video_id ni video_archivo no se ejecuta: sale con 1 y no toca la red", async () => {
    const api = await apiLocal();
    const destino = comprobantes();
    const { estado, stdout, stderr } = await correr(["campaigns/planes/kp-moratalaz.yaml", "--execute"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: api.url,
      CAMPANA_COMPROBANTES: destino,
    });
    expect(estado).toBe(1);
    expect(stderr).toContain("[ANUNCIO_SIN_VIDEO_ID]");
    expect(stdout).toBe("");
    expect(api.peticiones).toEqual([]);
  });

  it("un video_archivo que no existe no se ejecuta: sale con 1 y no toca la red", async () => {
    const api = await apiLocal();
    const destino = comprobantes();
    const carpetaVideo = mkdtempSync(join(tmpdir(), "campana-video-"));
    temporales.push(carpetaVideo);
    const plan = {
      version: 1,
      clinica: "goi",
      sede: "ciudad-real",
      landing: "/alineadores",
      estructura: "ABO",
      presupuesto_conjunto: { tipo: "diario", importe: 15, moneda: "EUR" },
      conjuntos: [
        {
          geolocalizacion: {
            tipo: "ciudad",
            clave: "680130",
            nombre: "Ciudad Real",
            pais: "ES",
            radio_millas: 19,
          },
          anuncios: [
            {
              video: "GL_6",
              video_archivo: join(carpetaVideo, "no-existe.mp4"),
              angulo: "a",
              titulo: "Alineadores en Ciudad Real",
              texto_principal: `Alineadores a medida. ${DIRECCION_CIUDAD_REAL}`,
            },
          ],
        },
      ],
    };
    const rutaPlan = join(carpetaVideo, "plan-sin-archivo.yaml");
    writeFileSync(rutaPlan, JSON.stringify(plan), "utf8");
    const { estado, stderr } = await correr([rutaPlan, "--execute"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: api.url,
      CAMPANA_COMPROBANTES: destino,
    });
    expect(estado).toBe(1);
    expect(stderr).toContain("[VIDEO_ARCHIVO_INEXISTENTE]");
    expect(api.peticiones).toEqual([]);
  });

  it("un plan sin texto principal no se ejecuta: sale con 1 y no toca la red (S16)", async () => {
    const api = await apiLocal();
    const destino = comprobantes();
    const carpetaPlan = mkdtempSync(join(tmpdir(), "campana-plan-"));
    temporales.push(carpetaPlan);
    const plan = structuredClone(PLAN_GOI);
    delete plan.conjuntos[1].anuncios[0].texto_principal;
    const rutaPlan = join(carpetaPlan, "plan-sin-texto.yaml");
    writeFileSync(rutaPlan, JSON.stringify(plan), "utf8");
    const { estado, stdout, stderr } = await correr([rutaPlan, "--execute"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: api.url,
      CAMPANA_COMPROBANTES: destino,
    });
    expect(estado).toBe(1);
    expect(stderr).toContain("[ANUNCIO_SIN_TEXTO]");
    expect(stderr).toContain("conjuntos[1].anuncios[0].texto_principal");
    expect(stdout).toBe("");
    expect(api.peticiones).toEqual([]);
    expect(readdirSync(destino)).toEqual([]);
  });

  it("--dry-run sigue funcionando sin token y no escribe nada", async () => {
    const destino = comprobantes();
    const { estado, stdout } = await correr(["campaigns/planes/goi-alineadores.yaml", "--dry-run"], {
      META_ACCESS_TOKEN: undefined,
      CAMPANA_COMPROBANTES: destino,
    });
    expect(estado).toBe(0);
    expect(stdout).toContain("1687598476101205");
    expect(readdirSync(destino)).toEqual([]);
  });

  it("--dry-run y --execute juntos son un error de uso", async () => {
    const destino = comprobantes();
    const { estado, stderr } = await correr(
      ["campaigns/planes/goi-alineadores.yaml", "--dry-run", "--execute"],
      { META_ACCESS_TOKEN: TOKEN, CAMPANA_COMPROBANTES: destino },
    );
    expect(estado).toBe(2);
    expect(stderr).toContain("--dry-run");
    expect(readdirSync(destino)).toEqual([]);
  });
});
