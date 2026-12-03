import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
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
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * La consola de operación del VPS (`ops.yml`) es una lista cerrada de tareas.
 *
 * Convivían dos convenciones: unas tareas despachaban a `scripts/ops/<tarea>.sh`
 * y otras llevaban el cuerpo inline. Este test fija una sola:
 *
 *   - la opción `tarea` es exactamente el conjunto de ramas del `case`, sin
 *     opciones huérfanas ni ramas que nadie pueda lanzar;
 *   - las tareas grandes viven en su script, y la rama sólo despacha;
 *   - todo script citado existe, vive en `scripts/ops/` y pasa `bash -n`;
 *   - los scripts comparten forma (shebang, `set -euo pipefail`, sin la
 *     indentación heredada del `run:` ni finales de línea CRLF, que rompen el
 *     propio `set` al llegar por `bash -s`);
 *   - `estado` reporta también lo que vive en `/srv/otros`, para que no mienta
 *     por omisión.
 *
 * Y las dos tareas de DNS (`dns-list`, `dns-set`) son las únicas que hablan con
 * la API de Cloudflare en vez de con el VPS: su contrato se fija con un `curl`
 * falso, sin red, para probar que `dns-list` sólo lee y que `dns-set` no toca
 * ningún registro que no sea el nombre exacto pedido.
 *
 * No toca ningún servidor: todo es texto, `bash -n` y un `curl` de mentira.
 */
const ROOT = process.cwd();
const OPS = ".github/workflows/ops.yml";
const SCRIPTS = "scripts/ops";

interface OpsStep {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}

interface OpsWorkflow {
  on?: {
    workflow_dispatch?: {
      inputs?: { tarea?: { options?: string[]; type?: string; required?: boolean } };
    };
  };
  jobs?: Record<string, { steps?: OpsStep[] }>;
}

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function opsWorkflow(): OpsWorkflow {
  return parseYaml(read(OPS)) as OpsWorkflow;
}

/** Todo el shell de la consola, en un solo texto (las ramas del `case` incluidas). */
function opsRun(): string {
  return Object.values(opsWorkflow().jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .map((step) => step.run ?? "")
    .join("\n");
}

/** Las tareas que el dueño puede lanzar, tal cual las declara el workflow. */
function tareas(): string[] {
  return opsWorkflow().on?.workflow_dispatch?.inputs?.tarea?.options ?? [];
}

interface Rama {
  tarea: string;
  cuerpo: string;
}

/**
 * Ramas del `case "$TAREA"`. El YAML desindenta el bloque `run:`, así que la
 * etiqueta de cada rama queda a dos espacios exactos: eso es justamente la
 * convención que este test vigila (misma sangría, misma forma de despachar).
 * El cuerpo es lo que sigue a la etiqueta; el `;;` puede cerrar en su propia
 * línea o al final del despacho, que es como lo escribe `ops.yml`.
 */
function ramas(): Rama[] {
  const run = opsRun();
  const inicio = run.search(/^case "\$TAREA" in$/m);
  expect(inicio, `falta el case "$TAREA" en ${OPS}`).toBeGreaterThanOrEqual(0);
  const lineas = run.slice(inicio).split("\n").slice(1);
  const lista: Rama[] = [];
  let abierta: Rama | null = null;
  for (const linea of lineas) {
    if (/^esac$/.test(linea)) break;
    if (abierta) {
      const cierra = linea.trimEnd().endsWith(";;");
      abierta.cuerpo += `${cierra ? linea.trim().slice(0, -2) : linea}\n`;
      if (cierra) abierta = null;
      continue;
    }
    const abre = /^ {2}([a-z0-9*-]+)\)\s*(.*)$/.exec(linea);
    if (!abre) continue;
    const resto = abre[2].trim();
    const rama: Rama = { tarea: abre[1], cuerpo: "" };
    lista.push(rama);
    if (resto.endsWith(";;")) {
      rama.cuerpo = `${resto.slice(0, -2).trim()}\n`;
    } else {
      if (resto !== "") rama.cuerpo = `${resto}\n`;
      abierta = rama;
    }
  }
  // El comodín `*)` no es una tarea lanzable.
  return lista.filter((rama) => rama.tarea !== "*");
}

/** Scripts de `scripts/ops/` a los que despacha una rama (o el workflow entero). */
function despachos(texto: string): string[] {
  return [...texto.matchAll(/scripts\/ops\/[a-z0-9-]+\.sh/g)].map((m) => m[0]);
}

