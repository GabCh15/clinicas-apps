#!/usr/bin/env node
/**
 * Los desplegables de las hojas de leads: verificar y aplicar el estándar.
 *
 *   node scripts/hojas/desplegables.mjs verificar
 *   node scripts/hojas/desplegables.mjs aplicar [slug...]
 *   node scripts/hojas/desplegables.mjs fecha-cita [slug...]
 *
 * Estándar (ver docs/hojas-desplegables.md):
 *   V ¿AGENDADO?       Sí|No
 *   W RECORDATORIO 24H Sí|No
 *   X ¿ACUDIÓ?         Sí|No|No, no avisa|No, reagenda|No, cancela
 *   Y ¿COMPRÓ?         Sí|No
 *   Z ¿COMPRÓ MÁS?     Sí|No
 *   AA FORMA DE PAGO   Prontopago|Financia|Por tto realizado|Otro
 *   U  FECHA CITA      calendario (DATE_IS_VALID), con `fecha-cita`
 *
 * `aplicar` copia la validación CON COLOR desde la fila 2 de la plantilla
 * INICIALES: se trae su pestaña LEADS como pestaña temporal (sheets.copyTo viaja
 * con los chips de color), se pega esa fila sobre toda la columna con
 * PASTE_DATA_VALIDATION —que NO escribe valores— y se borra la temporal.
 * `setDataValidation` solo no sirve: copia la regla y deja las opciones sin color.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const RAIZ = path.resolve(import.meta.dirname, "../..");
const PLANTILLA = "1pQunUkNVIseq1ol2yTRkkcA7vuQMHdM516CtQ7kTCrQ";

const LIBROS = {
  "kp-dental": "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U",
  "barbara-lizaur": "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0",
  "doctor-touron": "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE",
  "trinidad-fonolla": "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y",
  goi: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q",
  "lahera-dental": "1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o",
  INICIALES: PLANTILLA,
};

const COLUMNAS = { U: 20, V: 21, W: 22, X: 23, Y: 24, Z: 25, AA: 26 };
const ESPERADO = {
  V: "Sí|No",
  W: "Sí|No",
  X: "Sí|No|No, no avisa|No, reagenda|No, cancela",
  Y: "Sí|No|Pendiente de Responder",
  Z: "Sí|No",
};

const LETRA = (indice) => String.fromCharCode(65 + indice);

function entorno() {
  const texto = fs.readFileSync(path.join(RAIZ, ".env"), "utf8");
  const pares = texto.split(/\r?\n/).filter((l) => l.includes("=") && !l.trim().startsWith("#"));
  return Object.fromEntries(pares.map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
  }));
}

async function token() {
  const sa = JSON.parse(entorno().GOOGLE_SA_JSON);
  const b64 = (s) => Buffer.from(s).toString("base64url");
  const ahora = Math.floor(Date.now() / 1000);
  const jwt = b64(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    exp: ahora + 3600,
    iat: ahora,
  }));
  const firma = crypto.createSign("RSA-SHA256").update(jwt).sign(sa.private_key).toString("base64url");
  const respuesta = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${jwt}.${firma}` }),
  });
  return (await respuesta.json()).access_token;
}

const cabeceras = (t) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });

/**
 * Lectura con reintentos: Sheets devuelve 429 y fallos sueltos con cierta
 * frecuencia, y una lectura perdida no debe parecer una hoja rota.
 */
async function leer(url, h, intentos = 4) {
  let ultimo;
  for (let i = 1; i <= intentos; i += 1) {
    const respuesta = await fetch(url, { headers: h });
    if (respuesta.ok) return respuesta.json();
    ultimo = respuesta;
    if (respuesta.status !== 429 && respuesta.status < 500) return respuesta.json();
    await new Promise((listo) => setTimeout(listo, 600 * 2 ** (i - 1)));
  }
  throw new Error(`Sheets respondió HTTP ${ultimo?.status} al leer`);
}

