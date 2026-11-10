import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { prepararPlan, rutaParaElPlan, slugDeVideo } from "../scripts/lib/campana/preparar.mjs";
import { formatearPreparacion } from "../scripts/lib/campana/texto.mjs";
import { validarPlan } from "../scripts/lib/campana/validar.mjs";

/**
 * Modo `--preparar` (T10, S19): desde la lista de vídeos del pedido baja los
 * enlaces, transcribe con scripts/transcribir.py, sube los que no tengan
 * `video_id`, propone un ángulo y escribe el plan borrador con los textos
 * vacíos.
 *
 * Nada acá usa la red de verdad ni el transcriptor real: la descarga, la
 * transcripción y el cliente de Meta se inyectan. El CLI se prueba contra un
 * servidor local (CAMPANA_API_URL) y un transcriptor de mentira
 * (CAMPANA_PYTHON / CAMPANA_TRANSCRIPTOR), igual que la ejecución real.
 */
const RAIZ = process.cwd();
const TOKEN = "token-de-prueba-no-se-imprime";

const XOR = 0x5a;
const VIDEO_FALSO = Buffer.from("no-es-un-video-de-verdad").map((byte) => byte ^ XOR);

function leerYaml(rel: string): any {
  return parseYaml(readFileSync(join(RAIZ, rel), "utf8"));
}

const ESTANDAR = leerYaml("campaigns/estandar.yaml");
const CONTRATO_GOI = leerYaml("campaigns/clinicas/goi.yaml");
const CONTRATO_KP = leerYaml("campaigns/clinicas/kp-dental.yaml");

const temporales: string[] = [];
const servidores: Server[] = [];

afterEach(() => {
  while (servidores.length > 0) servidores.pop()!.close();
  while (temporales.length > 0) rmSync(temporales.pop()!, { recursive: true, force: true });
});

function carpeta(prefijo: string): string {
  const destino = mkdtempSync(join(tmpdir(), prefijo));
  temporales.push(destino);
  return destino;
}

function videoLocal(nombre = "gl6.mp4"): string {
  const destino = carpeta("campana-video-");
  const ruta = join(destino, nombre);
  writeFileSync(ruta, VIDEO_FALSO);
  return ruta;
}

/** Pedido de preparación: un plan con anuncios sin textos y sin video_id. */
function pedido(opciones: { archivos?: string[]; urls?: string[]; conTexto?: boolean } = {}): any {
  const archivos = opciones.archivos ?? [];
  const urls = opciones.urls ?? [];
  const anuncios = [
    ...archivos.map((archivo, i) => ({
      video: `GL_${i + 1}`,
      video_archivo: archivo,
      ...(opciones.conTexto
        ? {
            titulo: "Alineadores invisibles en Ciudad Real",
            texto_principal:
              "Corrige tu sonrisa sin que nadie lo note. Calle Alamillo Alto 4, local 2, Ciudad Real (España)",
          }
        : {}),
    })),
    ...urls.map((url, i) => ({ video: `URL_${i + 1}`, video_url: url })),
  ];
  return {
    version: 1,
    clinica: "goi",
    sede: "ciudad-real",
    canal: "LANDING",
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
        anuncios,
      },
    ],
  };
}

/** Cliente de Meta de mentira: ids correlativos y llamadas a la vista. */
function clienteFalso() {
  const subidas: Array<{ archivo: string; nombre: string }> = [];
  let ultimo = 1000;
  return {
    subidas,
    cliente: {
      async subirVideo({ archivo, nombre }: { archivo: string; nombre: string }) {
        subidas.push({ archivo, nombre });
        ultimo += 1;
        return String(ultimo);
      },
    },
  };
}

function preparar(plan: any, extra: any = {}) {
  const trabajo = carpeta("campana-trabajo-");
  const transcripciones = carpeta("campana-transcripciones-");
  const descargas: Array<{ url: string; destino: string }> = [];
  const transcritos: Array<{ video: string; salida: string }> = [];
  const falsa = clienteFalso();
  const promesa = prepararPlan({
    plan,
    estandar: ESTANDAR,
    contrato: CONTRATO_GOI,
    rutaPlan: "campaigns/planes/borrador.yaml",
    carpetaTrabajo: trabajo,
    carpetaTranscripciones: transcripciones,
    cliente: extra.cliente === undefined ? falsa.cliente : extra.cliente,
    descargar: async ({ url, destino }: { url: string; destino: string }) => {
      descargas.push({ url, destino });
      writeFileSync(destino, VIDEO_FALSO);
    },
    transcribir: async ({ video, salida }: { video: string; salida: string }) => {
      transcritos.push({ video, salida });
      if (extra.fallaTranscribir) throw new Error("el transcriptor explotó");
      writeFileSync(salida, "# transcripción falsa\n", "utf8");
    },
    ...extra.inyectado,
  });
  return { promesa, trabajo, transcripciones, descargas, transcritos, falsa };
}

