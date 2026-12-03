import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * T2 · El Caddyfile bajo control de versiones.
 *
 * `deploy/caddy/Caddyfile` es la fuente de verdad de lo que sirve el VPS y la
 * tarea `caddy-sync` de `ops.yml` lo copia al servidor. Este test es puro (no
 * toca ningún servidor) y comprueba las invariantes que el despliegue depende:
 *
 *   - las 13 hosts de producción están declaradas (9 clínicas, panel, el SEO de
 *     Fades y laurachvs en apex + www) y cada una apunta a su puerto;
 *   - ninguna clínica queda con prefijo `http://` (TLS real, no texto plano);
 *   - ningún bloque de producción comparte puerto con otro;
 *   - `clinicafades.es` conserva los 17 redirects legacy de WordPress;
 *   - laurachvs sirve los estáticos de `dist/client` y manda `/api/*` al proceso
 *     Node de 3012 antes del `file_server`;
 *   - el único host `prueba-*` que queda es `prueba-goi-seo`, el sitio nuevo de
 *     GOI expuesto sin indexar: los demás hosts de prueba ya no existen;
 *   - `caddy-sync` se niega a borrar hosts en silencio y `caddy-sync-force`, que
 *     sí borra a propósito, lo hace sólo con hosts `prueba-*` y después de
 *     imprimir la lista;
 *   - las tareas nuevas de `ops.yml` (`otros-deploy-key`, `laurachvs-service`,
 *     `env-parity`) existen y cada bloque `run:` sigue siendo bash válido.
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