/** El cuerpo real de una tarea: su script si despacha, o la rama si es corta. */
function cuerpoDe(tarea: string): string {
  const rama = ramas().find((r) => r.tarea === tarea);
  expect(rama, `falta la rama ${tarea} en ${OPS}`).toBeDefined();
  const destino = despachos(rama!.cuerpo)[0];
  return destino ? read(destino) : rama!.cuerpo;
}

/** Líneas que hacen algo: sin comentarios, sin blancos y sin cerrar la rama. */
function efectivas(cuerpo: string): string[] {
  return cuerpo
    .split("\n")
    .map((linea) => linea.trim())
    .filter((linea) => linea !== "" && !linea.startsWith("#") && linea !== ";;");
}

describe("ops.yml: la lista cerrada de tareas", () => {
  it("las opciones son exactamente las ramas del case (ni sobras ni faltas)", () => {
    const opciones = tareas();
    const nombres = ramas().map((rama) => rama.tarea);
    // Un repetido pasaría desapercibido al comparar conjuntos.
    expect(new Set(opciones).size, "hay tareas repetidas en la lista").toBe(opciones.length);
    expect(new Set(nombres).size, "hay ramas repetidas en el case").toBe(nombres.length);
    expect([...opciones].sort()).toEqual([...nombres].sort());
  });

  it("sigue siendo una lista cerrada: nada de shell libre como tarea", () => {
    expect(tareas().filter((tarea) => !/^[a-z0-9-]+$/.test(tarea))).toEqual([]);
  });

  it("las tareas grandes viven en su script y la rama sólo despacha", () => {
    const porTarea = new Map(ramas().map((rama) => [rama.tarea, rama.cuerpo]));
    for (const tarea of [
      "caddy-sync",
      "otros-deploy-key",
      "laurachvs-service",
      "env-parity",
      "panel-service-role",
      "dns-list",
      "dns-set",
    ]) {
      const cuerpo = porTarea.get(tarea);
      expect(cuerpo, `falta la rama ${tarea}`).toBeDefined();
      expect(cuerpo, tarea).toContain(`scripts/ops/${tarea}.sh`);
      // Una sola línea efectiva: el despacho. El resto es comentario o `;;`.
      expect(efectivas(cuerpo!), `${tarea} sigue llevando su cuerpo inline`).toHaveLength(1);
    }
  });
});

describe("ops.yml: cada despacho tiene su script", () => {
  it("toda tarea que despacha a scripts/ops/<x>.sh encuentra el archivo", () => {
    const referencias = ramas().flatMap((rama) =>
      despachos(rama.cuerpo).map((ruta) => ({ tarea: rama.tarea, ruta })),
    );
    expect(referencias.length).toBeGreaterThan(0);
    for (const { tarea, ruta } of referencias) {
      expect(existsSync(join(ROOT, ruta)), `la tarea ${tarea} despacha a ${ruta}, que no existe`).toBe(true);
    }
  });

  it("ninguna tarea despacha a un script inexistente, y todos pasan `bash -n`", () => {
    const rutas = [...new Set(despachos(opsRun()))];
    expect(rutas.length).toBeGreaterThan(0);
    for (const ruta of rutas) {
      expect(existsSync(join(ROOT, ruta)), `${OPS} cita ${ruta}, que no existe`).toBe(true);
      const resultado = spawnSync("bash", ["-n", join(ROOT, ruta)], { encoding: "utf8" });
      expect(resultado.status, `${ruta}: ${resultado.stderr}`).toBe(0);
    }
  });
});