describe("preparar · pedido y borrador", () => {
  it("el pedido sin textos es un plan válido en modo preparar y no en modo normal", () => {
    const plan = pedido({ archivos: [videoLocal()] });
    expect(validarPlan({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI }, { preparar: true })).toEqual(
      [],
    );
    // Sin texto el anuncio saldría mudo: en modo normal es error (S16).
    const codigos = validarPlan({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI }).map(
      (e: any) => e.codigo,
    );
    expect(codigos).toContain("ANUNCIO_SIN_TITULO");
    expect(codigos).toContain("ANUNCIO_SIN_TEXTO");
  });

  it("acepta video_url sólo en modo preparar", () => {
    const plan = pedido({ urls: ["https://example.test/videos/gl6.mp4"] });
    expect(validarPlan({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI }, { preparar: true })).toEqual(
      [],
    );
    const normal = validarPlan({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI }).map(
      (e: any) => e.codigo,
    );
    expect(normal).toContain("CAMPO_DESCONOCIDO");
  });

  it("exige de dónde sale el vídeo de cada anuncio", () => {
    const plan = pedido();
    plan.conjuntos[0].anuncios = [{ video: "GL_6" }];
    const codigos = validarPlan({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI }, { preparar: true }).map(
      (e: any) => e.codigo,
    );
    expect(codigos).toContain("ANUNCIO_SIN_FUENTE");
  });
});

describe("preparar · vídeos locales", () => {
  it("transcribe, sube, guarda el id y deja los textos vacíos", async () => {
    const archivo = videoLocal("gl6.mp4");
    const { promesa, transcritos, transcripciones, falsa } = preparar(pedido({ archivos: [archivo] }));
    const resultado = await promesa;

    // Transcripción: la salida vive junto al plan, con el nombre del vídeo.
    expect(transcritos).toEqual([
      {
        video: archivo,
        salida: join(transcripciones, "borrador.GL_1.transcripcion.txt"),
      },
    ]);
    // Subida: el archivo local y el nombre del anuncio.
    expect(falsa.subidas).toEqual([{ archivo, nombre: "GL_1" }]);

    const anuncio = resultado.documento.conjuntos[0].anuncios[0];
    expect(anuncio).toEqual({
      video: "GL_1",
      video_archivo: archivo,
      video_id: "1001",
      angulo: "gl-1",
      titulo: "",
      texto_principal: "",
    });
    // El borrador conserva el archivo local: hace falta para transcribir de
    // nuevo, aunque el vídeo ya esté subido.
    expect(resultado.subidos).toEqual([{ video: "GL_1", videoId: "1001" }]);
    expect(resultado.rutaPlan).toBe("campaigns/planes/borrador.yaml");
  });

  it("el borrador escrito valida en modo normal una vez puestos los textos", async () => {
    const archivo = videoLocal();
    const { promesa } = preparar(pedido({ archivos: [archivo] }));
    const resultado = await promesa;
    const anuncio = resultado.documento.conjuntos[0].anuncios[0];
    anuncio.titulo = "Alineadores invisibles en Ciudad Real";
    anuncio.texto_principal =
      "Corrige tu sonrisa sin que nadie lo note. Calle Alamillo Alto 4, local 2, Ciudad Real (España)";
    expect(
      validarPlan(
        { plan: resultado.documento, estandar: ESTANDAR, contrato: CONTRATO_GOI },
        { ejecutar: true },
      ),
    ).toEqual([]);
  });

  it("marca en la salida que faltan los textos y no inventa ninguno", async () => {
    const archivo = videoLocal();
    const { promesa } = preparar(pedido({ archivos: [archivo] }));
    const resultado = await promesa;
    expect(resultado.faltanTextos).toEqual([
      "conjuntos[0].anuncios[0].titulo",
      "conjuntos[0].anuncios[0].texto_principal",
    ]);
    const texto = formatearPreparacion({ rutaPlan: resultado.rutaPlan, resultado });
    expect(texto).toContain("FALTAN LOS TEXTOS");
    expect(texto).toContain("1 de 1");
    expect(texto).toContain("borrador.GL_1.transcripcion.txt");
    expect(texto).toContain("gl-1");
  });

  it("no sube dos veces: un anuncio con video_id se deja como está", async () => {
    const plan = pedido({ archivos: [videoLocal()] });
    plan.conjuntos[0].anuncios[0].video_id = "1687598476101205";
    const { promesa, falsa } = preparar(plan, { cliente: null });
    const resultado = await promesa;
    expect(falsa.subidas).toEqual([]);
    expect(resultado.subidos).toEqual([]);
    expect(resultado.documento.conjuntos[0].anuncios[0].video_id).toBe("1687598476101205");
  });

  it("conserva los textos ya escritos y lo reporta", async () => {
    const archivo = videoLocal();
    const { promesa } = preparar(pedido({ archivos: [archivo], conTexto: true }));
    const resultado = await promesa;
    expect(resultado.faltanTextos).toEqual([]);
    expect(resultado.documento.conjuntos[0].anuncios[0].titulo).toBe(
      "Alineadores invisibles en Ciudad Real",
    );
    const texto = formatearPreparacion({ rutaPlan: resultado.rutaPlan, resultado });
    expect(texto).not.toContain("FALTAN LOS TEXTOS");
    expect(texto).toContain("todos los anuncios tienen título y texto principal");
  });

  it("un vídeo local que no existe falla antes de subir nada", async () => {
    const { promesa, falsa } = preparar(pedido({ archivos: [join(carpeta("campana-vacia-"), "no.mp4")] }));
    await expect(promesa).rejects.toThrow(/no existe el vídeo/);
    expect(falsa.subidas).toEqual([]);
  });

  it("si la transcripción falla no sube nada y no devuelve plan", async () => {
    const { promesa, falsa } = preparar(pedido({ archivos: [videoLocal()] }), {
      fallaTranscribir: true,
    });
    await expect(promesa).rejects.toThrow(/transcriptor/);
    expect(falsa.subidas).toEqual([]);
  });

  it("si la subida falla, el error lleva los ids ya subidos y no hay plan", async () => {
    const archivos = [videoLocal("gl6.mp4"), videoLocal("gl7.mp4")];
    const cliente = {
      async subirVideo({ nombre }: { nombre: string }) {
        if (nombre === "GL_2") throw new Error("la API rechazó el vídeo");
        return "1001";
      },
    };
    const { promesa } = preparar(pedido({ archivos }), { cliente });
    const error: any = await promesa.catch((fallo: any) => fallo);
    expect(error.message).toContain("la API rechazó el vídeo");
    expect(error.paso).toBe("subida");
    expect(error.subidos).toEqual([{ video: "GL_1", videoId: "1001" }]);
  });
});

