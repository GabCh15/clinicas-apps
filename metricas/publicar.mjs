/**
 * Publicación de la tabla de métricas en Google Sheets (T7) y caché
 * `_CONTACTADOS` (S4).
 *
 * Todas las funciones aceptan un cliente de Sheets inyectable (`deps.cliente`)
 * para probar sin red. El cliente por defecto obtiene el token con
 * `obtenerTokenGoogle` (`GOOGLE_SA_JSON` o el token OAuth local de `gdrive`).
 *
 * Antes de tocar la hoja:
 *   1. escribe el snapshot del contenido previo;
 *   2. valida el cuadre TOTAL = campañas + SIN CAMPAÑA;
 *   3. valida Coste = Gasto / cantidad;
 *   4. aplica el guardrail anti-pérdida de leads publicados.
 * Si el contenido ya coincide con la tabla nueva no escribe (idempotente).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { CABECERA_METRICAS } from "./agregar.mjs";
import { obtenerTokenGoogle } from "./leads.mjs";

export const TAB_CACHE_CONTACTADOS = "_CONTACTADOS";
export const TAB_METRICAS_PRUEBA = "MÉTRICAS PRUEBA";
export const CABECERA_CACHE_CONTACTADOS = Object.freeze([
  "ID",
  "PACIENTE",
  "VEREDICTO",
  "EVIDENCIA",
  "METODO",
  "TEXTO_HASH",
  "FECHA",
]);

const TOLERANCIA = 0.01 + 1e-9;
const HOJA_URL = "https://sheets.googleapis.com/v4/spreadsheets";

export class ErrorPublicacion extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ErrorPublicacion";
    this.code = code;
    this.details = details;
  }
}

const rangoTab = (tab, sufijo) =>
  `'${String(tab).replace(/'/g, "''")}'!${sufijo}`;

const normalizarEtiqueta = (valor) =>
  String(valor ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();

function normalizarCabecera(valor) {
  return normalizarEtiqueta(valor)
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function numeroDe(valor) {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).trim();
  if (texto === "" || texto === "-") return null;
  const normalizado = texto.includes(",") && !texto.includes(".")
    ? texto.replace(/\./g, "").replace(",", ".")
    : texto.replace(/,/g, "");
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? numero : null;
}

function redondear(valor, decimales = 2) {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
}

function esFilaVacia(fila) {
  return !Array.isArray(fila) || fila.every((celda) => String(celda ?? "").trim() === "");
}

function recortarFilasVacias(filas) {
  const salida = Array.isArray(filas) ? filas.map((fila) => (Array.isArray(fila) ? fila : [])) : [];
  while (salida.length > 0 && esFilaVacia(salida[salida.length - 1])) salida.pop();
  return salida;
}

/* --------------------------------------------------------------------------
 * Cliente HTTP de Google Sheets (API v4)
 * ------------------------------------------------------------------------ */

