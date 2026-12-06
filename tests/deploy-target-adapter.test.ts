import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * El adaptador del build se elige con DEPLOY_TARGET:
 *   DEPLOY_TARGET=netlify  -> @astrojs/netlify
 *   DEPLOY_TARGET=node     -> @astrojs/node en modo standalone (VPS propio)
 *   cualquier otra cosa    -> @astrojs/cloudflare (comportamiento por defecto)
 */
type AdapterLike = {
  name?: string;
  hooks?: Record<string, (args: unknown) => unknown>;
  args?: Record<string, unknown>;
};

async function loadConfigModule() {
  vi.resetModules();
  return import("../astro.config.mjs");
}

async function loadConfig() {
  const mod = await loadConfigModule();
  return mod.default as {
    output: string;
    adapter: AdapterLike;
    server?: { port?: number; host?: boolean | string };
    integrations?: Array<{ name?: string }>;
  };
}

/**
 * El adaptador de Astro es una integración: sus opciones reales (mode,
 * port…) sólo se materializan en `astro:config:done`, así que el test corre
 * ese hook con un `setAdapter` de mentira y mira lo que el adaptador registra.
 */
function resolvedAdapter(config: { output: string; adapter: AdapterLike; server?: { port?: number } }) {
  let captured: AdapterLike | undefined;
  const hook = config.adapter.hooks?.["astro:config:done"];
  if (!hook) throw new Error(`el adaptador ${config.adapter.name} no expone astro:config:done`);
  hook({
    setAdapter: (adapter: AdapterLike) => {
      captured = adapter;
    },
    config: {
      output: config.output,
      build: { client: "./dist/client", server: "./dist/server", assets: "_astro" },
      server: { host: false, port: config.server?.port ?? 4321 },
    },
    logger: { warn: () => {} },
  });
  if (!captured) throw new Error("el adaptador no se registró");
  return captured;
}

const ORIGINAL_DEPLOY_TARGET = process.env.DEPLOY_TARGET;
const ORIGINAL_PORT = process.env.PORT;

beforeEach(() => {
  delete process.env.DEPLOY_TARGET;
  delete process.env.PORT;
});

afterEach(() => {
  if (ORIGINAL_DEPLOY_TARGET === undefined) {
    delete process.env.DEPLOY_TARGET;
  } else {
    process.env.DEPLOY_TARGET = ORIGINAL_DEPLOY_TARGET;
  }
  if (ORIGINAL_PORT === undefined) {
    delete process.env.PORT;
  } else {
    process.env.PORT = ORIGINAL_PORT;
  }
});

describe("DEPLOY_TARGET elige el adaptador", () => {
  it("sin DEPLOY_TARGET usa Cloudflare", async () => {
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/cloudflare");
  });

  it("con DEPLOY_TARGET=cloudflare sigue usando Cloudflare", async () => {
    process.env.DEPLOY_TARGET = "cloudflare";
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/cloudflare");
  });

  it("cualquier valor distinto de netlify cae en Cloudflare", async () => {
    process.env.DEPLOY_TARGET = "vercel";
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/cloudflare");
  });

  it("DEPLOY_TARGET en mayúsculas no es netlify", async () => {
    process.env.DEPLOY_TARGET = "NETLIFY";
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/cloudflare");
  });

  it("con DEPLOY_TARGET=netlify usa Netlify", async () => {
    process.env.DEPLOY_TARGET = "netlify";
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/netlify");
  });
});

describe("deployTarget(): sólo netlify y node cambian de adaptador", () => {
  it("cada destino declarado se respeta a sí mismo", async () => {
    const mod = await loadConfigModule();
    expect(mod.DEPLOY_TARGETS).toEqual(["cloudflare", "netlify", "node"]);
    for (const target of mod.DEPLOY_TARGETS) {
      expect(mod.deployTarget(target)).toBe(target);
    }
  });

  it("lo vacío o lo desconocido cae a Cloudflare", async () => {
    const mod = await loadConfigModule();
    for (const raw of [undefined, null, "", "  ", "vercel", "NETLIFY", "Node", "nodejs"]) {
      expect(mod.deployTarget(raw)).toBe("cloudflare");
    }
  });
});

describe("DEPLOY_TARGET=node (servidor propio)", () => {
  it("usa el adaptador de Node", async () => {
    process.env.DEPLOY_TARGET = "node";
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/node");
  });

  it("compila en modo standalone: `node ./dist/server/entry.mjs` arranca el servidor", async () => {
    process.env.DEPLOY_TARGET = "node";
    const config = await loadConfig();
    const adapter = resolvedAdapter(config);
    expect(adapter.args?.mode).toBe("standalone");
  });

  it("sin PORT compila el puerto por defecto 4321", async () => {
    process.env.DEPLOY_TARGET = "node";
    const config = await loadConfig();
    expect(config.server?.port).toBe(4321);
    expect(resolvedAdapter(config).args?.port).toBe(4321);
  });

  it("PORT elige el puerto por defecto del build (ocho procesos, ocho puertos)", async () => {
    process.env.DEPLOY_TARGET = "node";
    process.env.PORT = "3003";
    const config = await loadConfig();
    expect(config.server?.port).toBe(3003);
    expect(resolvedAdapter(config).args?.port).toBe(3003);
  });

  it("un PORT inválido rompe el build en vez de caer en silencio a otro puerto", async () => {
    process.env.DEPLOY_TARGET = "node";
    process.env.PORT = "ocho mil";
    await expect(loadConfig()).rejects.toThrow(/PORT/);
  });

  it("en otros destinos PORT no se cuela en la configuración (la salida no cambia)", async () => {
    process.env.PORT = "3003";
    const config = await loadConfig();
    expect(config.adapter.name).toBe("@astrojs/cloudflare");
    expect(config.server).toBeUndefined();
  });
});

