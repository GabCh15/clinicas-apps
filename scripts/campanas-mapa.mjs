/**
 * Compara CAMPAIGN_LABELS (código) con las campañas que existen hoy en Meta.
 *
 *   node scripts/campanas-mapa.mjs           → informe
 *   node scripts/campanas-mapa.mjs --json    → solo el JSON de lo que falta
 *
 * Necesita META_ADS_TOKEN en el entorno. No escribe nada: informa.
 */
import fs from "node:fs";

const ARCHIVO = "functions/api/_lib/campanas.ts";
const CUENTAS = {
  "barbara-lizaur": "act_2481806949006088",
  dentalara: "act_1399834758314341",
  "doctor-touron": "act_979967101184867",
  goi: "act_895761574683975",
  "kp-dental": "act_1731633664661123",
  "lahera-dental": "act_1666583078313270",
  "sanchez-arranz": "act_769203887761682",
  "trinidad-fonolla": "act_2764933137201911",
  fades: "act_874454464986719",
};

const token = process.env.META_ADS_TOKEN || process.env.META_TOKEN;
if (!token) {
  console.log("falta META_ADS_TOKEN en el entorno");
  process.exit(1);
}

const codigo = fs.readFileSync(ARCHIVO, "utf8");
const mapa = {};
for (const m of codigo.matchAll(/"(\d{6,})"\s*:\s*"([^"]+)"/g)) mapa[m[1]] = m[2];

const nuevas = [];
const vistas = new Set();
let total = 0;

for (const [clinica, cuenta] of Object.entries(CUENTAS)) {
  const url = `https://graph.facebook.com/v21.0/${cuenta}/campaigns?fields=name,effective_status,created_time&limit=100&access_token=${token}`;
  const r = await fetch(url);
  const j = await r.json();
  if (j.error) {
    console.log(`${clinica} (${cuenta}): ERROR ${j.error.code} · ${String(j.error.message).slice(0, 70)}`);
    continue;
  }
  for (const c of j.data ?? []) {
    total++;
    vistas.add(c.id);
    if (!mapa[c.id]) nuevas.push({ clinica, cuenta, id: c.id, nombre: c.name, estado: c.effective_status, creada: c.created_time?.slice(0, 10) });
  }
}

const activas = nuevas.filter((n) => n.estado === "ACTIVE");
const historicas = nuevas.filter((n) => n.estado !== "ACTIVE" && n.estado !== "DELETED" && n.estado !== "ARCHIVED");

console.log(`campañas en Meta: ${total} · con etiqueta: ${total - nuevas.length} · sin etiqueta: ${nuevas.length}`);
console.log(`
ACTIVAS sin etiqueta (esto es lo que hay que arreglar): ${activas.length}`);
for (const n of activas.sort((a, b) => a.clinica.localeCompare(b.clinica))) {
  console.log(`   ${n.clinica.padEnd(18)} ${n.id}  ${n.nombre}`);
}
if (historicas.length) {
  console.log(`
históricas sin etiqueta (pausadas: no urge, sus leads ya están migrados): ${historicas.length}`);
}
const obsoletas = Object.keys(mapa).filter((id) => !vistas.has(id));
if (obsoletas.length) {
  console.log(`\netiquetas de campañas que ya no aparecen en su cuenta: ${obsoletas.length}`);
  obsoletas.forEach((id) => console.log(`   ${id}  ${mapa[id]}`));
}
if (process.argv.includes("--json")) {
  console.log("\n" + JSON.stringify(sinEtiqueta.map((n) => ({ id: n.id, nombre: n.nombre, clinica: n.clinica })), null, 1));
}