/** Puertos/upstreams de producción: una clínica por puerto 3001…3009. */
const CLINIC_UPSTREAMS: Record<string, string> = {
  "goi.publiparadentistas.com": "127.0.0.1:3001",
  "sanchez-arranz.publiparadentistas.com": "127.0.0.1:3002",
  "dentalara.publiparadentistas.com": "127.0.0.1:3003",
  "doctor-touron.publiparadentistas.com": "127.0.0.1:3004",
  "fades.publiparadentistas.com": "127.0.0.1:3005",
  "barbara-lizaur.publiparadentistas.com": "127.0.0.1:3006",
  "trinidad-fonolla.publiparadentistas.com": "127.0.0.1:3007",
  "kp-dental.publiparadentistas.com": "127.0.0.1:3008",
  "lahera-dental.publiparadentistas.com": "127.0.0.1:3009",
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
  it("declara los 13 hosts de producción una sola vez cada uno", () => {
    const declared = blocks.flatMap((block) => block.hosts);
    for (const host of PRODUCTION_HOSTS) {
      expect(declared.filter((h) => h === host), host).toHaveLength(1);
    }
    expect(PRODUCTION_HOSTS).toHaveLength(13);
  });

  it("ninguna clínica queda con prefijo http:// (sirven por HTTPS)", () => {
    const sinTls = blocks
      .filter((block) => block.hosts.some((host) => host in CLINIC_UPSTREAMS))
      .filter((block) => /^http:\/\//.test(block.label))
      .map((block) => block.label);
    expect(sinTls).toEqual([]);
  });

  it("cada clínica apunta a su puerto 3001…3009 y en orden", () => {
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
    expect(production.filter((block) => block.hosts.some((h) => h in CLINIC_UPSTREAMS))).toHaveLength(9);
  });

  it("los dos estáticos sirven su raíz real del servidor", () => {
    expect(blockFor("clinicafades.es").body).toContain("root * /srv/otros/fades/dist");
    expect(blockFor("publiparadentistas.com").body).toContain("root * /srv/otros/laurachvs/dist/client");
    expect(blockFor("www.publiparadentistas.com").body).toContain("root * /srv/otros/laurachvs/dist/client");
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

describe("deploy/caddy/Caddyfile: laurachvs con su build Node", () => {
  /**
   * `npm run build:node` de laurachvs deja `dist/client` (páginas) y
   * `dist/server/entry.mjs` (el proceso de 3012). Caddy sirve los ficheros de
   * `dist/client` y sólo `/api/*` cruza al proceso, igual que el formulario de
   * Fades. Los dos hosts de producción que lo sirven tienen que estar en la
   * misma forma: el despliegue de laurachvs verifica `/api/candidatura` en el
   * apex, que es ya el único host que sirve ese build.
   */
  const LAURACHVS = ["publiparadentistas.com", "www.publiparadentistas.com"];

  it("los dos sirven los estáticos del build Node (dist/client)", () => {
    for (const host of LAURACHVS) {
      const body = blockFor(host).body;
      expect(body, host).toContain("root * /srv/otros/laurachvs/dist/client");
      // El `dist` pelado es el build estático viejo: sin `dist/client` no hay
      // sitio nuevo, y sin `dist/server` no hay endpoint.
      expect(body, host).not.toMatch(/root \* \/srv\/otros\/laurachvs\/dist(?![\w/])/);
    }
  });

  it("los dos mandan /api/* al proceso Node de 3012 antes del file_server", () => {
    for (const host of LAURACHVS) {
      const body = blockFor(host).body;
      const api = body.indexOf("handle /api/*");
      const fileServer = body.indexOf("file_server");
      expect(api, `${host}: falta handle /api/*`).toBeGreaterThanOrEqual(0);
      expect(fileServer, `${host}: falta file_server`).toBeGreaterThanOrEqual(0);
      expect(api, `${host}: /api/* tiene que ir antes del file_server`).toBeLessThan(fileServer);
      expect(upstreamsOf(blockFor(host)), host).toEqual(["127.0.0.1:3012"]);
    }
  });

  it("try_files queda dentro del handle estático, así no reescribe /api/*", () => {
    // Caddy ejecuta `try_files` antes que `handle`: si estuviera suelto en el
    // bloque, `/api/candidatura` se reescribiría a `/api/candidatura/index.html`
    // y el proceso Node contestaría 404 con el formulario en el sitio.
    for (const host of LAURACHVS) {
      expect(blockFor(host).body, host).toMatch(
        /handle \{\n\t+try_files \{path\} \{path\}\/ \{path\}\.html \{path\}\/index\.html\n\t+file_server\n/,
      );
    }
  });
});

describe("deploy/caddy/Caddyfile: ya no quedan hosts de prueba", () => {
  const declared = blocks.flatMap((block) => block.hosts);

  it("no declara ningún bloque prueba-* salvo prueba-goi-seo", () => {
    // La migración al VPS terminó: los hosts de prueba ya no sirven para nada y
    // su bloque sólo confunde sobre qué se publica de verdad.
    expect(declared.filter((host) => host.startsWith("prueba-")).sort()).toEqual([
      "prueba-goi-seo.publiparadentistas.com",
    ]);
  });

  it("prueba-goi-seo es el sitio estático de GOI, con su noindex en cabecera", () => {
    const block = blockFor("prueba-goi-seo.publiparadentistas.com");
    expect(block.body).toContain("root * /srv/otros/goi/dist");
    expect(block.body).toContain('header X-Robots-Tag "noindex, nofollow"');
    expect(block.label).not.toMatch(/^http:\/\//);
  });

  it("el snippet fades_seo sigue sirviendo clinicafades.es", () => {
    // El snippet no se borra con los hosts de prueba: el sitio real lo importa.
    const fades = blockFor("clinicafades.es").body;
    expect(fades).toContain("root * /srv/otros/fades/dist");
    expect(fades).toContain("file_server");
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
  // El cuerpo vive en scripts/ops/caddy-sync.sh: la rama sólo despacha.
  const cuerpo = taskScript("caddy-sync");

  it("caddy-sync es una opción más de la lista cerrada", () => {
    expect(workflow.on?.workflow_dispatch?.inputs?.tarea?.options).toContain("caddy-sync");
  });

  it("hace checkout del repo (de ahí salen el Caddyfile y las tareas)", () => {
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout"));
    expect(checkout).toBeDefined();
    // Sin condición: las tareas viven en scripts/ops/*.sh y todas lo necesitan.
    expect(checkout!.if).toBeUndefined();
  });

  it("despacha al script y no lleva cuerpo inline", () => {
    expect(taskBranch(run, "caddy-sync")).toContain("scripts/ops/caddy-sync.sh");
  });

  it("copia el archivo por stdin, valida, recarga y restaura el respaldo si no valida", () => {
    expect(cuerpo).toContain("deploy/caddy/Caddyfile");
    expect(cuerpo).toContain("sudo tee /etc/caddy/Caddyfile.nuevo");
    expect(cuerpo).toContain("caddy validate --config /etc/caddy/Caddyfile.nuevo");
    expect(cuerpo).toContain("systemctl reload caddy");
    // Reversión: el respaldo se copia de vuelta cuando la validación falla.
    expect(cuerpo).toMatch(/RESPALDO=[^\n]*Caddyfile\.bak/);
    expect(cuerpo).toContain('sudo cp -p \\"$RESPALDO\\" /etc/caddy/Caddyfile');
  });

  it("es idempotente: si el archivo ya es el mismo, no escribe ni recarga", () => {
    expect(cuerpo).toContain("sha256sum deploy/caddy/Caddyfile");
    expect(cuerpo).toMatch(/ya está igual/);
  });

  it("no borra hosts en silencio: si el servidor sirve un host que el repo no declara, se para", () => {
    expect(cuerpo).toContain("comm -13");
    expect(cuerpo).toMatch(/no declara estos hosts/);
  });

  it("no imprime secretos al aplicar la configuración", () => {
    expect(cuerpo).not.toMatch(/secrets\./);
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

describe("ops.yml: tarea caddy-sync-force (borrado deliberado de hosts prueba-*)", () => {
  const workflow = opsWorkflow();
  const options = workflow.on?.workflow_dispatch?.inputs?.tarea?.options ?? [];
  const cuerpo = taskScript("caddy-sync-force");

  it("es una opción más de la lista cerrada y despacha a su script", () => {
    expect(options).toContain("caddy-sync-force");
    expect(taskBranch(opsRun(), "caddy-sync-force")).toContain("scripts/ops/caddy-sync-force.sh");
  });

  it("calcula los hosts que se van a borrar y los imprime ANTES de aplicar", () => {
    // Borrados = hosts del servidor que el repo ya no declara.
    expect(cuerpo).toContain("comm -13");
    expect(cuerpo).toMatch(/se van a ELIMINAR del servidor/);
    // La lista se imprime antes de escribir: el respaldo y la validación vienen
    // después del aviso, no antes.
    expect(cuerpo.indexOf("se van a ELIMINAR del servidor")).toBeLessThan(cuerpo.indexOf("Caddyfile.nuevo"));
  });

  it("aborta si la lista de borrados trae algo que no sea prueba-*", () => {
    expect(cuerpo).toMatch(/grep -Ev '\^prueba-'/);
    expect(cuerpo).toMatch(/sólo se borran hosts prueba-/);
    // El aborto sale sin tocar el servidor: está antes del tee del archivo.
    expect(cuerpo.indexOf("sólo se borran hosts prueba-")).toBeLessThan(cuerpo.indexOf("Caddyfile.nuevo"));
  });

  it("aplica igual que caddy-sync: respaldo, validación, recarga y vuelta atrás", () => {
    expect(cuerpo).toContain("sudo tee /etc/caddy/Caddyfile.nuevo");
    expect(cuerpo).toContain("caddy validate --config /etc/caddy/Caddyfile.nuevo");
    expect(cuerpo).toContain("systemctl reload caddy");
    expect(cuerpo).toMatch(/RESPALDO=[^\n]*Caddyfile\.bak/);
    expect(cuerpo).toContain('sudo cp -p \\"$RESPALDO\\" /etc/caddy/Caddyfile');
    expect(cuerpo).toMatch(/ya está igual/);
    expect(cuerpo).not.toMatch(/secrets\./);
  });

  it("PRESERVE: caddy-sync normal sigue negándose a borrar hosts en silencio", () => {
    const estricta = taskScript("caddy-sync");
    expect(estricta).toContain("comm -13");
    expect(estricta).toMatch(/no declara estos hosts/);
    // La estricta NO conoce la excepción de los hosts de prueba.
    expect(estricta).not.toMatch(/sólo se borran hosts prueba-/);
  });
});

/** Directorio temporal fuera del worktree, borrado en el teardown. */
const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

interface ForceRun {
  status: number;
  stdout: string;
  stderr: string;
  /** Órdenes que el script le pasó al "servidor" (el SSH de mentira). */
  calls: string[];
}

/**
 * Corre `scripts/ops/caddy-sync-force.sh` con un `$SSH` de mentira que sirve un
 * `/etc/caddy/Caddyfile` armado por el test: ni red ni servidor. El Caddyfile
 * real del repo es el que aplica, así que las aserciones son sobre el archivo
 * versionado de verdad.
 */
function runForce(serverCaddyfile: string): ForceRun {
  const dir = mkdtempSync(join(tmpdir(), "caddy-sync-force-"));
  scratch.push(dir);
  const posix = (p: string) => p.replace(/\\/g, "/");
  const callsFile = posix(join(dir, "ssh-calls.txt"));
  const serverFile = posix(join(dir, "Caddyfile.servidor"));
  writeFileSync(callsFile, "");
  writeFileSync(serverFile, serverCaddyfile);
  const fakeSsh = join(dir, "fake-ssh.sh");
  writeFileSync(
    fakeSsh,
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      `printf '%s\\n' "$*" >> '${callsFile}'`,
      'case "$*" in',
      `  *"cat /etc/caddy/Caddyfile"*) cat '${serverFile}' ;;`,
      `  *"sha256sum /etc/caddy/Caddyfile"*) sha256sum '${serverFile}' ;;`,
      '  *"tee /etc/caddy/Caddyfile.nuevo"*) cat > /dev/null ;;',
      '  *"caddy validate"*) exit 0 ;;',
      '  *"mv /etc/caddy/Caddyfile.nuevo"*) echo "Caddyfile aplicado y Caddy recargado" ;;',
      "  *) : ;;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(fakeSsh, 0o755);
  const res = spawnSync("bash", ["scripts/ops/caddy-sync-force.sh"], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, SSH: posix(fakeSsh), TMPDIR: posix(dir) },
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    calls: readFileSync(callsFile, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== ""),
  };
}

const CADDYFILE_REPO = read(CADDYFILE);
const bloque = (label: string, ...lineas: string[]) => ["", `${label} {`, ...lineas.map((l) => `\t${l}`), "}", ""].join("\n");

describe("caddy-sync-force: qué borra y cuándo se para", () => {
  it("un host prueba-* que el repo ya no declara se avisa y se borra", () => {
    const r = runForce(
      CADDYFILE_REPO + bloque("prueba-viejo.publiparadentistas.com", "encode zstd gzip", "reverse_proxy 127.0.0.1:3008"),
    );
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("estos hosts se van a ELIMINAR del servidor:");
    expect(r.stdout).toContain("prueba-viejo.publiparadentistas.com");
    expect(r.stdout).toContain("Caddyfile aplicado");
    // Y se aplicó de verdad: se copió, se validó y se recargó.
    expect(r.calls.some((c) => c.includes("tee /etc/caddy/Caddyfile.nuevo"))).toBe(true);
    expect(r.calls.some((c) => c.includes("caddy validate"))).toBe(true);
  });

  it("un host que NO es prueba-* aborta el borrado antes de tocar nada", () => {
    const r = runForce(
      CADDYFILE_REPO + bloque("viejo.publiparadentistas.com", "encode zstd gzip", "reverse_proxy 127.0.0.1:3000"),
    );
    expect(r.status, "tiene que salir en rojo").not.toBe(0);
    // La lista se muestra igual: se ve qué habría borrado.
    expect(r.stdout).toContain("estos hosts se van a ELIMINAR del servidor:");
    expect(r.stdout).toContain("viejo.publiparadentistas.com");
    expect(r.stdout).toMatch(/sólo se borran hosts prueba-/);
    // Y no se escribió ni se validó nada en el servidor.
    expect(r.calls.some((c) => c.includes("tee /etc/caddy/Caddyfile.nuevo"))).toBe(false);
    expect(r.calls.some((c) => c.includes("caddy validate"))).toBe(false);
    expect(r.calls.some((c) => c.includes("cp -p /etc/caddy/Caddyfile"))).toBe(false);
  });

  it("si no hay nada que borrar lo dice y el archivo igual no se reescribe", () => {
    const r = runForce(CADDYFILE_REPO);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("no hay hosts que eliminar");
    expect(r.stdout).toContain("ya está igual");
    expect(r.calls.some((c) => c.includes("tee /etc/caddy/Caddyfile.nuevo"))).toBe(false);
  });
});

interface OpsStep {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
}

function opsWorkflow() {
  return parseYaml(read(OPS)) as {
    on?: { workflow_dispatch?: { inputs?: { tarea?: { options?: string[] } } } };
    jobs?: Record<string, { steps?: OpsStep[] }>;
  };
}

/** Todo el shell de la consola, en un solo texto (las ramas del `case` incluidas). */
function opsRun(): string {
  return Object.values(opsWorkflow().jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .map((step) => step.run ?? "")
    .join("\n");
}

/** Rebana la rama de una tarea: desde `<tarea>)` hasta el `;;` que la cierra. */
function taskBranch(run: string, tarea: string): string {
  // El YAML desindenta el bloque `run:`, así que la rama empieza con el
  // `case` a cualquier sangría: se busca por línea, no por columnas.
  const start = run.search(new RegExp(`^\\s*${tarea}\\)$`, "m"));
  expect(start, `falta la rama ${tarea} en ops.yml`).toBeGreaterThanOrEqual(0);
  const rest = run.slice(start).split("\n");
  // La rama acaba en el `;;` de cierre, que ops.yml escribe al final del
  // despacho (no en una línea aparte).
  let end = 1;
  while (end < rest.length && !rest[end].trimEnd().endsWith(";;")) end++;
  expect(end, `la rama ${tarea} no cierra con ;;`).toBeLessThan(rest.length);
  return rest.slice(0, end + 1).join("\n");
}

/**
 * El cuerpo de una tarea extraída: el script al que despacha su rama. La rama
 * de `ops.yml` sólo lleva el despacho (una sola convención para toda la
 * consola), así que lo que se revisa aquí es el script.
 */
function taskScript(tarea: string): string {
  const rama = taskBranch(opsRun(), tarea);
  const destino = /scripts\/ops\/[a-z0-9-]+\.sh/.exec(rama);
  expect(destino, `la rama ${tarea} no despacha a scripts/ops/`).not.toBeNull();
  return read(destino![0]);
}

/**
 * Alta de laurachvs en el VPS (T2/T5): la llave de despliegue, el servicio
 * listo para el primer build Node y el reporte de paridad de variables. Las
 * tres son idempotentes y ninguna imprime valores de secretos.
 */
describe("ops.yml: tareas nuevas del alta en el VPS", () => {
  const run = opsRun();
  const options = opsWorkflow().on?.workflow_dispatch?.inputs?.tarea?.options ?? [];

  it("las tres tareas nuevas son opciones de la lista cerrada", () => {
    for (const tarea of ["otros-deploy-key", "laurachvs-service", "env-parity"]) {
      expect(options, tarea).toContain(tarea);
    }
    // La consola sigue cerrada a propósito: nada de shell libre.
    expect(options.filter((opcion) => !/^[a-z0-9-]+$/.test(opcion))).toEqual([]);
  });

  it("otros-deploy-key autoriza la llave pública sin duplicarla y cuenta el total", () => {
    const branch = taskScript("otros-deploy-key");
    expect(branch).toContain(
      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK74zIsdnEF1vhgo0+4B+BRLiKlJjHhFNOjZRLBQrHcP otros-deploy-vps",
    );
    expect(branch).toContain("authorized_keys");
    // Idempotencia: la línea completa ya presente no se vuelve a añadir, y se
    // escribe con sudo porque el archivo quedó de root al separar el panel.
    expect(branch).toContain("sudo grep -qxF");
    expect(branch).toContain('sudo tee -a "$D/authorized_keys"');
    expect(branch).toContain("sudo chown");
    expect(branch).toMatch(/llaves autorizadas/);
    expect(branch).not.toMatch(/secrets\./);
  });

  it("laurachvs-service deja carpeta, entorno y unidad, y avisa en vez de arrancar a ciegas", () => {
    const branch = taskScript("laurachvs-service");
    // Carpeta del sitio y respaldo del build estático anterior.
    expect(branch).toContain("/srv/otros/laurachvs");
    expect(branch).toContain("dist.prev");
    // Entorno del servicio: 0600 root:root y la clave copiada en el servidor.
    expect(branch).toContain("/etc/otros/laurachvs.env");
    expect(branch).toContain("chmod 600");
    expect(branch).toContain("chown root:root");
    expect(branch).toContain("agregar PORT 3012");
    expect(branch).toContain("agregar HOST 127.0.0.1");
    expect(branch).toContain('s/^BREVO_API_KEY=//p" /etc/clinicas/goi.env');
    expect(branch).toContain("unset BREVO");
    expect(branch).toContain("agregar NOTIFY_FROM");
    expect(branch).toContain("agregar NOTIFY_TO");
    // Unidad systemd: el mismo contrato que verifica el deploy de laurachvs.
    expect(branch).toContain("EnvironmentFile=$ENVFILE");
    expect(branch).toContain("ExecStart=/usr/bin/node $D/dist/server/entry.mjs");
    expect(branch).toContain("Restart=always");
    expect(branch).toContain("RestartSec=2");
    expect(branch).toContain("id -u otros");
    expect(branch).toContain("systemctl daemon-reload");
    expect(branch).toContain("systemctl enable laurachvs.service");
    expect(branch).toMatch(/falta dist\/server\/entry\.mjs/);
    expect(branch).toMatch(/primer despliegue/);
    // Nunca imprime la clave ni la recibe por argumento.
    expect(branch).not.toMatch(/secrets\./);
    expect(branch).not.toMatch(/echo[^\n]*\$(?:\{)?BREVO/);
  });

  it("env-parity marca las variables que lee el código y no imprime valores", () => {
    const branch = taskScript("env-parity");
    const LEIDAS = [
      "CLINIC",
      "GOOGLE_SA_JSON",
      "BREVO_API_KEY",
      "EXPO_PUSH_TOKENS",
      "SUPABASE_URL",
      "SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "SHEETS_MOCK",
      "PORT",
      "HOST",
      "NOTIFY_FROM",
      "NOTIFY_TO",
    ];
    for (const nombre of LEIDAS) expect(branch, nombre).toContain(nombre);
    expect(branch).toContain("/etc/clinicas/*.env");
    expect(branch).toContain("/etc/otros/*.env");
    // Sólo nombres: `cut -f2` sería el valor.
    expect(branch).toContain("cut -d= -f1");
    expect(branch).not.toContain("-f2");
    expect(branch).toContain("AUSENTES");
  });

  it("PRESERVE: caddy-sync sigue negándose a borrar hosts en silencio", () => {
    const branch = taskScript("caddy-sync");
    expect(branch).toContain("comm -13");
    expect(branch).toMatch(/no declara estos hosts/);
  });
});

/**
 * La consola es un `case` dentro de un `run:`: una comilla mal cerrada deja el
 * workflow rojo en el servidor, no en el runner. `bash -n` lo detecta sin
 * ejecutar nada; los `${{ }}` se neutralizan porque los expande GitHub antes.
 */
describe("ops.yml: cada bloque run: es bash válido", () => {
  const conRun = Object.values(opsWorkflow().jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .filter((step) => typeof step.run === "string");

  it("todos los `run:` pasan `bash -n` con los ${{ }} neutralizados", () => {
    expect(conRun.length).toBeGreaterThan(0);
    for (const step of conRun) {
      const neutralizado = String(step.run).replace(/\$\{\{[^}]*\}\}/g, "NEUTRALIZADO");
      const resultado = spawnSync("bash", ["-n"], { input: neutralizado, encoding: "utf8" });
      expect(resultado.status, `${step.name ?? step.uses}: ${resultado.stderr}`).toBe(0);
    }
  });
});
