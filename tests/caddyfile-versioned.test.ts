import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * T2 · El Caddyfile bajo control de versiones.
 *
 * `deploy/caddy/Caddyfile` es la fuente de verdad de lo que sirve el VPS y la
 * tarea `caddy-sync` de `ops.yml` lo copia al servidor. Este test es puro (no
 * toca ningún servidor) y comprueba las invariantes que el despliegue depende:
 *
 *   - las 12 hosts de producción están declaradas (8 clínicas, panel, el SEO de
 *     Fades y laurachvs en apex + www) y cada una apunta a su puerto;
 *   - ninguna clínica queda con prefijo `http://` (TLS real, no texto plano);
 *   - ningún bloque de producción comparte puerto con otro;
 *   - `clinicafades.es` conserva los 17 redirects legacy de WordPress.
 *
 * Los bloques `prueba-*` se mantienen hasta T9 y por eso no entran en las
 * comprobaciones de producción (apuntan a los mismos servicios, así que sus
 * puertos se repiten a propósito).
 */
const ROOT = process.cwd();
const CADDYFILE = "deploy/caddy/Caddyfile";
const OPS = ".github/workflows/ops.yml";

interface SiteBlock {
  /** Etiqueta tal cual aparece en el archivo (puede traer `http://`). */
  label: string;
  /** Hosts de la etiqueta, con esquema eliminado si lo hubiera. */
  hosts: string[];
  /** Cuerpo del bloque con los `import` ya expandidos. */
  body: string;
}

/** Puertos/upstreams de producción: una clínica por puerto 3001…3008. */
const CLINIC_UPSTREAMS: Record<string, string> = {
  "goi.publiparadentistas.com": "127.0.0.1:3001",
  "sanchez-arranz.publiparadentistas.com": "127.0.0.1:3002",
  "dentalara.publiparadentistas.com": "127.0.0.1:3003",
  "doctor-touron.publiparadentistas.com": "127.0.0.1:3004",
  "fades.publiparadentistas.com": "127.0.0.1:3005",
  "barbara-lizaur.publiparadentistas.com": "127.0.0.1:3006",
  "trinidad-fonolla.publiparadentistas.com": "127.0.0.1:3007",
  "kp-dental.publiparadentistas.com": "127.0.0.1:3008",
};

/** Hosts de producción que no son clínica, con su upstream (o `null` = estático). */
const OTHER_UPSTREAMS: Record<string, string | null> = {
  "panel.publiparadentistas.com": "127.0.0.1:3010",
  "clinicafades.es": "127.0.0.1:3011",
  "publiparadentistas.com": "127.0.0.1:3012",
  "www.publiparadentistas.com": "127.0.0.1:3012",
};

const PRODUCTION_HOSTS = [...Object.keys(CLINIC_UPSTREAMS), ...Object.keys(OTHER_UPSTREAMS)];