describe("preparar · enlaces y ángulos", () => {
  it("baja cada URL a la carpeta de trabajo antes de transcribir y subir", async () => {
    const { promesa, trabajo, descargas, transcritos, falsa } = preparar(
      pedido({ urls: ["https://example.test/videos/gl7.mp4"] }),
    );
    const resultado = await promesa;
    const destino = join(trabajo, "gl7.mp4");
    expect(descargas).toEqual([{ url: "https://example.test/videos/gl7.mp4", destino }]);
    expect(transcritos.map((t) => t.video)).toEqual([destino]);
    expect(falsa.subidas).toEqual([{ archivo: destino, nombre: "URL_1" }]);
    expect(resultado.documento.conjuntos[0].anuncios[0]).toEqual({
      video: "URL_1",
      video_archivo: expect.any(String),
      video_id: "1001",
      angulo: "url-1",
      titulo: "",
      texto_principal: "",
    });
  });

  it("el ángulo propuesto es un slug estable del nombre del vídeo y no repite", async () => {
    expect(slugDeVideo("GL_6")).toBe("gl-6");
    expect(slugDeVideo("implantes_moratalaz 01.mp4")).toBe("implantes-moratalaz-01-mp4");
    expect(slugDeVideo("Añejo")).toBe("anejo");

    const a = videoLocal("gl6.mp4");
    const plan = pedido({ archivos: [a, a] });
    // Dos anuncios con el mismo nombre de vídeo: el segundo ángulo no se repite.
    plan.conjuntos[0].anuncios[1].video = "GL_1";
    const { promesa } = preparar(plan);
    const resultado = await promesa;
    expect(resultado.documento.conjuntos[0].anuncios.map((x: any) => x.angulo)).toEqual([
      "gl-1",
      "gl-1-2",
    ]);
  });

  it("respeta el ángulo que ya trae el plan", async () => {
    const plan = pedido({ archivos: [videoLocal()] });
    plan.conjuntos[0].anuncios[0].angulo = "alineadores-invisibles";
    const { promesa } = preparar(plan);
    const resultado = await promesa;
    expect(resultado.documento.conjuntos[0].anuncios[0].angulo).toBe("alineadores-invisibles");
  });

  it("no repite la transcripción si ya existe junto al plan", async () => {
    const archivo = videoLocal();
    const carpetaTranscripciones = carpeta("campana-transcripciones-");
    writeFileSync(join(carpetaTranscripciones, "borrador.GL_1.transcripcion.txt"), "ya estaba\n");
    const transcritos: string[] = [];
    const { cliente } = clienteFalso();
    const resultado = await prepararPlan({
      plan: pedido({ archivos: [archivo] }),
      estandar: ESTANDAR,
      contrato: CONTRATO_GOI,
      rutaPlan: "campaigns/planes/borrador.yaml",
      carpetaTrabajo: carpeta("campana-trabajo-"),
      carpetaTranscripciones,
      cliente,
      descargar: async () => {},
      transcribir: async ({ video }: { video: string }) => transcritos.push(video),
    });
    expect(transcritos).toEqual([]);
    expect(resultado.transcripciones).toEqual([
      join(carpetaTranscripciones, "borrador.GL_1.transcripcion.txt"),
    ]);
  });

  it("guarda la ruta del plan cuando el vídeo queda dentro del repo y absoluta cuando no", () => {
    expect(rutaParaElPlan(resolve("campaigns/trabajo/gl6.mp4"))).toBe("campaigns/trabajo/gl6.mp4");
    const fuera = join(tmpdir(), "campana-video-fuera", "gl6.mp4");
    expect(relative(RAIZ, fuera).startsWith("..")).toBe(true);
    expect(rutaParaElPlan(fuera)).toBe(fuera.split(sep).join("/"));
  });
});

