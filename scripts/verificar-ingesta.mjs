#!/usr/bin/env node
/**
 * Verificación de ingesta: comprueba contra la hoja REAL que un lead se escribe, que
 * la fila aparece donde debe y que las columnas son las que el código espera.
 *
 * Los tests con dobles prueban que sabemos armar la petición. Esto prueba otra
 * cosa: que Google la acepta, que la pestaña existe con ese nombre exacto, que
 * la fila 1 tiene las columnas declaradas y que la cuenta de servicio conserva
 * el acceso. Es el hueco por el que se colaron los leads de Bárbara: la hoja
 * tenía otras columnas y nadie se enteró hasta que un lead real quedó sin fecha.
 *
 * Qué hace, por clínica:
 *   1. manda un lead marcado `VERIFICACION-<fecha>` al endpoint de producción
 *   2. busca esa marca en TODAS las pestañas de la hoja y anota dónde cayó
 *   3. comprueba que la fila lleva nombre, móvil, slug y fecha
 *   4. borra las filas que creó — solo las que llevan su marca
 *
 * Uso:
 *   node scripts/verificar-ingesta.mjs                 # todas las clínicas
 *   node scripts/verificar-ingesta.mjs barbara-lizaur  # una
 *   node scripts/verificar-ingesta.mjs --sin-borrar    # deja las filas (diagnóstico)
 *
 * Necesita GOOGLE_SA_JSON (lectura y borrado de la hoja). No necesita la clave
 * de Brevo: el aviso por correo lo manda el propio endpoint.
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";

const CLINICAS = [
  { clínica: "barbara-lizaur", host: "barbara-lizaur-cd.publiparadentistas.com", slug: "implantes", hoja: "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0" },
  { clínica: "kp-dental", host: "kp-dental.publiparadentistas.com", slug: "moratalaz", hoja: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U" },
  { clínica: "fades", host: "fades.publiparadentistas.com", slug: "implantes", hoja: "1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk" },
  { clínica: "goi", host: "goi.publiparadentistas.com", slug: "estetica", hoja: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q" },
  { clínica: "dentalara", host: "dentalara.publiparadentistas.com", slug: "implantes", hoja: "1TaTVk-G-WGbAHD_JEVXnxX68ukNaJeNFxYJN-gm9MxU" },
  { clínica: "sanchez-arranz", host: "sanchez-arranz.publiparadentistas.com", slug: "implantes", hoja: "1ed8OE99TxnyLEQvlZCS_2f344UvcYBUgJkrS01vVLxU" },
  { clínica: "doctor-touron", host: "doctor-touron.publiparadentistas.com", slug: "implantes", hoja: "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE" },
  { clínica: "trinidad-fonolla", host: "trinidad-fonolla.publiparadentistas.com", slug: "ortodoncia", hoja: "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y" },
];

// Pestañas que nunca reciben leads: se leen igual, pero no se esperan.
const PESTANAS_AJENAS = /M[ÉE]TRICAS|GLOSARIO|CONFIGURACION|WHATSAPP|INSPO/i;

const args = process.argv.slice(2);
const sinBorrar = args.includes("--sin-borrar");
const filtro = args.find((a) => !a.startsWith("--"));

function leerEnv() {
  if (process.env.GOOGLE_SA_JSON) return JSON.parse(process.env.GOOGLE_SA_JSON);
  // Comodidad local: el .env del repo, nunca en CI.
  const texto = readFileSync(new URL("../.env", import.meta.url), "utf8");
  const linea = texto.split(/\r?\n/).find((l) => l.startsWith("GOOGLE_SA_JSON="));
  if (!linea) throw new Error("falta GOOGLE_SA_JSON");
  return JSON.parse(linea.slice("GOOGLE_SA_JSON=".length).trim().replace(/^"|"$/g, ""));
}

function leerClaveBrevo() {
  if (process.env.BREVO_API_KEY) return process.env.BREVO_API_KEY;
  try {
    const texto = readFileSync(new URL("../.env", import.meta.url), "utf8");
    const lineas = texto.split(String.fromCharCode(10));
    const linea = lineas.find((l) => l.startsWith("BREVO_API_KEY="));
    return linea ? linea.slice("BREVO_API_KEY=".length).trim().replace(/^"|"$/g, "") : null;
  } catch {
    return null;
  }
}

const sa = leerEnv();
const BREVO = leerClaveBrevo();
const b64 = (s) => Buffer.from(s).toString("base64url");

async function token() {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      exp: ahora + 3600,
      iat: ahora,
    }),
  )}`;
  const firma = crypto.createSign("RSA-SHA256").update(cabecera).sign(sa.private_key.replace(/\\n/g, "\n"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cabecera}.${firma.toString("base64url")}`,
    }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`sin token: ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token;
}

const sheets = async (ruta, accessToken, init) => {
  // Google limita lecturas por minuto. Sin reintento, un 429 se leeria como
  // "la hoja no tiene nada" y dejaria una fila sin borrar: eso paso.
  for (let intento = 0; intento < 3; intento += 1) {
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${ruta}`, {
      ...init,
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", ...(init?.headers ?? {}) },
    });
    const cuerpo = await r.json().catch(() => ({}));
    const cuota = r.status === 429 || r.status >= 500;
    if (!cuota || intento === 2) return { ok: r.ok, estado: r.status, cuerpo };
    await new Promise((espera) => setTimeout(espera, 15000));
  }
  throw new Error("inalcanzable");
};

async function comprobar(clinica, accessToken, marca) {
  const resultado = { clínica: clinica.clínica, marca, hallazgos: [], problema: null };

  // 1. El lead entra por el endpoint de producción, igual que un lead real.
  // Google limita lecturas por minuto: si responde 429 se espera y se reintenta,
  // porque una verificación que falla por su propio ritmo enseña a ignorarla.
  const enviar = () => fetch(`https://${clinica.host}/api/lead`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clinic: clinica.clínica,
      clinicSlug: clinica.clínica,
      slug: clinica.slug,
      nombre: marca,
      telefono: "600000000",
      // Cuatro clínicas exigen horario; las demás lo ignoran.
      horario: "manana",
      consent: true,
      test: true,
    }),
  });
  let respuesta = await enviar();
  let cuerpo = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok && /429|RESOURCE_EXHAUSTED|502/.test(JSON.stringify(cuerpo))) {
    await new Promise((r) => setTimeout(r, 20000));
    respuesta = await enviar();
    cuerpo = await respuesta.json().catch(() => ({}));
    resultado.reintento = true;
  }
  resultado.post = respuesta.status;
  if (!respuesta.ok || cuerpo.ok !== true) {
    resultado.problema = `el endpoint respondió ${respuesta.status}: ${JSON.stringify(cuerpo).slice(0, 120)}`;
    return resultado;
  }

  // La escritura en la hoja es asíncrona respecto de la respuesta en algunos
  // adaptadores: se le da margen antes de dudar.
  await new Promise((r) => setTimeout(r, 4000));

  // 2. El correo: Brevo registra el envío con la marca en el asunto.
  if (BREVO) {
    // Brevo tarda entre 15 y 40 s en registrar el evento: se sondea hasta un
    // minuto en vez de mirar una sola vez.
    const buscar = async () => {
      const r = await fetch("https://api.brevo.com/v3/smtp/statistics/events?limit=100&sort=desc", {
        headers: { "api-key": BREVO, accept: "application/json" },
      });
      const j = await r.json().catch(() => ({}));
      return (j.events ?? []).filter((e) => String(e.subject ?? "").includes(marca));
    };
    let eventos = [];
    for (let intento = 0; intento < 7; intento += 1) {
      await new Promise((r) => setTimeout(r, 10000));
      eventos = await buscar();
      if (eventos.some((e) => e.event === "delivered" || e.event === "hard_bounce")) break;
    }
    resultado.correo = {
      enviado: eventos.length > 0,
      entregado: eventos.some((e) => e.event === "delivered"),
      fallido: eventos.some((e) => e.event === "hard_bounce" || e.event === "blocked" || e.event === "invalid"),
      buzones: [...new Set(eventos.map((e) => e.email))],
    };
    if (!resultado.correo.enviado) {
      resultado.problema = `${resultado.problema ?? ""} el aviso por correo no aparece en Brevo`.trim();
    } else if (resultado.correo.fallido) {
      resultado.problema = `${resultado.problema ?? ""} el correo rebotó: ${resultado.correo.buzones.join(", ")}`.trim();
    }
  }

  // 3. Se busca la marca en todas las pestañas.
  const meta = await sheets(clinica.hoja, accessToken);
  if (!meta.ok) {
    resultado.problema = `no se pudo leer la hoja (${meta.estado}): ${JSON.stringify(meta.cuerpo).slice(0, 120)}`;
    return resultado;
  }
  const pestanas = (meta.cuerpo.sheets ?? []).map((s) => s.properties);

  for (const p of pestanas) {
    const lectura = await sheets(
      `${clinica.hoja}/values/${encodeURIComponent(p.title)}!A1:AF400`,
      accessToken,
    );
    if (!lectura.ok) {
      resultado.problema = `no se pudo leer la pestaña ${p.title} (${lectura.estado}); la fila puede haber quedado escrita`;
      continue;
    }
    const filas = lectura.cuerpo.values ?? [];
    const indice = filas.findIndex((f) => f.some((c) => String(c).includes(marca)));
    if (indice < 0) continue;

    const fila = filas[indice];
    const cabecera = (filas[0] ?? []).map((c) => String(c).toUpperCase());
    resultado.hallazgos.push({
      // Solo se exige una columna si la pestaña la declara en su fila 1: la
      // pestaña de campaña del dueño no tiene SLUG, y no debe tenerlo.
      columnas: cabecera,
      pestana: p.title,
      sheetId: p.sheetId,
      fila: indice + 1,
      datos: fila,
      esperada: !PESTANAS_AJENAS.test(p.title),
    });
  }

  if (resultado.hallazgos.length === 0) {
    resultado.problema = "la marca no aparece en ninguna pestaña: el lead no llegó a la hoja";
    return resultado;
  }
  if (!resultado.hallazgos.some((h) => h.esperada)) {
    resultado.problema = "la marca cayó solo en pestañas que no reciben leads";
  }

  // 3. La fila tiene que llevar sus datos, no solo el nombre.
  for (const h of resultado.hallazgos) {
    const texto = h.datos.join(" ").toLowerCase();
    const faltan = [];
    const tiene = (nombre) => (h.columnas ?? []).some((c) => c.includes(nombre));
    if (tiene("MÓVIL") || tiene("MOVIL")) {
      if (!/6\d{8}/.test(h.datos.join(" "))) faltan.push("móvil");
    }
    if (tiene("SLUG") && !texto.includes(clinica.slug)) faltan.push("slug");
    if (!/\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/.test(h.datos.join(" "))) faltan.push("fecha");
    if (faltan.length) {
      resultado.problema = `fila sin ${faltan.join(", ")} en ${h.pestana}`;
      h.faltan = faltan;
    }
  }

  // 4. Se borra lo que creó la verificación, de abajo hacia arriba para no desordenar
  // los índices. Solo filas que contienen su marca.
  if (!sinBorrar) {
    resultado.borradas = 0;
    for (const h of [...resultado.hallazgos].sort((a, b) => b.fila - a.fila)) {
      const r = await sheets(`${clinica.hoja}:batchUpdate`, accessToken, {
        method: "POST",
        body: JSON.stringify({
          requests: [
            {
              deleteDimension: {
                range: { sheetId: h.sheetId, dimension: "ROWS", startIndex: h.fila - 1, endIndex: h.fila },
              },
            },
          ],
        }),
      });
      if (r.ok) resultado.borradas += 1;
      else resultado.problema = `${resultado.problema ?? ""} no se pudo borrar en ${h.pestana}: ${JSON.stringify(r.cuerpo).slice(0, 90)}`.trim();
    }
  }
  return resultado;
}

const marca = `VERIFICACION-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
const objetivo = filtro ? CLINICAS.filter((c) => c.clínica === filtro) : CLINICAS;
if (objetivo.length === 0) {
  console.error(`no existe la clínica "${filtro}". Opciones: ${CLINICAS.map((c) => c.clínica).join(", ")}`);
  process.exit(2);
}

const accessToken = await token();
console.log(`verificación ${marca} · ${objetivo.length} clínica(s)${sinBorrar ? " · sin borrar" : ""}\n`);

let fallos = 0;
for (const clinica of objetivo) {
  const r = await comprobar(clinica, accessToken, marca);
  await new Promise((espera) => setTimeout(espera, 3000));
  const donde = r.hallazgos.map((h) => `${h.pestana} (fila ${h.fila})`).join(" + ") || "—";
  if (r.problema) {
    fallos += 1;
    console.log(`✗ ${r.clínica.padEnd(18)} POST ${r.post} · ${donde}`);
    console.log(`   ${r.problema}`);
  } else {
    const correo = r.correo
      ? r.correo.enviado ? `correo ${r.correo.entregado ? "entregado" : "enviado"} a ${r.correo.buzones.length} buzón(es)` : "correo NO enviado"
      : "correo sin comprobar (falta BREVO_API_KEY)";
    console.log(`✓ ${r.clínica.padEnd(18)} POST ${r.post} · ${donde} · ${correo} · borradas ${r.borradas ?? 0}`);
  }
}

console.log(`\n${objetivo.length - fallos}/${objetivo.length} en verde`);
// Si alguna fila quedó sin borrar, hay que decirlo: la hoja es del dueño.
const pendientes = sinBorrar ? objetivo.length : 0;
if (pendientes) console.log(`AVISO: ${pendientes} fila(s) de la verificación quedaron en las hojas (--sin-borrar).`);
process.exit(fallos === 0 ? 0 : 1);