/** Pestaña LEADS de un libro: `{ sheetId, filas, filtro }`, o `null`. */
async function pestañaLeads(id, h) {
  const campos = encodeURIComponent("sheets.properties(title,sheetId,gridProperties(rowCount)),sheets.basicFilter");
  const datos = await leer(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=${campos}`, h);
  const hoja = (datos.sheets ?? []).find((s) => s.properties.title === "LEADS");
  if (!hoja) return null;
  return { sheetId: hoja.properties.sheetId, filas: hoja.properties.gridProperties?.rowCount ?? 1000, filtro: hoja.basicFilter };
}

/**
 * Reglas distintas de una columna y cuántas celdas tiene cada una.
 *
 * Se lee SIEMPRE una sola columna: en una fila, `includeGridData` comprime el
 * array `values` cuando hay celdas vacías y los índices por posición mienten.
 */
async function reglasDeColumna(id, letra, h, filas) {
  const rango = encodeURIComponent(`LEADS!${letra}2:${letra}${filas}`);
  const campos = encodeURIComponent("sheets(properties(title),data(rowData(values(dataValidation))))");
  const datos = await leer(`https://sheets.googleapis.com/v4/spreadsheets/${id}?includeGridData=true&ranges=${rango}&fields=${campos}`, h);
  const bloque = (datos.sheets ?? []).find((s) => s.properties?.title === "LEADS") ?? datos.sheets?.[0];
  const cuenta = {};
  for (const fila of bloque?.data?.[0]?.rowData ?? []) {
    const dv = fila.values?.[0]?.dataValidation;
    const clave = (dv?.condition?.values ?? []).map((v) => v.userEnteredValue).join("|") || "(sin desplegable)";
    cuenta[clave] = (cuenta[clave] ?? 0) + 1;
  }
  return cuenta;
}

/**
 * Calendario en `FECHA CITA` (columna `U`), en toda la columna.
 *
 * No corrige valores: lo que no sea una fecha se queda marcado, que es como la
 * clínica ve que escribió algo que no encaja.
 */
async function fechaCita(h, objetivos) {
  const regla = { condition: { type: "DATE_IS_VALID" }, showCustomUi: true };
  for (const slug of objetivos) {
    const id = LIBROS[slug];
    if (!id) { console.log(`${slug}: no existe`); continue; }
    const hoja = await pestañaLeads(id, h);
    if (!hoja) { console.log(`${slug}: sin LEADS`); continue; }
    if (hoja.filtro) {
      await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, { method: "POST", headers: h, body: JSON.stringify({ requests: [{ clearBasicFilter: { sheetId: hoja.sheetId } }] }) });
    }
    const respuesta = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, {
      method: "POST", headers: h, body: JSON.stringify({ requests: [{ setDataValidation: {
        range: { sheetId: hoja.sheetId, startRowIndex: 1, endRowIndex: hoja.filas, startColumnIndex: COLUMNAS.U, endColumnIndex: COLUMNAS.U + 1 },
        rule: regla,
      } }] }),
    });
    let repuesto = true;
    if (hoja.filtro) {
      repuesto = (await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, { method: "POST", headers: h, body: JSON.stringify({ requests: [{ setBasicFilter: { filter: hoja.filtro } }] }) })).ok;
    }
    const nota = hoja.filtro ? (repuesto ? " · filtro repuesto" : " · OJO: el filtro no se pudo reponer") : "";
    console.log(`${slug.padEnd(18)} ${respuesta.ok ? `calendario en U2:U${hoja.filas}${nota}` : `HTTP ${respuesta.status}`}`);
  }
}