export function crearClienteSheetsApi({
  accessToken = null,
  obtenerToken = null,
  fetch: buscar = globalThis.fetch,
} = {}) {
  if (typeof buscar !== "function") {
    throw new Error("crearClienteSheetsApi: falta la función fetch");
  }

  const token = async () => {
    if (typeof accessToken === "string" && accessToken !== "") return accessToken;
    if (typeof obtenerToken === "function") return obtenerToken();
    throw new Error("crearClienteSheetsApi: falta accessToken u obtenerToken");
  };

  const pedir = async (url, init = {}) => {
    for (let intento = 0; intento < 3; intento += 1) {
      const tokenActual = await token();
      const respuesta = await buscar(url, {
        ...init,
        headers: {
          authorization: `Bearer ${tokenActual}`,
          "content-type": "application/json",
          accept: "application/json",
          ...(init.headers ?? {}),
        },
      });
      const cuerpo = await respuesta.json().catch(() => null);
      if (respuesta.ok) return cuerpo ?? {};
      const cuota = respuesta.status === 429 || respuesta.status >= 500;
      if (!cuota || intento === 2) {
        const error = new Error(
          `Sheets respondió ${respuesta.status}: ${JSON.stringify(cuerpo).slice(0, 200)}`,
        );
        error.status = respuesta.status;
        error.body = cuerpo;
        throw error;
      }
      await new Promise((esperar) => setTimeout(esperar, 1000 * (intento + 1)));
    }
    throw new Error("Sheets: reintentos agotados");
  };

  return {
    async obtenerHojas(sheetId) {
      const cuerpo = await pedir(
        `${HOJA_URL}/${sheetId}?fields=sheets.properties(sheetId,title)`,
        { method: "GET" },
      );
      return (cuerpo.sheets ?? []).map((hoja) => ({
        sheetId: hoja?.properties?.sheetId,
        title: hoja?.properties?.title,
      }));
    },
    async leerValores(sheetId, rango) {
      const cuerpo = await pedir(
        `${HOJA_URL}/${sheetId}/values/${encodeURIComponent(rango)}`,
        { method: "GET" },
      );
      return Array.isArray(cuerpo.values) ? cuerpo.values : [];
    },
    async limpiar(sheetId, rango) {
      await pedir(
        `${HOJA_URL}/${sheetId}/values/${encodeURIComponent(rango)}:clear`,
        { method: "POST", body: JSON.stringify({}) },
      );
    },
    async escribir(sheetId, rango, values) {
      await pedir(
        `${HOJA_URL}/${sheetId}/values/${encodeURIComponent(rango)}?valueInputOption=RAW`,
        { method: "PUT", body: JSON.stringify({ values }) },
      );
    },
    async loteEstructura(sheetId, requests) {
      await pedir(`${HOJA_URL}/${sheetId}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({ requests }),
      });
    },
    async agregarHoja(sheetId, titulo) {
      const cuerpo = await pedir(`${HOJA_URL}/${sheetId}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: titulo } } }],
        }),
      });
      return cuerpo?.replies?.[0]?.addSheet?.properties?.sheetId ?? null;
    },
  };
}

export function crearClienteSheetsDesdeEntorno(env = process.env) {
  let promesaToken = null;
  const obtenerToken = () => {
    if (!promesaToken) {
      promesaToken = obtenerTokenGoogle({ env }).catch((error) => {
        promesaToken = null;
        throw error;
      });
    }
    return promesaToken;
  };
  return crearClienteSheetsApi({ obtenerToken });
}

let clientePorDefecto = null;

function resolverCliente(deps = {}) {
  if (deps?.cliente) return deps.cliente;
  if (!clientePorDefecto) clientePorDefecto = crearClienteSheetsDesdeEntorno();
  return clientePorDefecto;
}

/* --------------------------------------------------------------------------
 * Lectura / publicación
 * ------------------------------------------------------------------------ */

export async function leerPestania(sheetId, tab, deps = {}) {
  const cliente = resolverCliente(deps);
  const values = await cliente.leerValores(sheetId, rangoTab(tab, "A:ZZ"));
  const filas = Array.isArray(values) ? values : [];
  const header = Array.isArray(filas[0]) ? filas[0] : [];
  const rows = recortarFilasVacias(filas.slice(1));
  return { header, rows };
}

function resolverTabla(tabla) {
  if (Array.isArray(tabla)) {
    const [cabecera = [], ...filas] = tabla;
    return { cabecera, filas };
  }
  if (tabla && Array.isArray(tabla.cabecera) && Array.isArray(tabla.filas)) {
    return { cabecera: tabla.cabecera, filas: tabla.filas };
  }
  if (tabla && Array.isArray(tabla.filas)) {
    return { cabecera: CABECERA_METRICAS, filas: tabla.filas };
  }
  throw new ErrorPublicacion(
    "metrics-tabla-invalida",
    "la tabla a publicar debe traer cabecera y filas",
  );
}

function buscarFilaPorEtiqueta(filas, etiqueta) {
  const buscada = normalizarEtiqueta(etiqueta);
  return filas.findIndex((fila) => normalizarEtiqueta(fila?.[2]) === buscada);
}

