#!/usr/bin/env node
/**
 * `npm run smoke:build` — probar el build NUEVO antes de desplegarlo.
 *
 *   npm run smoke:build                 # según clinicas-afectadas.mjs
 *   npm run smoke:build -- kp-dental    # forzar una clínica
 *   npm run smoke:build -- --todas      # forzar todas las que tengan landing
 *
 * Diferencia con `npm run smoke`: aquél apunta a producción (el build ya
 * desplegado); éste compila, sirve el resultado en local con las credenciales
 * reales y prueba ESE build. Es la prueba antes de subir.
 *
 * El alcance no lo decide una lista paralela: se pregunta a
 * `scripts/clinicas-afectadas.mjs`, la misma función que usa el despliegue,
 * así las dos decisiones no pueden discrepar. Si no sabe atribuir un archivo,
 * responde ALL; por eso un cambio compartido prueba las siete landings.
 *
 * Las filas de prueba se escriben en la hoja real (con `?test=1`, así que el
 * aviso va sólo a buzones internos). No se borran aquí: `run.mjs` las reporta
 * con su id y su teléfono, y se limpian con `npm run smoke:limpiar`.
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { LANDINGS } from "./landings.config.mjs";

const RAIZ = process.cwd();
const ENTRY = path.join(RAIZ, "dist", "server", "entry.mjs");

const argv = process.argv.slice(2);
const forzarTodas = argv.includes("--todas");
const forzadas = argv.filter((a) => !a.startsWith("--"));

/** Variables del `.env` del repo, para que el servidor local vea lo mismo que el VPS. */
function cargarEnvLocal() {
  const ruta = path.join(RAIZ, ".env");
  if (!fs.existsSync(ruta)) return {};
  const env = {};
  for (const linea of fs.readFileSync(ruta, "utf8").split(/\r?\n/)) {
    if (!linea.includes("=") || linea.trim().startsWith("#")) continue;
    const i = linea.indexOf("=");
    const clave = linea.slice(0, i).trim();
    if (!clave) continue;
    env[clave] = linea.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
  return env;
}

/** Archivos tocados: lo no confirmado y lo que va por delante de origin/main. */
function archivosCambiados() {
  const sinConfirmar = spawnSync("git", ["status", "--porcelain"], { cwd: RAIZ, encoding: "utf8" });
  const contraMain = spawnSync("git", ["diff", "--name-only", "origin/main...HEAD"], { cwd: RAIZ, encoding: "utf8" });
  const archivos = new Set();
  for (const linea of (sinConfirmar.stdout ?? "").split("\n")) {
    const limpia = linea.slice(3).trim();
    if (limpia) archivos.add(limpia);
  }
  for (const linea of (contraMain.stdout ?? "").split("\n")) {
    if (linea.trim()) archivos.add(linea.trim());
  }
  return [...archivos];
}

/** Pregunta al mismo script que decide el despliegue. */
function clinicasSegunDiff() {
  const archivos = archivosCambiados();
  if (archivos.length === 0) return { valor: "NONE", motivo: "no hay cambios respecto a origin/main" };
  const salida = spawnSync(process.execPath, ["scripts/clinicas-afectadas.mjs", ...archivos], {
    cwd: RAIZ,
    encoding: "utf8",
  });
  const lineas = (salida.stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const motivo = (salida.stderr ?? "").trim();
  if (lineas.length === 0) return { valor: "ALL", motivo: motivo || "la decisión no devolvió nada" };
  if (lineas.length === 1 && (lineas[0] === "ALL" || lineas[0] === "NONE")) {
    return { valor: lineas[0], motivo };
  }
  return { valor: lineas, motivo };
}

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function esperarServidor(url, limiteMs) {
  const fin = Date.now() + limiteMs;
  while (Date.now() < fin) {
    try {
      const r = await fetch(url, { redirect: "manual" });
      if (r.status >= 200 && r.status < 500) return true;
    } catch {
      /* todavía no escucha */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** Clinicas con landing declarada, en el orden del config. */
function clinicasConLanding() {
  const porClinica = new Map();
  for (const landing of LANDINGS) {
    if (!porClinica.has(landing.clinica)) porClinica.set(landing.clinica, []);
    porClinica.get(landing.clinica).push(landing);
  }
  return porClinica;
}

async function main() {
  const decision = forzarTodas
    ? { valor: "ALL", motivo: "forzado con --todas" }
    : forzadas.length > 0
      ? { valor: forzadas, motivo: "forzado en la línea de comandos" }
      : clinicasSegunDiff();

  const porClinica = clinicasConLanding();

  if (decision.valor === "NONE") {
    console.log(`smoke:build · nada que probar: ${decision.motivo || "el cambio no afecta a ninguna landing"}`);
    return 0;
  }

  const pedidas = decision.valor === "ALL" ? [...porClinica.keys()] : decision.valor;
  const alcance = pedidas.filter((c) => porClinica.has(c));
  // Se deja constancia del alcance resuelto para que `npm run desplegar` sepa si
  // hay algo que probar en producción o si el cambio no toca ninguna landing.
  try {
    fs.mkdirSync(path.join(RAIZ, ".git"), { recursive: true });
    fs.writeFileSync(
      path.join(RAIZ, ".git", "smoke-alcance.json"),
      JSON.stringify({ alcance, motivo: decision.motivo ?? "", hora: Date.now(), veredicto: "verde" }, null, 2) + "\n",
    );
  } catch {
    /* el alcance es una ayuda para desplegar; si no se puede escribir, no pasa nada */
  }
  const sinLanding = pedidas.filter((c) => !porClinica.has(c));
  for (const c of sinLanding) {
    console.log(`smoke:build · ${c}: sin landing declarada en landings.config.mjs, se omite`);
  }
  if (alcance.length === 0) {
    console.log("smoke:build · ninguna clínica afectada tiene landing declarada");
    return 0;
  }

  console.log(`smoke:build · alcance: ${alcance.join(", ")} (${decision.motivo || "según el diff"})`);
  console.log("smoke:build · compilando (npm run build:node)…");
  const build = spawnSync("npm", ["run", "build:node"], { cwd: RAIZ, stdio: "inherit", shell: process.platform === "win32" });
  if (build.status !== 0) {
    console.log("smoke:build · ROJO: el build falló, no se prueba nada");
    return 1;
  }
  if (!fs.existsSync(ENTRY)) {
    console.log(`smoke:build · ROJO: el build no dejó ${path.relative(RAIZ, ENTRY)}`);
    return 1;
  }

  const envLocal = cargarEnvLocal();
  let rojas = 0;
  const filas = [];
  const resumenes = [];
  let hijo = null;

  const apagar = () => {
    if (hijo && !hijo.killed) {
      hijo.kill();
      hijo = null;
    }
  };
  process.on("exit", apagar);
  process.on("SIGINT", () => {
    apagar();
    process.exit(130);
  });

  for (const clinica of alcance) {
    const puerto = await puertoLibre();
    const landings = porClinica.get(clinica);
    console.log(`\nsmoke:build · ${clinica} en http://localhost:${puerto}`);

    hijo = spawn(process.execPath, [ENTRY], {
      cwd: RAIZ,
      env: { ...envLocal, ...process.env, CLINIC: clinica, PORT: String(puerto), HOST: "127.0.0.1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const salidaServidor = [];
    hijo.stdout.on("data", (d) => salidaServidor.push(String(d)));
    hijo.stderr.on("data", (d) => salidaServidor.push(String(d)));

    const listo = await esperarServidor(`http://localhost:${puerto}${landings[0].ruta}`, 45_000);
    if (!listo) {
      console.log(`smoke:build · ROJO: el servidor de ${clinica} no respondió en 45 s`);
      console.log(salidaServidor.join("").split("\n").slice(-6).join("\n"));
      apagar();
      rojas++;
      continue;
    }

    const argumentos = landings.map((l) => `--url-${l.clave}=http://localhost:${puerto}`);
    // Un solo correo por corrida: cada clínica se prueba con el resumen apagado.
    const corrida = spawnSync(process.execPath, ["smoke/run.mjs", ...argumentos, "--sin-correo", clinica], {
      cwd: RAIZ,
      encoding: "utf8",
    });
    if (corrida.stdout) process.stdout.write(corrida.stdout);
    if (corrida.stderr) process.stderr.write(corrida.stderr);
    resumenes.push(String(corrida.stdout ?? ""));
    if (corrida.status !== 0) rojas++;
    filas.push({ clinica, puerto });
    apagar();
  }

  console.log("\nsmoke:build · resumen");
  for (const { clinica, puerto } of filas) console.log(`  · ${clinica}: probado contra el build nuevo en el puerto ${puerto}`);
  if (rojas > 0) {
    console.log(`smoke:build · ROJO: ${rojas} clínica(s) con alguna landing en rojo. No desplegar.`);
  } else {
    console.log("smoke:build · VERDE: el build nuevo se comportó en todas las landings probadas.");
    console.log("  Recuerda limpiar las filas de prueba: npm run smoke:limpiar");
  }

  // Un solo correo por corrida: las clínicas se probaron con el correo apagado.
  try {
    const { enviarResumenCorrida, commitCorto } = await import("./resumen.mjs");
    const enviado = await enviarResumenCorrida({
      resultados: [],
      veredicto: rojas > 0 ? "ROJO" : "verde",
      commit: commitCorto(RAIZ),
      env: { ...envLocal, ...process.env },
      textoExtra: resumenes.join("\n"),
    });
    console.log(
      enviado?.enviado
        ? "smoke:build · resumen enviado a los buzones internos"
        : `smoke:build · resumen no enviado (${enviado?.motivo ?? "sin BREVO_API_KEY"})`,
    );
  } catch (error) {
    console.log(`smoke:build · el correo de resumen falló: ${error?.message ?? error}`);
  }

  return rojas > 0 ? 1 : 0;
}

main()
  .then((codigo) => process.exit(codigo))
  .catch((error) => {
    console.log(`smoke:build · ROJO: ${error?.message ?? error}`);
    process.exit(1);
  });
