import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * El adaptador del build se elige con DEPLOY_TARGET:
 *   DEPLOY_TARGET=netlify  -> @astrojs/netlify
 *   cualquier otra cosa    -> @astrojs/cloudflare (comportamiento por defecto)
 */
async function loadConfig() {
  vi.resetModules();
  const mod = await import("../astro.config.mjs");
  return mod.default as {
    output: string;
    adapter: { name?: string };
    integrations?: Array<{ name?: string }>;
  };
}

const ORIGINAL_DEPLOY_TARGET = process.env.DEPLOY_TARGET;

beforeEach(() => {
  delete process.env.DEPLOY_TARGET;
});

afterEach(() => {
  if (ORIGINAL_DEPLOY_TARGET === undefined) {
    delete process.env.DEPLOY_TARGET;
  } else {
    process.env.DEPLOY_TARGET = ORIGINAL_DEPLOY_TARGET;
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

describe("configuración compartida entre ambos targets", () => {
  it.each([
    ["cloudflare", undefined],
    ["netlify", "netlify"],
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