describe("scripts/ops: todos los cuerpos se leen igual", () => {
  const archivos = readdirSync(join(ROOT, SCRIPTS))
    .filter((nombre) => nombre.endsWith(".sh"))
    .sort();

  it("hay scripts que revisar", () => {
    expect(archivos.length).toBeGreaterThan(0);
  });

  it("cada script arranca con shebang de bash y activa `set -euo pipefail`", () => {
    for (const nombre of archivos) {
      const texto = read(join(SCRIPTS, nombre));
      // Una tarea que falla a la mitad tiene que parar, no seguir escribiendo.
      expect(texto.startsWith("#!/usr/bin/env bash\n"), `${nombre}: falta el shebang`).toBe(true);
      expect(texto, `${nombre}: falta set -euo pipefail`).toContain("set -euo pipefail");
    }
  });

  it("ninguno arrastra la indentación del `run:` de ops.yml", () => {
    for (const nombre of archivos) {
      const sangradas = read(join(SCRIPTS, nombre))
        .split("\n")
        .filter((linea) => /^ {12,}\S/.test(linea));
      expect(sangradas, `${nombre}: ${sangradas[0] ?? ""}`).toEqual([]);
    }
  });

  it("ninguno usa CRLF: al llegar por `bash -s` un \\r rompe el propio `set`", () => {
    for (const nombre of archivos) {
      expect(read(join(SCRIPTS, nombre)), `${nombre} tiene finales de línea CRLF`).not.toContain("\r");
    }
  });
});

describe("ops.yml: la tarea estado no miente por omisión", () => {
  const estado = cuerpoDe("estado");

  it("revisa las clínicas, el panel y los servicios de /srv/otros", () => {
    expect(estado).toContain("systemctl is-active");
    expect(estado).toContain("clinica-*.service");
    expect(estado).toContain("panel-publiparadentistas.service");
    // Los dos que no empiezan por `clinica-`: sin nombrarlos, no aparecen.
    expect(estado).toContain("laurachvs.service");
    expect(estado).toContain("fades-form.service");
    // Y cualquier sitio nuevo de /srv/otros aparece sin tocar el workflow.
    expect(estado).toContain("/srv/otros");
  });

  it("sólo reporta: no reinicia nada ni imprime valores de entorno", () => {
    expect(estado).not.toMatch(/systemctl\s+(restart|reload|start|stop|enable|disable)/);
    expect(estado).not.toMatch(/\btee\b/);
    expect(estado).not.toMatch(/\b(?:cat|cut|sed|grep)\b[^\n]*\.env\b/);
    expect(estado).not.toMatch(/secrets\./);
  });
});


/* ------------------------------------------------------------------------- *
 * DNS de la zona publiparadentistas.com
 *
 * `dns-list` y `dns-set` no hablan con el VPS: hablan con la API de
 * Cloudflare. Su contrato se fija aquí con un `curl` falso que apunta lo que
 * se le pide y devuelve respuestas guionadas, así que no hay red ni token
 * real en ningún momento.
 * ------------------------------------------------------------------------- */

const ZONA = "64f08b253d965f40d3023bb75dcdea5f";
const IP_VPS = "130.61.140.170";
const TOKEN = "token-de-prueba-9f3a";

interface Llamada {
  metodo: string;
  url: string;
  /** Cuerpo enviado con `--data`, si lo hubo. */
  datos: string;
}

interface Corrida {
  status: number;
  stdout: string;
  stderr: string;
  /** stdout + stderr: lo que un humano vería en el log del run. */
  salida: string;
  llamadas: Llamada[];
}

const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/**
 * `curl` de mentira: apunta la llamada (`método url cuerpo`) en `llamadas` y
 * sirve la n-ésima respuesta guionada, con su código HTTP. Si la prueba hace
 * más llamadas que respuestas guionadas, la extra responde `success: false`,
 * así que ninguna llamada inesperada puede pasar por buena.
 *
 * Va como función de bash (y el script se `source`a) por dos razones: la
 * función siempre gana al `curl` del PATH, y así no hace falta que el archivo
 * falso lleve el bit de ejecución, que `chmod` no puede poner en Windows. El
 * arranque define `$LLAMADAS` y `$RESP` antes de la función.
 */
const CURL_FALSO = `curl() {
  local metodo=GET salida="" datos="" prev="" a url n code body
for a in "$@"; do
  case "$prev" in
    -X) metodo=$a ;;
    -o) salida=$a ;;
    --data) datos=$a ;;
  esac
  prev=""
  case "$a" in
    -X|-o|--data|-H|-w) prev=$a ;;
  esac
done
url="\${!#}"
n=$(( $(wc -l < "$LLAMADAS") + 1 ))
printf '%s %s %s\n' "$metodo" "$url" "$datos" >> "$LLAMADAS"
code=200
if [ -f "$RESP/$n.code" ]; then code="$(cat "$RESP/$n.code")"; fi
body="$RESP/$n.json"
if [ ! -f "$body" ]; then body="$RESP/default.json"; fi
if [ -n "$salida" ]; then cat "$body" > "$salida"; else cat "$body"; fi
printf '%s' "$code"
}
`;