function validarCuadreTotal(tabla) {
  const filas = tabla.filas;
  const indiceTotal = buscarFilaPorEtiqueta(filas, "TOTAL");
  if (indiceTotal < 0) {
    throw new ErrorPublicacion(
      "metrics-cuadre-total",
      "la tabla no tiene fila TOTAL para validar el cuadre",
    );
  }
  const total = filas[indiceTotal] ?? [];
  const filasSumadas = filas.slice(0, indiceTotal);
  const columnas = [8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  const diferencias = [];
  for (const columna of columnas) {
    let suma = 0;
    for (const fila of filasSumadas) {
      const valor = numeroDe(fila?.[columna]);
      if (valor !== null) suma += valor;
    }
    suma = redondear(suma, 4);
    const declarado = numeroDe(total[columna]) ?? 0;
    if (Math.abs(declarado - suma) > TOLERANCIA) {
      diferencias.push({
        columna,
        cabecera: CABECERA_METRICAS[columna],
        total: declarado,
        sumaFilas: suma,
      });
    }
  }
  if (diferencias.length > 0) {
    throw new ErrorPublicacion(
      "metrics-cuadre-total",
      `la fila TOTAL no cuadra con campañas + SIN CAMPAÑA: ${diferencias
        .map((d) => `${d.cabecera} ${d.total} != ${d.sumaFilas}`)
        .join(", ")}`,
      { diferencias },
    );
  }
  return { indiceTotal, filaTotal: total };
}

function validarCuadreCoste(tabla, filaTotal) {
  const filas = tabla.filas;
  const indiceCoste = buscarFilaPorEtiqueta(filas, "Coste");
  if (indiceCoste < 0) {
    throw new ErrorPublicacion(
      "metrics-cuadre-coste",
      "la tabla no tiene fila Coste para validar el cuadre",
    );
  }
  const filaCoste = filas[indiceCoste] ?? [];
  const gasto = numeroDe(filaTotal?.[19]);
  if (gasto === null || gasto <= 0) return indiceCoste;

  const diferencias = [];
  for (const columna of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
    const cantidad = numeroDe(filaTotal?.[columna]);
    if (cantidad === null || cantidad <= 0) continue;
    const esperado = gasto / cantidad;
    const declarado = numeroDe(filaCoste[columna]);
    if (declarado === null || Math.abs(declarado - esperado) > TOLERANCIA) {
      diferencias.push({
        columna,
        cabecera: CABECERA_METRICAS[columna],
        coste: declarado,
        esperado: redondear(esperado, 2),
      });
    }
  }
  if (diferencias.length > 0) {
    throw new ErrorPublicacion(
      "metrics-cuadre-coste",
      `la fila Coste no cuadra con Gasto / cantidad: ${diferencias
        .map((d) => `${d.cabecera} ${d.coste} != ${d.esperado}`)
        .join(", ")}`,
      { diferencias },
    );
  }
  return indiceCoste;
}

function indiceCabecera(header, aliases) {
  const normalizadas = (Array.isArray(header) ? header : []).map(normalizarCabecera);
  for (const alias of aliases) {
    const indice = normalizadas.indexOf(normalizarCabecera(alias));
    if (indice >= 0) return indice;
  }
  return -1;
}

function leadsPublicadosPrevios(header, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const idxNombreHeader = indiceCabecera(header, ["Nombre"]);
  const idxLeadsHeader = indiceCabecera(header, ["Leads"]);
  const idxNombre = idxNombreHeader >= 0 ? idxNombreHeader : 2;
  const idxLeads = idxLeadsHeader >= 0 ? idxLeadsHeader : 8;
  const total = rows.find((fila) => normalizarEtiqueta(fila?.[idxNombre]) === "TOTAL");
  if (!total) return null;
  const leads = numeroDe(total[idxLeads]);
  return leads === null ? null : leads;
}

function construirMatriz(tabla) {
  const { cabecera, filas } = tabla;
  const cabeceraDes = Array.from({ length: 24 }, (_, indice) => {
    if (indice === 0) return "";
    const valor = cabecera?.[indice];
    return valor === null || valor === undefined ? "" : valor;
  });

  const filasDes = filas.map((fila) => {
    const esConversion = normalizarEtiqueta(fila?.[2]) === "% CONVERSION";
    const salida = new Array(24).fill("");
    for (let columna = 1; columna < 24; columna += 1) {
      let valor = fila?.[columna];
      if (valor === null || valor === undefined) valor = "";
      if (esConversion && columna >= 5 && columna <= 15 && typeof valor === "number") {
        valor = Number.isFinite(valor) ? redondear(valor / 100, 6) : "";
      }
      salida[columna] = valor;
    }
    return salida;
  });

  return [cabeceraDes, ...filasDes];
}

function normalizarCeldaComparacion(valor) {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "number") {
    return Number.isFinite(valor) ? String(Math.round(valor * 1e9) / 1e9) : "";
  }
  const texto = String(valor);
  const limpio = texto.trim();
  if (limpio !== "" && /^-?\d+(?:\.\d+)?$/.test(limpio)) {
    return String(Math.round(Number(limpio) * 1e9) / 1e9);
  }
  return texto;
}