async function verificar(h) {
  let desviadas = 0;
  for (const [slug, id] of Object.entries(LIBROS)) {
    try {
    const hoja = await pestañaLeads(id, h);
    if (!hoja) { console.log(`${slug.padEnd(18)} sin pestaña LEADS`); continue; }
    const salida = [];
    for (const [letra, esperado] of Object.entries(ESPERADO)) {
      const cuenta = await reglasDeColumna(id, letra, h, hoja.filas);
      const claves = Object.keys(cuenta);
      if (claves.length === 1 && claves[0] === esperado) { salida.push(`${letra}:ok`); continue; }
      desviadas += 1;
      const detalle = claves.map((k) => `${cuenta[k]}×${k === "(sin desplegable)" ? "—" : k.slice(0, 26)}`).join(" + ");
      salida.push(`${letra}:${detalle}`);
    }
    console.log(`${slug.padEnd(18)} ${salida.join("  ")}`);
    } catch (error) {
      desviadas += 1;
      console.log(`${slug.padEnd(18)} no se pudo leer: ${String(error?.message ?? error).slice(0, 90)}`);
    }
  }
  console.log(desviadas === 0 ? "\ntodas las columnas con una sola regla y la correcta" : `\n${desviadas} columnas desviadas`);
  return desviadas;
}

async function aplicar(h, objetivos) {  const metaPlantilla = await (await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${PLANTILLA}?fields=${encodeURIComponent("sheets.properties(title,sheetId)")}`, { headers: h })).json();
  const gidPlantilla = (metaPlantilla.sheets ?? []).find((s) => s.properties.title === "LEADS").properties.sheetId;

  for (const slug of objetivos) {
    const id = LIBROS[slug];
    if (!id) { console.log(`${slug}: no existe`); continue; }
    const hoja = await pestañaLeads(id, h);
    if (!hoja) { console.log(`${slug}: sin LEADS`); continue; }

    // La pestaña copiada viaja con los chips de color; una regla suelta no.
    const copia = await (await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${PLANTILLA}/sheets/${gidPlantilla}:copyTo`, {
      method: "POST", headers: h, body: JSON.stringify({ destinationSpreadsheetId: id }),
    })).json();
    if (typeof copia.sheetId !== "number") { console.log(`${slug}: no se pudo copiar la plantilla`, JSON.stringify(copia).slice(0, 120)); continue; }

    const peticiones = Object.values(COLUMNAS).map((indice) => ({ copyPaste: {
      source: { sheetId: copia.sheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: indice, endColumnIndex: indice + 1 },
      destination: { sheetId: hoja.sheetId, startRowIndex: 1, endRowIndex: hoja.filas, startColumnIndex: indice, endColumnIndex: indice + 1 },
      pasteType: "PASTE_DATA_VALIDATION",
      pasteOrientation: "NORMAL",
    } }));
    peticiones.push({ deleteSheet: { sheetId: copia.sheetId } });

    // Las filas que oculta un filtro NO aceptan cambios de validación por API:
    // la escritura devuelve 200 y la regla no cambia. Hay que quitar el filtro,
    // escribir y reponerlo con sus mismos criterios.
    if (hoja.filtro) {
      await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, { method: "POST", headers: h, body: JSON.stringify({ requests: [{ clearBasicFilter: { sheetId: hoja.sheetId } }] }) });
    }
    const respuesta = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, { method: "POST", headers: h, body: JSON.stringify({ requests: peticiones }) });
    let repuesto = true;
    if (hoja.filtro) {
      const vuelta = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, { method: "POST", headers: h, body: JSON.stringify({ requests: [{ setBasicFilter: { filter: hoja.filtro } }] }) });
      repuesto = vuelta.ok;
    }
    const filtro = hoja.filtro ? (repuesto ? " · filtro repuesto" : " · OJO: el filtro no se pudo reponer") : "";
    console.log(`${slug.padEnd(18)} ${respuesta.ok ? `validación copiada de la plantilla${filtro}` : `HTTP ${respuesta.status} ${(await respuesta.text()).slice(0, 120)}`}`);
  }
}

const h = cabeceras(await token());
const [orden, ...resto] = process.argv.slice(2);
if (orden === "aplicar") {
  await aplicar(h, resto.length ? resto : Object.keys(LIBROS));
  await verificar(h);
} else if (orden === "fecha-cita") {
  await fechaCita(h, resto.length ? resto : Object.keys(LIBROS));
} else {
  await verificar(h);
}