/*
 * Este fichero (y `clinic-env.test.ts`) importan `astro.config.mjs`, y ese
 * import arrastra `astro/config` y los tres adaptadores: ~2 s de evaluación de
 * módulos medidos en frío, porque `@astrojs/cloudflare` solo ya son 2,3 s. Con
 * la suite entera repartida en 12 workers esa carga se degrada a 19-29 s y
 * revienta el `testTimeout` de 5 s. No es memoria (pico ~3 GB de 34 GB) ni un
 * directorio compartido: es CPU.
 *
 * La suite los corre en una pasada aparte y en serie (`test:serie`). Estas
 * comprobaciones son las que impiden que la pasada vuelva a quedarse en un
 * `--exclude` que alguien recuerda o no.
 */
describe("npm test no deja estos ficheros fuera de la suite", () => {
  const ROOT = join(__dirname, "..");
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const scripts = pkg.scripts;

  const posix = (path: string) => path.replace(/\\/g, "/");

  /** Todos los ficheros que `vitest` recogería con el `include` del config. */
  const testFiles = (): string[] => {
    const found: string[] = [];
    for (const dir of ["tests", "src"]) {
      for (const rel of readdirSync(join(ROOT, dir), { recursive: true }).map(String)) {
        const path = posix(`${dir}/${rel}`);
        if (path.endsWith(".test.ts")) found.push(path);
      }
    }
    return found.sort();
  };

  /** Los ficheros que lanzan la pasada en serie, tal cual están escritos. */
  const serieFiles = (): string[] =>
    (scripts["test:serie"] ?? "")
      .split(/\s+/)
      .filter((token) => token.endsWith(".test.ts"))
      .map(posix);

  /** Los ficheros que la pasada en paralelo aparta a mano. */
  const excluidos = (): string[] => {
    const tokens = (scripts["test:paralelo"] ?? "").split(/\s+/);
    return tokens
      .map((token, i) => (tokens[i - 1] === "--exclude" ? token : ""))
      .filter((token) => token !== "")
      .map(posix);
  };

  /**
   * Un import real del config, no una simple mención: `clinicas-afectadas` lo
   * nombra como cadena y no paga la carga.
   */
  const importaElConfig = (path: string): boolean =>
    /(?:import|from)\s*\(?\s*["'][^"']*astro\.config\.mjs/.test(readFileSync(join(ROOT, path), "utf8"));

  it("`npm test` es un solo comando que corre las dos pasadas", () => {
    expect(scripts.test, "`npm test` tiene que orquestarlas").toContain("test:paralelo");
    expect(scripts.test, "`npm test` tiene que orquestarlas").toContain("test:serie");
  });

  it("la pasada en serie desactiva el paralelismo entre ficheros", () => {
    // Sin esto, los dos ficheros que importan el config vuelven a pelearse por
    // la CPU entre ellos, que es la mitad del problema que se arregla aquí.
    expect(scripts["test:serie"]).toContain("--no-file-parallelism");
  });

  it("los ficheros que importan astro.config.mjs van en la pasada en serie", () => {
    const pesados = testFiles().filter(importaElConfig);
    // Si esto falla, el guard se quedó sin casos que proteger.
    expect(pesados.length).toBeGreaterThan(0);
    for (const path of pesados) {
      expect(serieFiles(), `${path} importa astro.config.mjs y no está en test:serie`).toContain(path);
    }
  });

  it("nada queda excluido sin que otra pasada lo ejecute (sin exclusiones a mano)", () => {
    const cubiertos = new Set([...serieFiles(), ...testFiles().filter((path) => !excluidos().includes(path))]);
    for (const path of testFiles()) {
      expect(cubiertos, `${path} no lo corre ninguna pasada: está excluido y no está en test:serie`).toContain(path);
    }
  });

  it("la pasada en paralelo no repite lo que ya corre la pasada en serie", () => {
    for (const path of serieFiles()) {
      expect(excluidos(), `${path} correría dos veces`).toContain(path);
    }
  });
});

describe("configuración compartida entre los tres targets", () => {
  it.each([
    ["cloudflare", undefined],
    ["netlify", "netlify"],
    ["node", "node"],
  ])("target %s mantiene output de servidor y Tailwind", async (_label, target) => {
    if (target === undefined) {
      delete process.env.DEPLOY_TARGET;
    } else {
      process.env.DEPLOY_TARGET = target;
    }
    const config = await loadConfig();
    // El sitio es SSR por las rutas de API y por el gate por clínica:
    // no puede degradarse a "static" en ninguno de los dos builds.
    expect(config.output).not.toBe("static");
    const integrationNames = (config.integrations ?? []).map((i) => i.name);
    expect(integrationNames).toContain("@astrojs/tailwind");
  });
});