function matricesIguales(a, b) {
  const filasA = recortarFilasVacias(a);
  const filasB = recortarFilasVacias(b);
  if (filasA.length !== filasB.length) return false;
  const maxColumnas = Math.max(
    0,
    ...filasA.map((fila) => fila.length),
    ...filasB.map((fila) => fila.length),
  );
  for (let i = 0; i < filasA.length; i += 1) {
    for (let j = 0; j < maxColumnas; j += 1) {
      if (
        normalizarCeldaComparacion(filasA[i]?.[j]) !==
        normalizarCeldaComparacion(filasB[i]?.[j])
      ) {
        return false;
      }
    }
  }
  return true;
}

function repeatCell(sheetId, startRow, endRow, startCol, endCol, cell, fields) {
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: startRow,
        endRowIndex: endRow,
        startColumnIndex: startCol,
        endColumnIndex: endCol,
      },
      cell,
      fields,
    },
  };
}

const ANCHOS_COLUMNAS = Object.freeze([
  44, 115, 263, 100, 100, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 100, 100, 100, 100, 100, 100, 100,
  100, 100, 100,
]);

const FMT_ALINEACION = "userEnteredFormat(horizontalAlignment,verticalAlignment,wrapStrategy)";
const FMT_TAMANO = "userEnteredFormat.textFormat.fontSize";
const FMT_NUMERO = "userEnteredFormat.numberFormat";

function dimension(sheetId, dimension, start, end, pixelSize) {
  return {
    updateDimensionProperties: {
      range: { sheetId, dimension, startIndex: start, endIndex: end },
      properties: { pixelSize },
      fields: "pixelSize",
    },
  };
}

function alineacion(sheetId, startRow, endRow, startCol, endCol, horizontal) {
  return repeatCell(
    sheetId,
    startRow,
    endRow,
    startCol,
    endCol,
    {
      userEnteredFormat: {
        horizontalAlignment: horizontal,
        verticalAlignment: "MIDDLE",
        wrapStrategy: "OVERFLOW_CELL",
      },
    },
    FMT_ALINEACION,
  );
}

function tamanoFuente(sheetId, startRow, endRow, startCol, endCol, fontSize) {
  return repeatCell(
    sheetId,
    startRow,
    endRow,
    startCol,
    endCol,
    { userEnteredFormat: { textFormat: { fontSize } } },
    FMT_TAMANO,
  );
}

function numero(sheetId, startRow, endRow, startCol, endCol, pattern) {
  return repeatCell(
    sheetId,
    startRow,
    endRow,
    startCol,
    endCol,
    { userEnteredFormat: { numberFormat: { type: pattern.includes("%") ? "PERCENT" : pattern.includes("€") ? "CURRENCY" : "NUMBER", pattern } } },
    FMT_NUMERO,
  );
}

/**
 * Formato canónico (réplica del que quedó formateado a mano en Lahera):
 * anchos de columna y altos de fila, cabecera azul chica centrada con wrap,
 * datos con tamaño 10 (B/D/E en 8), números centrados, € y ROAS a la derecha,
 * TOTAL gris 0.93, Coste/%/Diagnóstico gris 0.95 (Diagnóstico en 8), nota en
 * cursiva 8; todo alineado al medio.
 */