interface Respuesta {
  json: unknown;
  codigo?: string;
}

/** Corre un script de `scripts/ops/` con el `curl` falso ya definido. */
function correrOps(
  script: string,
  opts: { env?: Record<string, string>; respuestas?: Respuesta[] } = {},
): Corrida {
  const dir = mkdtempSync(join(tmpdir(), "ops-dns-"));
  scratch.push(dir);
  // En Windows `join()` devuelve `\`; el script que se genera corre en bash.
  const separador = String.fromCharCode(92);
  const posix = (p: string) => p.split(separador).join("/");
  for (const sub of ["resp", "tmp"]) mkdirSync(join(dir, sub));

  writeFileSync(join(dir, "llamadas"), "");
  writeFileSync(
    join(dir, "resp", "default.json"),
    JSON.stringify({ success: false, errors: [{ code: 1, message: "respuesta no guionada" }], result: null }),
  );
  (opts.respuestas ?? []).forEach((r, i) => {
    writeFileSync(join(dir, "resp", `${i + 1}.json`), JSON.stringify(r.json));
    if (r.codigo) writeFileSync(join(dir, "resp", `${i + 1}.code`), r.codigo);
  });

  const env: Record<string, string> = {
    CLOUDFLARE_API_TOKEN: TOKEN,
    VPS_HOST: IP_VPS,
    SERVICIO: "barbara-lizaur",
    ...opts.env,
  };
  const arranque = join(dir, "run.sh");
  writeFileSync(
    arranque,
    [
      "#!/usr/bin/env bash",
      // Se limpia el entorno del runner para que la prueba de «falta el
      // secreto» no herede nada de fuera.
      "unset CLOUDFLARE_API_TOKEN VPS_HOST SERVICIO",
      `export TMPDIR="${posix(join(dir, "tmp"))}"`,
      ...Object.entries(env).map(([clave, valor]) => `export ${clave}='${valor}'`),
      `LLAMADAS="${posix(join(dir, "llamadas"))}"`,
      `RESP="${posix(join(dir, "resp"))}"`,
      CURL_FALSO,
      `source "${posix(join(ROOT, script))}"`,
      "",
    ].join("\n"),
  );

  const res = spawnSync("bash", [posix(arranque)], { cwd: ROOT, encoding: "utf8", env: { ...process.env } });
  const stdout = res.stdout ?? "";
  const stderr = res.stderr ?? "";
  const llamadas = readFileSync(join(dir, "llamadas"), "utf8")
    .split("\n")
    .filter((linea) => linea.trim() !== "")
    .map((linea) => {
      const [metodo, url, ...resto] = linea.split(" ");
      return { metodo, url, datos: resto.join(" ").trim() };
    });
  return { status: res.status ?? -1, stdout, stderr, salida: `${stdout}${stderr}`, llamadas };
}

const GET_VACIO: Respuesta = {
  json: { success: true, errors: [], result_info: { total_pages: 1 }, result: [] },
};

function ok(json: unknown): Respuesta {
  return { json: { success: true, errors: [], result: json } };
}