describe("CLI · --preparar contra una API simulada", () => {
  /** Servidor local: imita la Graph API y sirve el vídeo de los enlaces. */
  async function servidorLocal(opciones: { fallarSubida?: boolean } = {}) {
    const peticiones: Array<{ metodo: string; ruta: string; autorizacion: string | null }> = [];
    let ultimo = 1000;
    const servidor = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      req.on("data", () => {});
      req.on("end", () => {
        if ((req.method ?? "GET") === "GET" && url.pathname.startsWith("/videos/")) {
          res.writeHead(200, { "content-type": "video/mp4" });
          res.end(VIDEO_FALSO);
          return;
        }
        peticiones.push({
          metodo: req.method ?? "GET",
          ruta: url.pathname,
          autorizacion: req.headers.authorization ?? null,
        });
        if (opciones.fallarSubida) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Invalid parameter", code: 100 } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: String(++ultimo) }));
      });
    });
    servidores.push(servidor);
    await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
    const { port } = servidor.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}`, peticiones };
  }

  /** Transcriptor de mentira con la misma interfaz que scripts/transcribir.py. */
  function transcriptorFalso(): string {
    const destino = carpeta("campana-transcriptor-");
    const ruta = join(destino, "transcribir-falso.mjs");
    writeFileSync(
      ruta,
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "import { dirname } from 'node:path';",
        "const v = process.argv[process.argv.indexOf('--video') + 1];",
        "const o = process.argv[process.argv.indexOf('--out') + 1];",
        "mkdirSync(dirname(o), { recursive: true });",
        "writeFileSync(o, '# ' + v + '\\ntexto falso\\n', 'utf8');",
        "process.stdout.write('texto falso\\n');",
      ].join("\n"),
      "utf8",
    );
    return ruta;
  }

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

  function escribirPedido(plan: any): string {
    const destino = carpeta("campana-pedido-");
    const ruta = join(destino, "borrador.yaml");
    writeFileSync(ruta, stringifyYaml(plan), "utf8");
    return ruta;
  }

  it("prepara el plan desde enlaces, deja los textos vacíos y no crea nada más en Meta", async () => {
    const api = await servidorLocal();
    const ruta = escribirPedido(pedido({ urls: [`${api.url}/videos/gl7.mp4`] }));
    const { estado, stdout, stderr } = await correr([ruta, "--preparar"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: api.url,
      CAMPANA_TRABAJO: carpeta("campana-trabajo-"),
      CAMPANA_PYTHON: process.execPath,
      CAMPANA_TRANSCRIPTOR: transcriptorFalso(),
    });
    expect(stderr).toBe("");
    expect(estado).toBe(0);
    expect(stdout).toContain("FALTAN LOS TEXTOS");
    expect(stdout).not.toContain(TOKEN);
    // En Meta sólo se subió el vídeo: ni campaña, ni conjuntos, ni anuncios.
    expect(api.peticiones.map((p) => `${p.metodo} ${p.ruta}`)).toEqual(["POST /v21.0/act_895761574683975/advideos"]);
    expect(api.peticiones[0].autorizacion).toBe(`Bearer ${TOKEN}`);

    const plan = parseYaml(readFileSync(ruta, "utf8"));
    expect(plan.conjuntos[0].anuncios[0]).toEqual({
      video: "URL_1",
      video_archivo: expect.any(String),
      video_id: "1001",
      angulo: "url-1",
      titulo: "",
      texto_principal: "",
    });
    // La transcripción queda junto al plan, con el nombre del vídeo.
    expect(readdirSync(join(ruta, "..")).sort()).toEqual([
      "borrador.URL_1.transcripcion.txt",
      "borrador.yaml",
    ]);
  });

  it("sin vídeos que subir no pide token ni toca la red", async () => {
    const archivo = videoLocal();
    const plan = pedido({ archivos: [archivo] });
    delete plan.conjuntos[0].anuncios[0].video_archivo;
    plan.conjuntos[0].anuncios[0].video_id = "1687598476101205";
    const ruta = escribirPedido(plan);
    const { estado, stdout, stderr } = await correr([ruta, "--preparar"], {
      META_ACCESS_TOKEN: undefined,
      CAMPANA_API_URL: "http://127.0.0.1:9/no-deberia-usarse",
      CAMPANA_TRABAJO: carpeta("campana-trabajo-"),
      CAMPANA_PYTHON: process.execPath,
      CAMPANA_TRANSCRIPTOR: transcriptorFalso(),
    });
    expect(stderr).toBe("");
    expect(estado).toBe(0);
    expect(stdout).toContain("FALTAN LOS TEXTOS");
    expect(parseYaml(readFileSync(ruta, "utf8")).conjuntos[0].anuncios[0]).toMatchObject({
      video_id: "1687598476101205",
    });
  });

  it("si la subida falla sale con 3, no escribe el plan y aclara qué quedó en Meta", async () => {
    const api = await servidorLocal({ fallarSubida: true });
    const ruta = escribirPedido(pedido({ urls: [`${api.url}/videos/gl7.mp4`] }));
    const antes = readFileSync(ruta, "utf8");
    const { estado, stdout, stderr } = await correr([ruta, "--preparar"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: api.url,
      CAMPANA_TRABAJO: carpeta("campana-trabajo-"),
      CAMPANA_PYTHON: process.execPath,
      CAMPANA_TRANSCRIPTOR: transcriptorFalso(),
    });
    expect(estado).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain("Invalid parameter");
    expect(stderr).toContain("no se escribió el plan");
    // El plan queda exactamente como estaba: ni a medias ni con ids inventados.
    expect(readFileSync(ruta, "utf8")).toBe(antes);
  });

  it("un pedido que trae nombre no prepara nada: sale con 1 y nombra el error", async () => {
    const plan: any = pedido({ urls: ["https://example.test/videos/gl7.mp4"] });
    plan.nombre = "GOI | ALINEADORES | ABO 15 | LANDING | NOV2026";
    const ruta = escribirPedido(plan);
    const antes = readFileSync(ruta, "utf8");
    const { estado, stdout, stderr } = await correr([ruta, "--preparar"], {
      META_ACCESS_TOKEN: TOKEN,
      CAMPANA_API_URL: "http://127.0.0.1:9/no-deberia-usarse",
      CAMPANA_TRABAJO: carpeta("campana-trabajo-"),
      CAMPANA_PYTHON: process.execPath,
      CAMPANA_TRANSCRIPTOR: transcriptorFalso(),
    });
    expect(estado).toBe(1);
    expect(stderr).toContain("[NOMBRE_EN_PLAN]");
    expect(stdout).toBe("");
    expect(readFileSync(ruta, "utf8")).toBe(antes);
  });

  it("--preparar no se mezcla con --dry-run ni con --execute", async () => {
    const ruta = escribirPedido(pedido());
    for (const otro of ["--dry-run", "--execute"]) {
      const { estado, stderr } = await correr([ruta, "--preparar", otro], {
        META_ACCESS_TOKEN: TOKEN,
      });
      expect(estado).toBe(2);
      expect(stderr).toContain("--preparar");
    }
  });

  it("--help menciona --preparar", async () => {
    const { estado, stdout } = await correr(["--help"], {});
    expect(estado).toBe(0);
    expect(stdout).toContain("--preparar");
    expect(stdout).toContain("transcri");
  });
});