function construirRequestsFormato(sheetId, matriz) {
  const etiqueta = (indice) => normalizarEtiqueta(matriz[indice]?.[2]);
  const idxTotal = matriz.findIndex((_, i) => i > 0 && etiqueta(i) === "TOTAL");
  const idxCoste = matriz.findIndex((_, i) => i > 0 && etiqueta(i) === "COSTE");
  const idxConversion = matriz.findIndex((_, i) => i > 0 && etiqueta(i) === "% CONVERSION");
  const idxDiagnostico = matriz.findIndex((_, i) => i > 0 && etiqueta(i) === "DIAGNOSTICO");
  const idxNota = matriz.findIndex((_, i) => i > 0 && etiqueta(i) === "NOTA DE ATRIBUCION");
  const finDatos = idxTotal >= 0 ? idxTotal : matriz.length;

  const requests = [
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    },
    ...ANCHOS_COLUMNAS.map((px, i) => dimension(sheetId, "COLUMNS", i, i + 1, px)),
    dimension(sheetId, "ROWS", 0, 1, 34),
  ];
  const finTabla =
    (idxDiagnostico >= 0 ? idxDiagnostico : idxCoste >= 0 ? idxCoste : finDatos - 1) + 1;
  if (finTabla > 1) requests.push(dimension(sheetId, "ROWS", 1, finTabla, 22));

  // Cabecera
  requests.push(
    repeatCell(
      sheetId,
      0,
      1,
      0,
      24,
      {
        userEnteredFormat: {
          backgroundColor: { red: 0.15, green: 0.27, blue: 0.35 },
          textFormat: {
            bold: true,
            foregroundColor: { red: 1, green: 1, blue: 1 },
            fontSize: 8,
          },
          horizontalAlignment: "CENTER",
          verticalAlignment: "MIDDLE",
          wrapStrategy: "WRAP",
        },
      },
      "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)",
    ),
  );

  // Filas de datos
  if (finDatos > 1) {
    requests.push(
      alineacion(sheetId, 1, finDatos, 0, 24, "LEFT"),
      alineacion(sheetId, 1, finDatos, 5, 16, "CENTER"),
      alineacion(sheetId, 1, finDatos, 16, 22, "RIGHT"),
      tamanoFuente(sheetId, 1, finDatos, 0, 24, 10),
      tamanoFuente(sheetId, 1, finDatos, 1, 2, 8),
      tamanoFuente(sheetId, 1, finDatos, 3, 5, 8),
      numero(sheetId, 1, finDatos, 5, 16, "#,##0"),
      numero(sheetId, 1, finDatos, 16, 20, "#,##0.00 €"),
      numero(sheetId, 1, finDatos, 20, 22, "0.00"),
    );
  }

  // TOTAL
  if (idxTotal >= 0) {
    requests.push(
      repeatCell(
        sheetId,
        idxTotal,
        idxTotal + 1,
        0,
        24,
        {
          userEnteredFormat: {
            backgroundColor: { red: 0.93, green: 0.93, blue: 0.93 },
            textFormat: { bold: true, fontSize: 10 },
            verticalAlignment: "MIDDLE",
          },
        },
        "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      ),
      alineacion(sheetId, idxTotal, idxTotal + 1, 0, 24, "LEFT"),
      alineacion(sheetId, idxTotal, idxTotal + 1, 5, 16, "CENTER"),
      alineacion(sheetId, idxTotal, idxTotal + 1, 16, 22, "RIGHT"),
      numero(sheetId, idxTotal, idxTotal + 1, 5, 16, "#,##0"),
      numero(sheetId, idxTotal, idxTotal + 1, 16, 20, "#,##0.00 €"),
      numero(sheetId, idxTotal, idxTotal + 1, 20, 22, "0.00"),
    );
  }

  // Coste / % conversión / Diagnóstico
  for (const indice of [idxCoste, idxConversion, idxDiagnostico]) {
    if (indice < 0) continue;
    requests.push(
      repeatCell(
        sheetId,
        indice,
        indice + 1,
        0,
        24,
        {
          userEnteredFormat: {
            backgroundColor: { red: 0.95, green: 0.95, blue: 0.95 },
            textFormat: { bold: true },
            verticalAlignment: "MIDDLE",
          },
        },
        "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      ),
    );
  }
  if (idxCoste >= 0) {
    requests.push(
      tamanoFuente(sheetId, idxCoste, idxCoste + 1, 0, 24, 10),
      alineacion(sheetId, idxCoste, idxCoste + 1, 0, 24, "LEFT"),
      alineacion(sheetId, idxCoste, idxCoste + 1, 5, 16, "CENTER"),
      numero(sheetId, idxCoste, idxCoste + 1, 5, 16, "#,##0.00 €"),
    );
  }
  if (idxConversion >= 0) {
    requests.push(
      tamanoFuente(sheetId, idxConversion, idxConversion + 1, 0, 24, 10),
      alineacion(sheetId, idxConversion, idxConversion + 1, 0, 24, "LEFT"),
      alineacion(sheetId, idxConversion, idxConversion + 1, 5, 16, "CENTER"),
      numero(sheetId, idxConversion, idxConversion + 1, 5, 16, "0.0%"),
    );
  }
  if (idxDiagnostico >= 0) {
    requests.push(
      tamanoFuente(sheetId, idxDiagnostico, idxDiagnostico + 1, 0, 24, 8),
      alineacion(sheetId, idxDiagnostico, idxDiagnostico + 1, 0, 24, "LEFT"),
    );
  }

  // Nota de atribución
  if (idxNota >= 0) {
    requests.push(
      repeatCell(
        sheetId,
        idxNota,
        idxNota + 1,
        0,
        24,
        {
          userEnteredFormat: {
            textFormat: { italic: true, fontSize: 8 },
            verticalAlignment: "BOTTOM",
          },
        },
        "userEnteredFormat(textFormat,verticalAlignment)",
      ),
    );
  }

  return requests;
}

/** Reaplica sólo el formato canónico a una pestaña existente (sin tocar valores). */
export async function formatearTab({ sheetId, tab } = {}, deps = {}) {
  const cliente = resolverCliente(deps);
  const hojas = await cliente.obtenerHojas(sheetId);
  const hoja = (hojas ?? []).find((h) => h.title === tab);
  if (!hoja) {
    throw new ErrorPublicacion("metrics-tab-missing", `la pestaña "${tab}" no existe en la hoja ${sheetId}`);
  }
  const values = await cliente.leerValores(sheetId, rangoTab(tab, "A1:Z"));
  const matriz = Array.isArray(values) ? values : [];
  const requests = construirRequestsFormato(hoja.sheetId, matriz);
  await cliente.loteEstructura(sheetId, requests);
  return { formatted: true, filas: matriz.length };
}

export async function publicarMetricas(
  { sheetId, tab, tabla, snapshotPath } = {},
  deps = {},
) {
  if (!sheetId || !tab) {
    throw new ErrorPublicacion(
      "metrics-argumentos-invalidos",
      "publicarMetricas requiere sheetId y tab",
    );
  }
  const cliente = resolverCliente(deps);
  const tablaNormalizada = resolverTabla(tabla);

  // Una pestaña MÉTRICAS PRUEBA ausente se crea recién al escribir (después de
  // validar); si ya existe se lee tal cual, sin tocar su estructura.
  const esTabPrueba = tab === TAB_METRICAS_PRUEBA;
  let existeTabPrueba = true;
  if (esTabPrueba) {
    const hojas = await cliente.obtenerHojas(sheetId);
    existeTabPrueba = (hojas ?? []).some((h) => h.title === tab);
  }

  // 1. Leer el estado actual y guardar el snapshot ANTES de validar o tocar nada.
  const { header, rows } = existeTabPrueba
    ? await leerPestania(sheetId, tab, { cliente })
    : { header: [], rows: [] };
  if (snapshotPath) {
    await mkdir(dirname(snapshotPath), { recursive: true });
    await writeFile(
      snapshotPath,
      `${JSON.stringify(
        {
          sheetId,
          tab,
          capturedAt: new Date().toISOString(),
          header,
          rows,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }

  // 2. Cuadres bloqueantes.
  const { filaTotal } = validarCuadreTotal(tablaNormalizada);
  validarCuadreCoste(tablaNormalizada, filaTotal);

  // 3. Guardrail anti-pérdida contra lo ya publicado en el tab: tolera bajas
  //    de hasta un 10 % (dedupe legítimo) y bloquea sólo caídas mayores.
  const leadsPrevios = leadsPublicadosPrevios(header, rows);
  const leadsNuevos = numeroDe(filaTotal?.[8]) ?? 0;
  const minimoLeads = leadsPrevios === null ? null : Math.floor(leadsPrevios * 0.9);
  if (leadsPrevios !== null && leadsPrevios > 0 && leadsNuevos < minimoLeads) {
    throw new ErrorPublicacion(
      "metrics-regression",
      `la corrida nueva tiene menos leads que lo publicado (${leadsNuevos} < ${minimoLeads}; publicado ${leadsPrevios})`,
      { publicado: leadsPrevios, nuevo: leadsNuevos, minimo: minimoLeads },
    );
  }

  // 4. Idempotencia por contenido.
  const matriz = construirMatriz(tablaNormalizada);
  const actual = [header, ...rows];
  if (matricesIguales(actual, matriz)) {
    return { written: false, snapshotPath: snapshotPath ?? null, filas: matriz.length };
  }

  // 5. Resolver la pestaña y escribir + formatear.
  const hojas = await cliente.obtenerHojas(sheetId);
  let hoja = (hojas ?? []).find((h) => h.title === tab);
  if (!hoja) {
    if (!esTabPrueba) {
      throw new ErrorPublicacion(
        "metrics-tab-missing",
        `la pestaña "${tab}" no existe en la hoja ${sheetId}`,
      );
    }
    const sheetIdNuevo = await cliente.agregarHoja(sheetId, tab);
    hoja = { sheetId: sheetIdNuevo, title: tab };
  }

  await cliente.limpiar(sheetId, rangoTab(tab, "A:ZZ"));
  await cliente.escribir(sheetId, rangoTab(tab, "A1"), matriz);
  const requests = construirRequestsFormato(hoja.sheetId, matriz);
  await cliente.loteEstructura(sheetId, requests);

  return { written: true, snapshotPath: snapshotPath ?? null, filas: matriz.length };
}

/* --------------------------------------------------------------------------
 * Caché _CONTACTADOS
 * ------------------------------------------------------------------------ */

function indicesCache(header) {
  const normalizada = (Array.isArray(header) ? header : []).map(normalizarCabecera);
  const indice = (nombre, respaldo) => {
    const encontrado = normalizada.indexOf(normalizarCabecera(nombre));
    return encontrado >= 0 ? encontrado : respaldo;
  };
  return {
    id: indice("ID", 0),
    paciente: indice("PACIENTE", 1),
    veredicto: indice("VEREDICTO", 2),
    evidencia: indice("EVIDENCIA", 3),
    metodo: indice("METODO", 4),
    textoHash: indice("TEXTO_HASH", 5),
    fecha: indice("FECHA", 6),
  };
}

const textoCelda = (valor) =>
  valor === null || valor === undefined ? "" : String(valor);

function extraerFilasCache(values) {
  const filas = Array.isArray(values) ? values : [];
  if (filas.length <= 1) return [];
  const indices = indicesCache(filas[0]);
  const salida = [];
  for (let i = 1; i < filas.length; i += 1) {
    const fila = filas[i];
    if (!Array.isArray(fila)) continue;
    const id = textoCelda(fila[indices.id]).trim();
    if (id === "") continue;
    salida.push({
      id,
      paciente: textoCelda(fila[indices.paciente]),
      veredicto: textoCelda(fila[indices.veredicto]).trim(),
      evidencia: textoCelda(fila[indices.evidencia]),
      metodo: textoCelda(fila[indices.metodo]).trim(),
      textoHash: textoCelda(fila[indices.textoHash]).trim(),
      fecha: textoCelda(fila[indices.fecha]).trim(),
    });
  }
  return salida;
}

function filaCacheAArreglo(fila) {
  return [
    fila.id,
    fila.paciente ?? "",
    fila.veredicto ?? "",
    fila.evidencia ?? "",
    fila.metodo ?? "",
    fila.textoHash ?? "",
    fila.fecha ?? "",
  ];
}

export async function leerCacheContactados(sheetId, deps = {}) {
  const cliente = resolverCliente(deps);
  const hojas = await cliente.obtenerHojas(sheetId);
  if (!(hojas ?? []).some((hoja) => hoja.title === TAB_CACHE_CONTACTADOS)) {
    return new Map();
  }
  const values = await cliente.leerValores(
    sheetId,
    rangoTab(TAB_CACHE_CONTACTADOS, "A:ZZ"),
  );
  const cache = new Map();
  for (const fila of extraerFilasCache(values)) {
    cache.set(fila.id, {
      veredicto: fila.veredicto,
      evidencia: fila.evidencia === "" ? null : fila.evidencia,
      metodo: fila.metodo,
      textoHash: fila.textoHash,
      fecha: fila.fecha,
    });
  }
  return cache;
}

function normalizarEntradasCache(entradas, fechaPorDefecto) {
  const items = [];
  const agregar = (idClave, valor) => {
    if (valor === null || valor === undefined) return;
    if (typeof valor === "string") {
      const id = textoCelda(idClave ?? valor).trim();
      if (id !== "") {
        items.push({
          id,
          paciente: "",
          veredicto: valor,
          evidencia: "",
          metodo: "",
          textoHash: "",
          fecha: fechaPorDefecto,
        });
      }
      return;
    }
    if (typeof valor !== "object") return;
    const id = textoCelda(valor.id ?? idClave ?? "").trim();
    if (id === "") return;
    items.push({
      id,
      paciente: textoCelda(valor.paciente ?? valor.nombre ?? ""),
      veredicto: textoCelda(valor.veredicto ?? "").trim(),
      evidencia: textoCelda(valor.evidencia ?? ""),
      metodo: textoCelda(valor.metodo ?? "").trim(),
      textoHash: textoCelda(valor.textoHash ?? valor.hash ?? "").trim(),
      fecha: textoCelda(valor.fecha ?? fechaPorDefecto ?? "").trim(),
    });
  };

  if (entradas instanceof Map) {
    for (const [id, valor] of entradas) agregar(id, valor);
  } else if (Array.isArray(entradas)) {
    for (const valor of entradas) agregar(valor?.id ?? "", valor);
  } else if (entradas && typeof entradas === "object") {
    for (const [id, valor] of Object.entries(entradas)) agregar(id, valor);
  }
  return items;
}

export async function guardarCacheContactados(sheetId, entradas, deps = {}) {
  const cliente = resolverCliente(deps);
  const fechaHoy = (deps.fecha ?? new Date().toISOString()).slice(0, 10);
  const items = normalizarEntradasCache(entradas, fechaHoy);

  const hojas = await cliente.obtenerHojas(sheetId);
  const existe = (hojas ?? []).some((hoja) => hoja.title === TAB_CACHE_CONTACTADOS);
  let values = [];
  if (!existe) {
    await cliente.agregarHoja(sheetId, TAB_CACHE_CONTACTADOS);
  } else {
    values = await cliente.leerValores(sheetId, rangoTab(TAB_CACHE_CONTACTADOS, "A:ZZ"));
  }

  const filas = extraerFilasCache(values).map((fila) => ({ ...fila }));
  const porId = new Map();
  filas.forEach((fila, indice) => {
    if (!porId.has(fila.id)) porId.set(fila.id, indice);
  });

  for (const item of items) {
    const indice = porId.get(item.id);
    if (indice !== undefined) {
      const previa = filas[indice];
      if (normalizarEtiqueta(previa.metodo) === "MANUAL") continue;
      filas[indice] = {
        ...item,
        paciente: item.paciente !== "" ? item.paciente : previa.paciente,
      };
    } else {
      porId.set(item.id, filas.length);
      filas.push({ ...item });
    }
  }

  const matriz = [
    [...CABECERA_CACHE_CONTACTADOS],
    ...filas.map(filaCacheAArreglo),
  ];
  if (existe && matricesIguales(values, matriz)) {
    return { written: false, entradas: filas.length };
  }

  await cliente.limpiar(sheetId, rangoTab(TAB_CACHE_CONTACTADOS, "A:ZZ"));
  await cliente.escribir(sheetId, rangoTab(TAB_CACHE_CONTACTADOS, "A1"), matriz);
  return { written: true, entradas: filas.length };
}
