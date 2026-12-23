/**
 * Deducción de `Contactados` (S4): reglas deterministas sobre los textos de
 * `INTENTO DE CONTACTO #1..#4` + `OBSERVACIONES`, y clasificador IA sólo para
 * los casos dudosos, con validación literal de la evidencia y caché por hash
 * del texto.
 *
 * Ante cualquier duda el veredicto es `dudoso`: nunca se inventa contacto.
 */
import crypto from "node:crypto";
import { claveLead, parsearFecha, parsearFlag, parsearImporte } from "./leads.mjs";

const MAX_EVIDENCIA = 120;

/** Normaliza para comparar/regular sin acentos ni mayúsculas y con espacios colapsados. */
export function normalizarContactados(texto) {
  return String(texto ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalización para validar evidencia literal: ignora acentos, mayúsculas y espacios. */
function normalizarEvidencia(texto) {
  return normalizarContactados(texto).replace(/\s+/g, "");
}

function esCeldaConContenido(valor) {
  if (valor === null || valor === undefined) return false;
  const texto = String(valor).trim();
  return texto !== "" && texto !== "-";
}

/** Celdas con contenido de un lead normalizado (`intentos[]` + `observaciones`). */
export function textosDeLead(lead) {
  if (!lead || typeof lead !== "object") return [];
  const celdas = [];
  if (Array.isArray(lead.intentos)) celdas.push(...lead.intentos);
  celdas.push(lead.observaciones);
  return celdas
    .filter(esCeldaConContenido)
    .map((celda) => String(celda).trim());
}

/** SHA-256 de la concatenación normalizada de las celdas con contenido. */
export function hashTexto(lead) {
  const texto = textosDeLead(lead)
    .map((celda) => normalizarContactados(celda))
    .join("\n");
  return crypto.createHash("sha256").update(texto).digest("hex");
}

/*
 * Señales de rechazo explícito de cita/presupuesto (L10): si la clínica sabe
 * que la persona no coge cita, no quiere, no agenda o cancela, es porque habló
 * con ella. Cuentan como contacto y la ventana de negación no las anula.
 */
const SENALES_RECHAZO = [
  /\bno\s+cog\w*\s+(?:la\s+|una\s+)?cita\b/,
  /\bno\s+quiere\b/,
  /\bno\s+agend\w*\b/,
  /\bno\s+acept\w*\b/,
  /\bno\s+(?:le\s+)?interesa\b/,
  /\b(?:dice|dijo)\s+que\s+no\b/,
  /\brechaz\w*\b/,
  /\bcancel\w*\b/,
];

/*
 * Señales de conversación real con la persona. Se comparan sobre el texto
 * normalizado (sin acentos/mayúsculas), tolerando fechas y abreviaturas.
 */
const SENALES_CONTACTO = [
  /\bhabl(?:a|o|e|aron|amos|ado|ar|aria|an)\b/,
  /\bconvers\w*\b/,
  /\bdialog\w*\b/,
  /\bdevolv\w*\b/,
  /\bdevuelv\w*\b/,
  /\bvuelve\s+a\s+llamar\b/,
  /\bme\s+llama\b/,
  /\bllamada\s+devuelta\b/,
  /\bagend\w*\b/,
  /\breagend\w*\b/,
  /\bpide\s+(?:el\s+|un\s+)?presupuesto\b/,
  /\bsolicita\s+(?:el\s+|un\s+)?presupuesto\b/,
  /\bmanda\s+(?:el\s+|un\s+)?presupuesto\b/,
  /\benvia\s+(?:el\s+|un\s+)?presupuesto\b/,
  /\b(?:el|un)\s+presupuesto\b.*\b(?:pide|solicita|manda|envia)\b/,
  /\bnos\s+dice\b/,
  /\bme\s+dice\b/,
  /\bdice\s+que\b/,
  /\bme\s+cuenta\b/,
  /\bnos\s+cuenta\b/,
  /\bcuenta\s+que\b/,
  /\bllam\w*\s+y\s+(?:dice|habla|pide|agenda|me\s+dice|nos\s+dice|quiere|solicita|confirma)\b/,
  /\bquiere\s+(?:venir|cita|presupuesto|operarse)\b/,
];

/*
 * Señales de cita: "coge cita" no es un verbo de atención telefónica, así que
 * la ventana de negación no la anula ("no coge cita" es rechazo explícito).
 */
const SENALES_CONTACTO_CITA = [
  /\bcoge\s+(?:la\s+|una\s+)?cita\b/,
  /\bcogio\s+(?:la\s+|una\s+)?cita\b/,
];

/* Verbos de atención telefónica: la negación previa sí los anula. */
const SENALES_CONTACTO_ATENCION = [
  /\bcoge\s+(?:el\s+|la\s+|lo\s+)?(?:telefono|llamada)\b/,
  /\bcogio\s+(?:el\s+|la\s+|lo\s+)?(?:telefono|llamada)\b/,
];

const SENALES_EVIDENCIA_CONTACTO = [
  ...SENALES_RECHAZO,
  ...SENALES_CONTACTO_CITA,
  ...SENALES_CONTACTO,
  ...SENALES_CONTACTO_ATENCION,
];

/*
 * Señales de conversación explícita que sobreviven a una celda con señal de
 * no-contacto (p. ej. "cae el buzón, paciente devuelve la llamada").
 */
const SENALES_CONVERSACION_EXPLICITA = [
  /\bhabl\w*\b/,
  /\bdialog\w*\b/,
  /\bconvers\w*\b/,
  /\bdevolv\w*\b/,
  /\bdevuelv\w*\b/,
  /\bvuelve\s+a\s+llamar\b/,
  /\bcita\s+agendad[oa]s?\b/,
];

/*
 * Señales de intento sin contacto. Un lead es `no_contactado` sólo si TODAS
 * sus celdas con contenido tienen alguna de estas señales.
 */
const SENALES_NO_CONTACTO = [
  /\bno\s+(?:me\s+|lo\s+|le\s+|la\s+)?(?:contest\w*|atiend\w*|atend\w*|respond\w*)\b/,
  /\bno\s+(?:me\s+|lo\s+|le\s+|la\s+)?cog\w*\b(?!\s+(?:la\s+|una\s+)?cita\b)/,
  /\bno\s+(?:ha\s+|han\s+|se\s+ha\s+|me\s+ha\s+)?(?:contest\w*|atiend\w*|atend\w*|respond\w*)\b/,
  /\bno\s+(?:ha\s+|han\s+|se\s+ha\s+|me\s+ha\s+)?cog\w*\b(?!\s+(?:la\s+|una\s+)?cita\b)/,
  /\b(?:tampoco|nunca|jamas|ni)\s+(?:me\s+|lo\s+|le\s+|la\s+)?(?:contest\w*|atiend\w*|atend\w*|respond\w*)\b/,
  /\b(?:tampoco|nunca|jamas|ni)\s+(?:me\s+|lo\s+|le\s+|la\s+)?cog\w*\b(?!\s+(?:la\s+|una\s+)?cita\b)/,
  /\b(?:tampoco|nunca|jamas|ni)\s+(?:ha\s+|han\s+|se\s+ha\s+|me\s+ha\s+)?(?:contest\w*|atiend\w*|atend\w*|respond\w*)\b/,
  /\b(?:tampoco|nunca|jamas|ni)\s+(?:ha\s+|han\s+|se\s+ha\s+|me\s+ha\s+)?cog\w*\b(?!\s+(?:la\s+|una\s+)?cita\b)/,
  /\bno\s+(?:me\s+|lo\s+|le\s+|la\s+)?(?:esta|se\s+encuentra|responde)\s+(?:disponible|localiz\w*)\b/,
  /\bno\s+(?:disponible|localiz\w*)\b/,
  /\bsin\s+respuesta\b/,
  /\bbuzon\w*\b/,
  /\bcontestador\b/,
  /\bcuelga\b/,
  /\bme\s+cuelga\b/,
  /\bcolg\w*\b/,
  /\bapagad[oa]s?\b/,
  /\bdesconectad[oa]s?\b/,
  /\bno\s+existe\b/,
  /\bnumero\s+(?:no\s+)?(?:existe|equivocado|erroneo)\b/,
  /\bequivocad[oa]s?\b/,
  /\bfuera\s+de\s+servicio\b/,
];

const esVerdadero = (valor) => {
  if (valor === true || valor === 1) return true;
  if (valor === null || valor === undefined) return false;
  if (String(valor).trim() === "1") return true;
  return parsearFlag(valor) === "Sí";
};

/**
 * Regla de cierre por resultado de la hoja: si el lead está agendado, compró,
 * tiene fecha de cita o algún importe > 0, hubo contacto con la clínica aunque
 * el texto no lo diga. Devuelve la evidencia concreta o null.
 */
function evidenciaDeResultado(lead) {
  if (!lead || typeof lead !== "object") return null;
  const partes = [];
  if (esVerdadero(lead.agendado)) partes.push("¿AGENDADO?=Sí");
  if (esVerdadero(lead.compro ?? lead.probo)) partes.push("¿COMPRÓ?=Sí");
  const cita = parsearFecha(lead.cita ?? lead.fechaCita);
  if (cita !== null) partes.push(`FECHA CITA=${cita}`);
  const montos = [
    ["PRESUPUESTO (€)", lead.presupuesto],
    ["ACEPTADO (€)", lead.aceptado],
    ["FACTURACIÓN (€)", lead.facturado],
  ];
  for (const [etiqueta, valor] of montos) {
    const importe = parsearImporte(valor);
    if (importe !== null && importe > 0) partes.push(`${etiqueta}=${importe}`);
  }
  return partes.length > 0 ? `resultado: ${partes.join(", ")}` : null;
}

const coincideAlguna = (textoNormalizado, patrones) =>
  patrones.some((patron) => patron.test(textoNormalizado));

/**
 * Busca una señal positiva no anulada por una negación inmediata previa
 * (`no`/`sin` en los ~15 caracteres anteriores al match), salvo que el patrón
 * indique que la negación no aplica (rechazo explícito / coge cita).
 */
function tieneSenalPositiva(
  textoNormalizado,
  patrones = SENALES_CONTACTO,
  { ignorarNegacion = false } = {},
) {
  for (const patron of patrones) {
    const global = new RegExp(
      patron.source,
      patron.flags.includes("g") ? patron.flags : `${patron.flags}g`,
    );
    let coincidencia;
    while ((coincidencia = global.exec(textoNormalizado)) !== null) {
      const inicio = coincidencia.index;
      const prefijo = textoNormalizado.slice(Math.max(0, inicio - 15), inicio);
      if (ignorarNegacion || !/\b(?:no|sin|tampoco|ni|nunca|jamas)\b/.test(prefijo)) return true;
      if (coincidencia[0].length === 0) global.lastIndex += 1;
    }
  }
  return false;
}

function recortarEvidencia(fragmento) {
  const texto = fragmento.trim();
  return texto.length <= MAX_EVIDENCIA ? texto : texto.slice(0, MAX_EVIDENCIA).trim();
}

/** Frase literal (subcadena de la celda, ≤120 chars) que contiene la señal. */
function extraerEvidencia(celda, patrones) {
  const texto = String(celda).trim();
  if (texto.length <= MAX_EVIDENCIA) return texto;

  const segmentos = texto
    .split(/[\n.;,]+/)
    .map((segmento) => segmento.trim())
    .filter(Boolean);
  for (const segmento of segmentos) {
    if (coincideAlguna(normalizarContactados(segmento), patrones)) {
      return recortarEvidencia(segmento);
    }
  }

  const normalizado = normalizarContactados(texto);
  let indice = -1;
  for (const patron of patrones) {
    const coincidencia = patron.exec(normalizado);
    if (coincidencia && (indice < 0 || coincidencia.index < indice)) {
      indice = coincidencia.index;
    }
  }
  if (indice >= 0) {
    const proporcion = indice / Math.max(normalizado.length, 1);
    const inicio = Math.max(0, Math.floor(proporcion * texto.length) - 20);
    const fragmento = texto.slice(inicio, inicio + MAX_EVIDENCIA).trim();
    if (fragmento !== "") return fragmento;
  }
  return recortarEvidencia(texto);
}

/** Reglas deterministas para un lead (S4). */
export function clasificarPorReglas(lead) {
  const evidenciaResultado = evidenciaDeResultado(lead);
  if (evidenciaResultado !== null) {
    return {
      veredicto: "contactado",
      evidencia: evidenciaResultado,
      regla: "resultado",
    };
  }

  const celdas = textosDeLead(lead);
  if (celdas.length === 0) {
    return { veredicto: "dudoso", evidencia: null, regla: "sin_texto" };
  }

  let evidenciaContacto = null;
  let celdasContacto = 0;
  let celdasNoContacto = 0;

  for (const celda of celdas) {
    const normalizada = normalizarContactados(celda);
    const esNoContacto = coincideAlguna(normalizada, SENALES_NO_CONTACTO);
    const tieneRechazo = coincideAlguna(normalizada, SENALES_RECHAZO);
    const tieneCita = tieneSenalPositiva(normalizada, SENALES_CONTACTO_CITA, {
      ignorarNegacion: true,
    });
    const tieneAtencion = tieneSenalPositiva(normalizada, SENALES_CONTACTO_ATENCION);
    const tienePositivo =
      tieneRechazo || tieneCita || tieneAtencion || tieneSenalPositiva(normalizada);
    const esContacto = esNoContacto
      ? tieneRechazo ||
        tieneCita ||
        tieneSenalPositiva(normalizada, SENALES_CONVERSACION_EXPLICITA)
      : tienePositivo;
    if (esContacto) {
      celdasContacto += 1;
      if (evidenciaContacto === null) {
        evidenciaContacto = extraerEvidencia(celda, SENALES_EVIDENCIA_CONTACTO);
      }
    } else if (esNoContacto) {
      celdasNoContacto += 1;
    }
  }

  if (celdasContacto > 0) {
    return {
      veredicto: "contactado",
      evidencia: evidenciaContacto,
      regla: "conversacion_real",
    };
  }

  if (celdasNoContacto === celdas.length) {
    return {
      veredicto: "no_contactado",
      evidencia: extraerEvidencia(celdas[0], SENALES_NO_CONTACTO),
      regla: "sin_contacto",
    };
  }

  return { veredicto: "dudoso", evidencia: null, regla: "sin_senal_suficiente" };
}

function idDe(item) {
  if (item === null || item === undefined) return "";
  if (typeof item === "string" || typeof item === "number") return String(item);
  const lead = item.lead && typeof item.lead === "object" ? item.lead : item;
  const clave = claveLead(lead);
  if (clave !== null && clave !== "") return String(clave);
  const id = item.id ?? item.lead?.id;
  return id === null || id === undefined ? "" : String(id);
}

function textosDeItem(item) {
  if (item && Array.isArray(item.textos)) {
    return item.textos
      .filter(esCeldaConContenido)
      .map((texto) => String(texto).trim());
  }
  return textosDeLead(item?.lead ?? item);
}

/** Parte los dudosos en lotes de tamaño fijo. */
export function armarLotes(dudosos, tamano = 25) {
  const lista = Array.isArray(dudosos) ? dudosos : [];
  const n = Number.isFinite(Number(tamano)) && Number(tamano) > 0 ? Math.floor(Number(tamano)) : 25;
  const lotes = [];
  for (let i = 0; i < lista.length; i += n) {
    lotes.push(lista.slice(i, i + n));
  }
  return lotes;
}

/** Prompt corto en español para clasificar un lote de leads dudosos. */
export function armarPrompt(lote) {
  const items = Array.isArray(lote) ? lote : [];
  const lineas = [];
  for (const item of items) {
    const id = idDe(item);
    const textos = textosDeItem(item);
    lineas.push(`ID: ${id}`);
    if (textos.length === 0) {
      lineas.push("- (sin textos)");
    } else {
      for (const texto of textos) lineas.push(`- ${texto}`);
    }
  }

  return [
    "Clasifica si cada lead tuvo conversación real con la persona.",
    'Devuelve SOLO JSON válido con esta forma exacta: {"resultados":[{"id":"...","contactado":true|false,"evidencia":"frase literal del texto"}]}',
    "Reglas:",
    "- contactado:true sólo si hubo conversación real con la persona (habla, devuelve la llamada, coge o reagenda cita, pide o manda presupuesto, nos dice o me cuenta algo).",
    "- La evidencia debe ser una frase literal copiada del texto del lead.",
    "- Si no hay evidencia literal, usa contactado:false y evidencia vacía (\"\").",
    "- No inventes evidencia ni veredictos.",
    "",
    "Leads:",
    ...lineas,
  ].join("\n");
}

function limpiarFencesJson(texto) {
  let limpio = String(texto ?? "").trim();
  limpio = limpio.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const inicio = limpio.indexOf("{");
  const fin = limpio.lastIndexOf("}");
  if (inicio >= 0 && fin > inicio) limpio = limpio.slice(inicio, fin + 1);
  return limpio;
}

function parsearJsonSeguro(valor) {
  if (valor && typeof valor === "object") return valor;
  if (typeof valor !== "string") return null;
  try {
    const parsed = JSON.parse(limpiarFencesJson(valor));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function textosDeMapa(textosPorId, id) {
  if (textosPorId instanceof Map) return textosPorId.get(id);
  if (textosPorId && typeof textosPorId === "object") {
    return textosPorId[id] ?? textosPorId[String(id)];
  }
  return undefined;
}

function listaTextos(valor) {
  if (Array.isArray(valor)) return valor.map((texto) => String(texto ?? ""));
  if (typeof valor === "string") return [valor];
  if (valor && Array.isArray(valor.textos)) return listaTextos(valor.textos);
  if (valor && typeof valor === "object" && "intentos" in valor) {
    return textosDeLead(valor);
  }
  return [];
}

function evidenciaEsLiteral(evidencia, textos) {
  const buscada = normalizarEvidencia(evidencia);
  if (buscada === "") return false;
  return textos.some((texto) => normalizarEvidencia(texto).includes(buscada));
}

/**
 * Valida la respuesta de la IA con evidencia literal obligatoria.
 * Devuelve `Map<id, { veredicto, evidencia }>`.
 */
export function parsearRespuestaIA(json, textosPorId) {
  const respuesta = parsearJsonSeguro(json);
  const resultados = Array.isArray(respuesta?.resultados)
    ? respuesta.resultados
    : Array.isArray(respuesta)
      ? respuesta
      : [];
  const salida = new Map();

  for (const item of resultados) {
    if (!item || typeof item !== "object") continue;
    const id = idDe(item);
    if (id === "") continue;

    const textos = listaTextos(textosDeMapa(textosPorId, id));
    const evidencia =
      typeof item.evidencia === "string" ? item.evidencia.trim() : "";
    const literal = evidencia === "" ? false : evidenciaEsLiteral(evidencia, textos);

    let veredicto;
    if (item.contactado === true) {
      veredicto = literal ? "contactado" : "dudoso";
    } else if (item.contactado === false) {
      veredicto = evidencia !== "" && !literal ? "dudoso" : "no_contactado";
    } else {
      veredicto = "dudoso";
    }

    salida.set(id, {
      veredicto,
      evidencia: veredicto === "dudoso" ? (literal ? evidencia : "") : literal || evidencia === "" ? evidencia : "",
    });
    // Acceso cómodo por id además de `.get(id)`, sin contaminar la iteración del Map.
    Object.defineProperty(salida, id, {
      value: salida.get(id),
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }

  return salida;
}

function leerOverride(overrides, id) {
  if (!overrides) return undefined;
  if (overrides instanceof Map) {
    if (overrides.has(id)) return overrides.get(id);
    return undefined;
  }
  if (typeof overrides === "object" && Object.hasOwn(overrides, id)) {
    return overrides[id];
  }
  return undefined;
}

function normalizarOverride(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "string") {
    return { veredicto: valor, evidencia: null };
  }
  if (typeof valor === "object") {
    const veredicto = typeof valor.veredicto === "string" ? valor.veredicto : null;
    if (!veredicto) return null;
    return {
      veredicto,
      evidencia: typeof valor.evidencia === "string" ? valor.evidencia : null,
    };
  }
  return null;
}

function leerCache(cache, id, textoHash) {
  if (!(cache instanceof Map) || id === "") return null;
  if (!cache.has(id)) return null;
  const entrada = cache.get(id);
  if (!entrada || entrada.textoHash !== textoHash) return null;
  if (typeof entrada.veredicto !== "string") return null;
  return entrada;
}

function guardarCache(cache, id, entrada) {
  if (!(cache instanceof Map) || id === "") return;
  cache.set(id, entrada);
}

/**
 * Resuelve `Contactados` para todos los leads.
 *
 * Opciones: `{ cache?, clasificarIA?, overrides? }`.
 * Devuelve `{ resultados: Map<id, {...}>, counts: { contactados, noContactados, dudosos } }`.
 */
export function resolverContactados(leads, opciones = {}) {
  const lista = Array.isArray(leads) ? leads : [];
  const cache = opciones?.cache instanceof Map ? opciones.cache : null;
  const overrides = opciones?.overrides ?? null;
  const clasificarIA =
    typeof opciones?.clasificarIA === "function" ? opciones.clasificarIA : null;

  const entradas = [];
  const pendientes = [];

  for (const lead of lista) {
    const id = idDe(lead);
    // Sin clave estable (ni ID ni teléfono/fecha/nombre) no puede contarse.
    if (id === "") continue;
    const textoHash = hashTexto(lead);
    const info = { id, lead, textoHash, resultado: null };

    const override = normalizarOverride(leerOverride(overrides, id));
    if (override) {
      info.resultado = {
        veredicto: override.veredicto,
        evidencia: override.evidencia,
        metodo: "manual",
        textoHash,
      };
      entradas.push(info);
      continue;
    }

    // La regla de resultado manda sobre la caché: el hash sólo cubre texto y
    // un lead agendado/comprado no puede quedar como no contactado por caché.
    const evidenciaResultado = evidenciaDeResultado(lead);
    if (evidenciaResultado !== null) {
      info.resultado = {
        veredicto: "contactado",
        evidencia: evidenciaResultado,
        metodo: "regla",
        textoHash,
      };
      guardarCache(cache, id, {
        textoHash,
        veredicto: "contactado",
        evidencia: evidenciaResultado,
        metodo: "regla",
      });
      entradas.push(info);
      continue;
    }

    const cacheado = leerCache(cache, id, textoHash);
    if (cacheado) {
      info.resultado = {
        veredicto: cacheado.veredicto,
        evidencia: cacheado.evidencia ?? null,
        metodo: "cache",
        textoHash,
      };
      entradas.push(info);
      continue;
    }
    const regla = clasificarPorReglas(lead);
    if (regla.veredicto !== "dudoso") {
      info.resultado = {
        veredicto: regla.veredicto,
        evidencia: regla.evidencia,
        metodo: "regla",
        textoHash,
      };
      guardarCache(cache, id, {
        textoHash,
        veredicto: regla.veredicto,
        evidencia: regla.evidencia,
        metodo: "regla",
      });
      entradas.push(info);
      continue;
    }

    info.resultado = {
      veredicto: "dudoso",
      evidencia: regla.evidencia,
      metodo: "regla",
      textoHash,
    };
    entradas.push(info);
    pendientes.push(info);
  }

  if (clasificarIA && pendientes.length > 0) {
    return (async () => {
      for (const loteInfo of armarLotes(pendientes, 25)) {
        const loteLeads = loteInfo.map((info) => info.lead);
        const textosPorId = new Map(
          loteInfo.map((info) => [info.id, textosDeLead(info.lead)]),
        );
        const respuesta = await clasificarIA(loteLeads);
        const parsed =
          respuesta instanceof Map ? respuesta : parsearRespuestaIA(respuesta, textosPorId);

        for (const info of loteInfo) {
          const evaluado = parsed.get(info.id) ?? parsed.get(String(info.id));
          if (evaluado && typeof evaluado === "object") {
            const veredicto = ["contactado", "no_contactado", "dudoso"].includes(
              evaluado.veredicto,
            )
              ? evaluado.veredicto
              : "dudoso";
            const evidencia =
              typeof evaluado.evidencia === "string" ? evaluado.evidencia : null;
            info.resultado = {
              veredicto,
              evidencia,
              metodo: "ia",
              textoHash: info.textoHash,
            };
            guardarCache(cache, info.id, {
              textoHash: info.textoHash,
              veredicto,
              evidencia,
              metodo: "ia",
            });
          } else {
            info.resultado = {
              veredicto: "dudoso",
              evidencia: null,
              metodo: "ia",
              textoHash: info.textoHash,
            };
          }
        }
      }
      return construirResultado(entradas);
    })();
  }

  return construirResultado(entradas);
}

function construirResultado(entradas) {
  const resultados = new Map();
  const counts = { contactados: 0, noContactados: 0, dudosos: 0 };
  for (const info of entradas) {
    const resultado = info.resultado;
    resultados.set(info.id, resultado);
    if (resultado.veredicto === "contactado") counts.contactados += 1;
    else if (resultado.veredicto === "no_contactado") counts.noContactados += 1;
    else counts.dudosos += 1;
  }

  const salida = { resultados, counts };
  Object.defineProperties(salida, {
    veredictos: { value: resultados, enumerable: false },
    mapa: { value: resultados, enumerable: false },
    get: { value: (id) => resultados.get(id), enumerable: false },
    has: { value: (id) => resultados.has(id), enumerable: false },
  });
  return salida;
}

/**
 * Adaptador mínimo para proveedores OpenAI-compatibles (DeepSeek/OpenRouter).
 * Devuelve una función `clasificarIA(lote)` que hace POST y parsea
 * `choices[0].message.content` limpiando fences ```json.
 *
 * Reintenta hasta 3 veces con backoff exponencial (1s/2s/4s + jitter) ante
 * HTTP 429 y 5xx, respetando `Retry-After` si viene en los headers. Los demás
 * 4xx fallan sin reintentar.
 */
export function clasificarIAFetch({
  url,
  apiKey,
  modelo,
  temperature = 0,
  fetch: buscar = globalThis.fetch,
  dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  aleatorio = Math.random,
} = {}) {
  if (typeof url !== "string" || url.trim() === "") {
    throw new Error("clasificarIAFetch: falta url");
  }
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new Error("clasificarIAFetch: falta apiKey");
  }
  if (typeof modelo !== "string" || modelo.trim() === "") {
    throw new Error("clasificarIAFetch: falta modelo");
  }
  if (typeof buscar !== "function") {
    throw new Error("clasificarIAFetch: falta la función fetch");
  }
  if (typeof dormir !== "function") {
    throw new Error("clasificarIAFetch: falta la función dormir");
  }
  if (typeof aleatorio !== "function") {
    throw new Error("clasificarIAFetch: falta la función aleatorio");
  }

  return async function clasificarIA(lote) {
    const prompt = armarPrompt(lote);
    const peticion = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelo,
        temperature,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    };

    for (let intento = 0; ; intento += 1) {
      const respuesta = await buscar(url, peticion);
      const status = Number(respuesta?.status);
      if (esReintentable(status) && intento < MAX_REINTENTOS) {
        const retryAfter = esperaRetryAfterMs(respuesta);
        const espera =
          retryAfter ??
          ESPERA_BASE_MS * 2 ** intento + Math.floor(aleatorio() * JITTER_MAX_MS);
        await dormir(espera);
        continue;
      }

      const cuerpo = await respuesta.json().catch(() => null);
      if (!respuesta.ok) {
        const detalle = cuerpo === null ? "" : `: ${JSON.stringify(cuerpo).slice(0, 200)}`;
        const error = new Error(`clasificador IA respondió ${respuesta.status}${detalle}`);
        error.status = status;
        throw error;
      }

      const contenido = cuerpo?.choices?.[0]?.message?.content;
      if (contenido && typeof contenido === "object") return contenido;
      return JSON.parse(limpiarFencesJson(contenido));
    }
  };
}

const MAX_REINTENTOS = 3;
const ESPERA_BASE_MS = 1000;
const JITTER_MAX_MS = 250;

function esReintentable(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function leerCabecera(respuesta, nombre) {
  const headers = respuesta?.headers;
  if (!headers) return null;
  const buscado = nombre.toLowerCase();
  if (typeof headers.get === "function") {
    const valor = headers.get(nombre) ?? headers.get(buscado);
    if (valor !== null && valor !== undefined) return String(valor);
  }
  if (typeof headers === "object") {
    for (const [clave, valor] of Object.entries(headers)) {
      if (clave.toLowerCase() === buscado && valor !== null && valor !== undefined) {
        return Array.isArray(valor) ? String(valor[0]) : String(valor);
      }
    }
  }
  return null;
}

function esperaRetryAfterMs(respuesta) {
  const valor = leerCabecera(respuesta, "retry-after");
  if (valor === null || valor.trim() === "") return null;
  const segundos = Number(valor);
  if (Number.isFinite(segundos) && segundos >= 0) return Math.round(segundos * 1000);
  const fecha = Date.parse(valor);
  if (Number.isFinite(fecha)) return Math.max(0, fecha - Date.now());
  return null;
}