/** Los 17 redirects legacy de WordPress de `clinicas/fades/web/public/_redirects`. */
const FADES_REDIRECTS: Array<[string, string]> = [
  ["/tratamientos/implantes-dentales/", "/implantes-dentales-carmona/"],
  ["/tratamientos/ortodoncia/", "/ortodoncia-carmona/"],
  ["/tratamientos/protesis-dentales/", "/protesis-dentales-carmona/"],
  ["/tratamientos/endodoncia/", "/clinica-dental-carmona/"],
  ["/mi-historia/", "/clinica-fades/"],
  ["/equipo-fades/", "/equipo/"],
  ["/la-clinica/", "/clinica-fades/"],
  ["/sobre-nosotros/", "/clinica-fades/"],
  ["/spa-dental-fades/", "/clinica-fades/spa-dental/"],
  ["/tratamientos/periodoncia/", "/tratamiento-encias-carmona/"],
  ["/tratamientos/odontopediatria/", "/sedacion-consciente-carmona/sedacion-para-ninos/"],
  ["/tratamientos/cirugia-dental/", "/implantes-dentales-carmona/"],
  ["/tratamientos/plasma/", "/implantes-dentales-carmona/"],
  ["/tratamientos/", "/clinica-dental-carmona/"],
  ["/preguntas-frecuentes/", "/clinica-dental-carmona/"],
  ["/proteccion-de-datos/", "/politica-privacidad/"],
  ["/tratamientos/*", "/clinica-dental-carmona/"],
];

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** Bloques de sitio del archivo, con los `(snippet)` resueltos en cada `import`. */
function parseCaddyfile(text: string): SiteBlock[] {
  const lines = text.split("\n");
  const snippets = new Map<string, string[]>();
  const blocks: SiteBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (trimmed === "" || trimmed.startsWith("#") || !trimmed.endsWith("{")) {
      i++;
      continue;
    }
    const label = trimmed.slice(0, -1).trim();
    const body: string[] = [];
    let depth = 1;
    i++;
    while (i < lines.length && depth > 0) {
      const line = lines[i];
      depth += (line.match(/{/g) ?? []).length - (line.match(/}/g) ?? []).length;
      body.push(line);
      i++;
    }
    // La última línea del cuerpo es la llave de cierre del bloque.
    body.pop();
    if (/^\(.+\)$/.test(label)) {
      snippets.set(label.slice(1, -1).trim(), body);
    } else {
      blocks.push({
        label,
        hosts: label
          .split(",")
          .map((host) => host.trim().replace(/^https?:\/\//, ""))
          .filter(Boolean),
        body: expand(body.join("\n"), snippets, 0),
      });
    }
  }
  return blocks;
}

function expand(body: string, snippets: Map<string, string[]>, depth: number): string {
  if (depth > 5) return body;
  return body
    .split("\n")
    .map((line) => {
      const imported = /^\s*import\s+(\S+)\s*$/.exec(line);
      const snippet = imported ? snippets.get(imported[1]) : undefined;
      return snippet ? expand(snippet.join("\n"), snippets, depth + 1) : line;
    })
    .join("\n");
}

const blocks = parseCaddyfile(read(CADDYFILE));
const blockFor = (host: string): SiteBlock => {
  const found = blocks.filter((block) => block.hosts.includes(host));
  expect(found, `falta el bloque de ${host}`).toHaveLength(1);
  return found[0];
};
const upstreamsOf = (block: SiteBlock): string[] =>
  [...block.body.matchAll(/^\s*reverse_proxy\s+(\S+)\s*$/gm)].map((m) => m[1]);

describe("deploy/caddy/Caddyfile: las hosts de producción", () => {
  it("declara los 12 hosts de producción una sola vez cada uno", () => {
    const declared = blocks.flatMap((block) => block.hosts);
    for (const host of PRODUCTION_HOSTS) {
      expect(declared.filter((h) => h === host), host).toHaveLength(1);
    }
    expect(PRODUCTION_HOSTS).toHaveLength(12);
  });

  it("ninguna clínica queda con prefijo http:// (sirven por HTTPS)", () => {
    const sinTls = blocks
      .filter((block) => block.hosts.some((host) => host in CLINIC_UPSTREAMS))
      .filter((block) => /^http:\/\//.test(block.label))
      .map((block) => block.label);
    expect(sinTls).toEqual([]);
  });

  it("cada clínica apunta a su puerto 3001…3008 y en orden", () => {
    for (const [host, upstream] of Object.entries(CLINIC_UPSTREAMS)) {
      expect(upstreamsOf(blockFor(host)), host).toEqual([upstream]);
    }
  });

  it("panel 3010, formulario de Fades 3011 y candidatura de laurachvs 3012", () => {
    expect(upstreamsOf(blockFor("panel.publiparadentistas.com"))).toEqual(["127.0.0.1:3010"]);
    expect(upstreamsOf(blockFor("clinicafades.es"))).toEqual(["127.0.0.1:3011"]);
    expect(upstreamsOf(blockFor("publiparadentistas.com"))).toEqual(["127.0.0.1:3012"]);
    expect(upstreamsOf(blockFor("www.publiparadentistas.com"))).toEqual(["127.0.0.1:3012"]);
  });

  it("ningún bloque de producción comparte puerto con otro (apex y www son uno)", () => {
    const production = blocks.filter((block) => block.hosts.some((host) => PRODUCTION_HOSTS.includes(host)));
    const ports = production.flatMap((block) => upstreamsOf(block));
    expect(new Set(ports).size).toBe(ports.length);
    // Un bloque por host de producción, salvo apex + www, que van juntos.
    expect(production.filter((block) => block.hosts.some((h) => h in CLINIC_UPSTREAMS))).toHaveLength(8);
  });

  it("los dos estáticos sirven su raíz real del servidor", () => {
    expect(blockFor("clinicafades.es").body).toContain("root * /srv/otros/fades/dist");
    expect(blockFor("publiparadentistas.com").body).toContain("root * /srv/otros/laurachvs/dist");
    expect(blockFor("www.publiparadentistas.com").body).toContain("root * /srv/otros/laurachvs/dist");
  });

  it("clinicafades.es conserva los 17 redirects legacy, uno a uno", () => {
    const redirs = [...blockFor("clinicafades.es").body.matchAll(/^\s*redir\s+(\S+)\s+(\S+)\s+301\s*$/gm)].map(
      (m) => `${m[1]} → ${m[2]}`,
    );
    expect(redirs).toHaveLength(17);
    expect(redirs).toEqual(FADES_REDIRECTS.map(([from, to]) => `${from} → ${to}`));
  });

  it("el listener :80 de diagnóstico sigue sirviendo /srv/clinicas/www", () => {
    const listener = blocks.find((block) => block.hosts.includes(":80"));
    expect(listener, "falta el listener :80").toBeDefined();
    expect(listener!.body).toContain("root * /srv/clinicas/www");
    expect(listener!.body).toContain("file_server");
  });
});

describe("deploy/caddy/Caddyfile: bloques de prueba hasta T9", () => {
  const PRUEBA = [
    "prueba-laurachvs.publiparadentistas.com",
    "prueba-fades-seo.publiparadentistas.com",
    "prueba-panel.publiparadentistas.com",
    ...Object.keys(CLINIC_UPSTREAMS).map((host) => `prueba-${host}`),
  ];

  it("mantiene las hosts prueba-* documentadas", () => {
    const declared = blocks.flatMap((block) => block.hosts);
    for (const host of PRUEBA) expect(declared, host).toContain(host);
  });

  it("prueba-fades-seo sirve el mismo bloque que clinicafades.es", () => {
    expect(blockFor("prueba-fades-seo.publiparadentistas.com").body).toBe(blockFor("clinicafades.es").body);
  });
});

describe("ops.yml: tarea caddy-sync", () => {
  const ops = read(OPS);
  const workflow = parseYaml(ops) as {
    on?: { workflow_dispatch?: { inputs?: { tarea?: { options?: string[] } } } };
    jobs?: Record<string, { steps?: Array<{ name?: string; if?: string; uses?: string; run?: string }> }>;
  };
  const steps = Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? []);
  const run = steps.map((step) => step.run ?? "").join("\n");

  it("caddy-sync es una opción más de la lista cerrada", () => {
    expect(workflow.on?.workflow_dispatch?.inputs?.tarea?.options).toContain("caddy-sync");
  });

  it("hace checkout del repo (de ahí sale el Caddyfile versionado)", () => {
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout"));
    expect(checkout).toBeDefined();
    expect(checkout!.if).toContain("caddy-sync");
  });

  it("copia el archivo por stdin, valida, recarga y restaura el respaldo si no valida", () => {
    const branch = run.slice(run.indexOf("caddy-sync)"));
    expect(branch).toContain("deploy/caddy/Caddyfile");
    expect(branch).toContain("sudo tee /etc/caddy/Caddyfile.nuevo");
    expect(branch).toContain("caddy validate --config /etc/caddy/Caddyfile.nuevo");
    expect(branch).toContain("systemctl reload caddy");
    // Reversión: el respaldo se copia de vuelta cuando la validación falla.
    expect(branch).toMatch(/RESPALDO=[^\n]*Caddyfile\.bak/);
    expect(branch).toContain('sudo cp -p \\"$RESPALDO\\" /etc/caddy/Caddyfile');
  });

  it("es idempotente: si el archivo ya es el mismo, no escribe ni recarga", () => {
    const branch = run.slice(run.indexOf("caddy-sync)"));
    expect(branch).toContain("sha256sum deploy/caddy/Caddyfile");
    expect(branch).toMatch(/ya está igual/);
  });

  it("no borra hosts en silencio: si el servidor sirve un host que el repo no declara, se para", () => {
    const branch = run.slice(run.indexOf("caddy-sync)"));
    expect(branch).toContain("comm -13");
    expect(branch).toMatch(/no declara estos hosts/);
  });

  it("no imprime secretos al aplicar la configuración", () => {
    const branch = run.slice(run.indexOf("caddy-sync)"));
    expect(branch).not.toMatch(/secrets\./);
  });

  it("PRESERVE: las tareas de antes siguen en la lista y `caddyfile` sigue volcando el archivo", () => {
    const options = workflow.on?.workflow_dispatch?.inputs?.tarea?.options ?? [];
    for (const previa of ["estado", "logs", "env", "caddy", "caddyfile", "caddy-panel", "reiniciar"]) {
      expect(options, previa).toContain(previa);
    }
    const branch = run.slice(run.indexOf("caddyfile)"), run.indexOf("caddy-sync)"));
    expect(branch).toContain("sudo cat /etc/caddy/Caddyfile");
  });
});