describe("ops.yml: las dos tareas de DNS", () => {
  it("dns-list y dns-set están en la lista cerrada y en el case", () => {
    expect(tareas()).toContain("dns-list");
    expect(tareas()).toContain("dns-set");
  });

  it("las dos despachan en una sola línea efectiva a scripts/ops/<tarea>.sh", () => {
    for (const tarea of ["dns-list", "dns-set"]) {
      const rama = ramas().find((r) => r.tarea === tarea);
      expect(rama, `falta la rama ${tarea}`).toBeDefined();
      expect(rama!.cuerpo).toContain(`scripts/ops/${tarea}.sh`);
      expect(efectivas(rama!.cuerpo), `${tarea} no sigue la convención`).toHaveLength(1);
    }
  });

  it("el token va en el entorno del paso, nunca en la línea de órdenes", () => {
    const paso = Object.values(opsWorkflow().jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .find((s) => s.name === "Ejecutar");
    expect(paso, "falta el paso `Ejecutar`").toBeDefined();
    expect(paso!.env?.CLOUDFLARE_API_TOKEN).toBe("${{ secrets.CLOUDFLARE_API_TOKEN }}");
    // La IP del VPS es el destino del A: también llega por entorno.
    expect(paso!.env?.VPS_HOST).toBe("${{ secrets.VPS_HOST }}");
    // Ninguna rama del case nombra el token: se lee del entorno, no se pasa.
    expect(opsRun()).not.toContain("CLOUDFLARE_API_TOKEN");
  });

  it("los dos scripts existen y pasan `bash -n`", () => {
    for (const tarea of ["dns-list", "dns-set"]) {
      const ruta = join(SCRIPTS, `${tarea}.sh`);
      expect(existsSync(join(ROOT, ruta)), `falta ${ruta}`).toBe(true);
      const resultado = spawnSync("bash", ["-n", join(ROOT, ruta)], { encoding: "utf8" });
      expect(resultado.status, `${ruta}: ${resultado.stderr}`).toBe(0);
    }
  });

  it("dns-set no imprime el token ni lo expande en un `echo`", () => {
    const texto = read(join(SCRIPTS, "dns-set.sh"));
    // `-x` volcaría la orden con la cabecera a cuestas.
    expect(texto).not.toMatch(/set\s+-[a-z]*x/);
    // Ninguna salida expande la variable del token; nombrarla en el mensaje de
    // error («falta el secreto CLOUDFLARE_API_TOKEN») sí vale.
    expect(texto).not.toMatch(/\b(?:echo|printf)\b[^\n]*\$\{?CLOUDFLARE_API_TOKEN/);
    expect(texto).not.toMatch(/\btee\b[^\n]*CLOUDFLARE_API_TOKEN/);
  });

  it("dns-list es sólo lectura: ningún método que mute ni cuerpo enviado", () => {
    const texto = read(join(SCRIPTS, "dns-list.sh"));
    expect(texto).not.toMatch(/-X\s*['"]?(?:POST|PUT|PATCH|DELETE)/);
    expect(texto).not.toMatch(/--data\b/);
    expect(texto).not.toMatch(/\bcurl\b[^\n]*(?:POST|PUT|PATCH|DELETE)/);
  });
});

describe("dns-list: lista la zona y no toca nada", () => {
  const pagina1 = {
    success: true,
    errors: [],
    result_info: { page: 1, per_page: 10, total_pages: 2, count: 2 },
    result: [
      { id: "2", name: "goi.publiparadentistas.com", type: "A", content: IP_VPS, proxied: false, ttl: 1 },
      { id: "1", name: "barbara-lizaur.publiparadentistas.com", type: "A", content: IP_VPS, proxied: false, ttl: 1 },
    ],
  };
  const pagina2 = {
    success: true,
    errors: [],
    result_info: { page: 2, per_page: 10, total_pages: 2, count: 1 },
    result: [
      { id: "3", name: "www.publiparadentistas.com", type: "CNAME", content: "y.pages.dev", proxied: true, ttl: 1 },
    ],
  };

  it("imprime nombre | tipo | contenido | proxied, ordenado por nombre", () => {
    const r = correrOps("scripts/ops/dns-list.sh", {
      respuestas: [{ json: pagina1 }, { json: pagina2 }],
    });
    expect(r.status, r.salida).toBe(0);
    expect(r.stdout).toContain("NOMBRE | TIPO | CONTENIDO | PROXIED");
    const filas = r.stdout
      .split("\n")
      .filter((linea) => linea.includes(" | ") && !linea.startsWith("NOMBRE"));
    expect(filas).toEqual([
      "barbara-lizaur.publiparadentistas.com | A | 130.61.140.170 | false",
      "goi.publiparadentistas.com | A | 130.61.140.170 | false",
      "www.publiparadentistas.com | CNAME | y.pages.dev | true",
    ]);
  });

  it("pagina de diez en diez y con un solo GET por página", () => {
    const r = correrOps("scripts/ops/dns-list.sh", {
      respuestas: [{ json: pagina1 }, { json: pagina2 }],
    });
    expect(r.status, r.salida).toBe(0);
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET", "GET"]);
    expect(r.llamadas[0].url).toContain(`/zones/${ZONA}/dns_records`);
    // 10 es el tope real de la API (por encima responde 8000024).
    expect(r.llamadas[0].url).toContain("per_page=10");
    expect(r.llamadas[0].url).toContain("page=1");
    expect(r.llamadas[1].url).toContain("page=2");
    expect(r.llamadas.map((l) => l.datos)).toEqual(["", ""]);
  });

  it("sin token no llama a la API y falla diciendo qué falta", () => {
    const r = correrOps("scripts/ops/dns-list.sh", { env: { CLOUDFLARE_API_TOKEN: "" } });
    expect(r.status).not.toBe(0);
    expect(r.salida).toContain("CLOUDFLARE_API_TOKEN");
    expect(r.llamadas).toEqual([]);
  });

  it("un error de la API es un fallo con su código y su mensaje", () => {
    const r = correrOps("scripts/ops/dns-list.sh", {
      respuestas: [
        { json: { success: false, errors: [{ code: 8000024, message: "Invalid per_page value" }] }, codigo: "400" },
      ],
    });
    expect(r.status).not.toBe(0);
    expect(r.salida).toContain("400");
    expect(r.salida).toContain("8000024");
    expect(r.salida).toContain("Invalid per_page value");
  });
});

describe("dns-set: idempotente y conservador", () => {
  const FQDN = "barbara-lizaur.publiparadentistas.com";
  const correcto = { id: "a-correcto", name: FQDN, type: "A", content: IP_VPS, proxied: false, ttl: 1 };

  it("si el registro ya está correcto no toca nada y lo dice", () => {
    const r = correrOps("scripts/ops/dns-set.sh", {
      respuestas: [{ json: { ...GET_VACIO.json, result: [correcto] } }],
    });
    expect(r.status, r.salida).toBe(0);
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET"]);
    expect(r.stdout).toMatch(/ya estaba correcto/);
    expect(r.stdout).toContain(FQDN);
  });

  it("si no existe registro, lo crea como A al VPS, DNS only y TTL auto", () => {
    const r = correrOps("scripts/ops/dns-set.sh", { respuestas: [GET_VACIO, ok({ id: "nuevo" })] });
    expect(r.status, r.salida).toBe(0);
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET", "POST"]);
    expect(r.llamadas[0].url).toContain(`name=${FQDN}`);
    const cuerpo = JSON.parse(r.llamadas[1].datos);
    expect(cuerpo).toEqual({ type: "A", name: FQDN, content: IP_VPS, ttl: 1, proxied: false });
    expect(r.stdout).toMatch(/creado/);
  });

  it("un CNAME u otro A se reemplaza diciendo qué había antes", () => {
    const cname = {
      id: "viejo",
      name: FQDN,
      type: "CNAME",
      content: "clinica-barbara-lizaur.pages.dev",
      proxied: false,
      ttl: 1,
    };
    const r = correrOps("scripts/ops/dns-set.sh", {
      respuestas: [{ json: { ...GET_VACIO.json, result: [cname] } }, ok({ id: "viejo" }), ok({ id: "nuevo" })],
    });
    expect(r.status, r.salida).toBe(0);
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET", "DELETE", "POST"]);
    expect(r.llamadas[1].url).toContain("/dns_records/viejo");
    expect(r.stdout).toContain("clinica-barbara-lizaur.pages.dev");
    expect(r.stdout).toMatch(/se reemplaza/);
  });

  it("sólo actúa sobre el nombre pedido: ni MX, ni TXT, ni otros hosts", () => {
    const cname = { id: "viejo", name: FQDN, type: "CNAME", content: "viejo.pages.dev", proxied: false, ttl: 1 };
    const mx = { id: "mx-ppd", name: FQDN, type: "MX", content: "mail.hostinger.com", proxied: false, ttl: 3600 };
    const otroHost = { id: "a-goi", name: "goi.publiparadentistas.com", type: "A", content: "1.2.3.4", proxied: true, ttl: 1 };
    const txt = { id: "txt-dmarc", name: "_dmarc.publiparadentistas.com", type: "TXT", content: "v=DMARC1", proxied: false, ttl: 1 };
    const r = correrOps("scripts/ops/dns-set.sh", {
      // La respuesta trae de más a propósito: el script filtra por nombre exacto.
      respuestas: [
        { json: { ...GET_VACIO.json, result: [cname, mx, otroHost, txt] } },
        ok({ id: "viejo" }),
        ok({ id: "nuevo" }),
      ],
    });
    expect(r.status, r.salida).toBe(0);
    // Un solo borrado: el CNAME del nombre pedido.
    const borrados = r.llamadas.filter((l) => l.metodo === "DELETE");
    expect(borrados).toHaveLength(1);
    expect(borrados[0].url).toContain("/dns_records/viejo");
    for (const ajeno of ["mx-ppd", "a-goi", "txt-dmarc"]) {
      expect(r.llamadas.map((l) => `${l.metodo} ${l.url}`).join("\n"), ajeno).not.toContain(ajeno);
    }
    // Y los nombra para que se vea que se vieron y se dejaron en paz.
    expect(r.stdout).toContain("mail.hostinger.com");
    expect(r.stdout).toMatch(/no se toca/);
    // Tampoco se crea un A para otro host.
    const creados = r.llamadas.filter((l) => l.metodo === "POST");
    expect(creados).toHaveLength(1);
    expect(JSON.parse(creados[0].datos).name).toBe(FQDN);
  });

  it("un A con otra IP se reemplaza, no se duplica", () => {
    const viejo = { id: "a-viejo", name: FQDN, type: "A", content: "10.0.0.9", proxied: false, ttl: 1 };
    const r = correrOps("scripts/ops/dns-set.sh", {
      respuestas: [{ json: { ...GET_VACIO.json, result: [viejo] } }, ok({ id: "a-viejo" }), ok({ id: "nuevo" })],
    });
    expect(r.status, r.salida).toBe(0);
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET", "DELETE", "POST"]);
    expect(r.stdout).toContain("10.0.0.9");
  });

  it("un registro sin id no se borra a medias: para en rojo", () => {
    const sinId = { name: FQDN, type: "CNAME", content: "viejo.pages.dev", proxied: false, ttl: 1 };
    const r = correrOps("scripts/ops/dns-set.sh", {
      respuestas: [{ json: { ...GET_VACIO.json, result: [sinId] } }],
    });
    expect(r.status).not.toBe(0);
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET"]);
  });

  it("un error de la API al borrar es un fallo en rojo, con su detalle", () => {
    const cname = { id: "viejo", name: FQDN, type: "CNAME", content: "viejo.pages.dev", proxied: false, ttl: 1 };
    const r = correrOps("scripts/ops/dns-set.sh", {
      respuestas: [
        { json: { ...GET_VACIO.json, result: [cname] } },
        { json: { success: false, errors: [{ code: 81044, message: "Record does not exist" }] }, codigo: "404" },
      ],
    });
    expect(r.status).not.toBe(0);
    expect(r.salida).toContain("81044");
    expect(r.salida).toContain("Record does not exist");
    // No se crea nada encima de un borrado que falló.
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET", "DELETE"]);
  });

  it("200 con success:false tampoco pasa por bueno", () => {
    const r = correrOps("scripts/ops/dns-set.sh", {
      respuestas: [
        { json: { success: false, errors: [{ code: 9109, message: "Unauthorized to access requested resource" }] } },
      ],
    });
    expect(r.status).not.toBe(0);
    expect(r.salida).toContain("9109");
    expect(r.llamadas.map((l) => l.metodo)).toEqual(["GET"]);
  });

  it("exige el token y la IP del VPS antes de llamar a la API", () => {
    const sinToken = correrOps("scripts/ops/dns-set.sh", { env: { CLOUDFLARE_API_TOKEN: "" } });
    expect(sinToken.status).not.toBe(0);
    expect(sinToken.salida).toContain("CLOUDFLARE_API_TOKEN");
    expect(sinToken.llamadas).toEqual([]);

    const sinIp = correrOps("scripts/ops/dns-set.sh", { env: { VPS_HOST: "" } });
    expect(sinIp.status).not.toBe(0);
    expect(sinIp.salida).toContain("VPS_HOST");
    expect(sinIp.llamadas).toEqual([]);
  });

  it("no inventa hosts: un SERVICIO con forma inválida no toca la zona", () => {
    const r = correrOps("scripts/ops/dns-set.sh", { env: { SERVICIO: "clinica-kp-dental/x" } });
    expect(r.status).not.toBe(0);
    expect(r.salida).toContain("SERVICIO");
    expect(r.llamadas).toEqual([]);
  });

  it("nunca imprime el token", () => {
    const r = correrOps("scripts/ops/dns-set.sh", { respuestas: [GET_VACIO, ok({ id: "nuevo" })] });
    expect(r.status, r.salida).toBe(0);
    expect(r.salida).not.toContain(TOKEN);
  });
});
