/**
 * Arma la tabla canónica de 24 columnas por clínica (S3):
 *
 *   fila por campaña (sólo con gasto o con leads atribuidos)
 *   fila SIN CAMPAÑA (sólo si hay leads sin atribuir)
 *   fila TOTAL
 *   Coste · % conversión · Diagnóstico · Nota de atribución
 *
 * `Contactados` queda en null hasta que exista la deducción de S4/T6; no se
 * inventa un valor. `Visitas al perfil` queda en null cuando Meta no expone la
 * acción. Los importes y ROAS se calculan con lo que sí existe.
 */
import { atribuirLeads, normalizarNombreCampana } from "./atribucion.mjs";
import { claveLead, resumenFunnel } from "./leads.mjs";
import { filtrarMetaDesde } from "./meta.mjs";

export const CABECERA_METRICAS = Object.freeze([
  "",
  "Tipo de campaña",
  "Nombre",
  "Objetivo",
  "Estado",
  "Mensajes",
  "Visitas al perfil",
  "Clics",
  "Leads",
  "Contactados",
  "Agendados",
  "Asistencias",
  "Pendientes de asistir",
  "Inasistencias",
  "Presupuestos entregados",
  "Presupuestos aceptados",
  "Presupuestado (€)",
  "Aceptado (€)",
  "Facturado (€)",
  "Gasto",
  "ROAS (ACEPTADO)",
  "ROAS (FACTURADO)",
  "Fecha de inicio",
  "Fecha de fin",
]);

const TIPOS_OBJETIVO = {
  OUTCOME_LEADS: "Clientes potenciales",
  OUTCOME_ENGAGEMENT: "Interacción",
  OUTCOME_AWARENESS: "Reconocimiento",
  OUTCOME_TRAFFIC: "Interacción",
  LINK_CLICKS: "Interacción",
};

const redondear = (valor, decimales = 2) => {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
};

const numero = (valor) => (typeof valor === "number" && Number.isFinite(valor) ? valor : 0);

function etiquetaTipoCampana(objetivo) {
  if (!objetivo) return null;
  return TIPOS_OBJETIVO[objetivo] ?? objetivo;
}

function etiquetaObjetivo(campana) {
  const nombre = String(campana?.nombre ?? "").toLowerCase();
  const objetivo = campana?.objetivo ?? "";
  if (nombre.includes("form")) return "Formulario";
  if (nombre.includes("landing") || /\blp\b/.test(nombre)) return "Página de registro";
  if (nombre.includes("visitas perfil")) return "Visitas al perfil";
  if (nombre.includes("reconocimiento") || nombre.includes("awareness")) return "Recordación";
  if (nombre.includes("vídeo") || nombre.includes("video") || nombre.includes("interacción")) {
    return "Video Views";
  }
  if (objetivo === "OUTCOME_LEADS" || objetivo === "LINK_CLICKS") return "Formulario";
  if (objetivo === "OUTCOME_TRAFFIC") return "Página de registro";
  if (objetivo && TIPOS_OBJETIVO[objetivo]) return TIPOS_OBJETIVO[objetivo];
  return null;
}

function etiquetaEstado(campana) {
  if (campana?.activa === true || campana?.estado === "ACTIVE") return "Activo";
  if (campana?.activa === false || campana?.estado) return "Inactivo";
  return null;
}

function filaDeCampana(campana, funnel, contactados = null) {
  const gasto =
    campana?.gasto === null || campana?.gasto === undefined
      ? null
      : redondear(Number(campana.gasto), 2);
  const aceptado = redondear(funnel.aceptado, 2);
  const facturado = redondear(funnel.facturado, 2);
  const presupuestado = redondear(funnel.presupuestado, 2);
  const roasAceptado = gasto !== null && gasto > 0 ? redondear(aceptado / gasto, 2) : null;
  const roasFacturado = gasto !== null && gasto > 0 ? redondear(facturado / gasto, 2) : null;

  return [
    "",
    etiquetaTipoCampana(campana?.objetivo),
    campana?.nombre ?? campana?.id ?? null,
    etiquetaObjetivo(campana),
    etiquetaEstado(campana),
    campana?.mensajes === undefined ? null : campana.mensajes,
    campana?.visitasPerfil === undefined ? null : campana.visitasPerfil,
    campana?.clics === undefined ? null : campana.clics,
    funnel.leads,
    contactados, // Contactados: deducción S4 (null si no se aportan veredictos)
    funnel.agendados,
    funnel.asistencias,
    funnel.pendientes,
    funnel.inasistencias,
    funnel.presupuestosEntregados,
    funnel.presupuestosAceptados,
    presupuestado,
    aceptado,
    facturado,
    gasto,
    roasAceptado,
    roasFacturado,
    campana?.inicio ?? null,
    campana?.fin ?? null,
  ];
}

function filaSinCampanaDe(funnel, contactados = null) {
  return [
    "",
    null,
    "SIN CAMPAÑA",
    null,
    null,
    null,
    null,
    null,
    funnel.leads,
    contactados,
    funnel.agendados,
    funnel.asistencias,
    funnel.pendientes,
    funnel.inasistencias,
    funnel.presupuestosEntregados,
    funnel.presupuestosAceptados,
    redondear(funnel.presupuestado, 2),
    redondear(funnel.aceptado, 2),
    redondear(funnel.facturado, 2),
    null,
    null,
    null,
    null,
    null,
  ];
}

function sumaColumna(filas, indice, { vacio = 0 } = {}) {
  let visto = false;
  let total = 0;
  for (const fila of filas) {
    const valor = fila[indice];
    if (typeof valor !== "number" || !Number.isFinite(valor)) continue;
    visto = true;
    total += valor;
  }
  return visto ? total : vacio;
}

function filaTotalDe(filas) {
  const suma = (indice, vacio = 0) => sumaColumna(filas, indice, { vacio });
  const gasto = suma(19, null);
  const aceptado = suma(17, 0);
  const facturado = suma(18, 0);
  const roasAceptado = gasto !== null && gasto > 0 ? redondear(aceptado / gasto, 2) : null;
  const roasFacturado = gasto !== null && gasto > 0 ? redondear(facturado / gasto, 2) : null;
  return [
    "",
    null,
    "TOTAL",
    null,
    null,
    suma(5, null),
    suma(6, null),
    suma(7, null),
    suma(8, 0),
    suma(9, null),
    suma(10, 0),
    suma(11, 0),
    suma(12, 0),
    suma(13, 0),
    suma(14, 0),
    suma(15, 0),
    redondear(suma(16, 0), 2),
    redondear(aceptado, 2),
    redondear(facturado, 2),
    gasto === null ? null : redondear(gasto, 2),
    roasAceptado,
    roasFacturado,
    null,
    null,
  ];
}

function filaCosteDe(filaTotal) {
  const fila = new Array(CABECERA_METRICAS.length).fill(null);
  fila[2] = "Coste";
  const gasto = filaTotal[19];
  if (typeof gasto !== "number" || gasto <= 0) return fila;
  for (const indice of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
    const cantidad = filaTotal[indice];
    if (typeof cantidad === "number" && cantidad > 0) {
      fila[indice] = redondear(gasto / cantidad, 2);
    }
  }
  return fila;
}

function porcentaje(numerador, denominador) {
  if (!(denominador > 0)) return null;
  return redondear((numerador / denominador) * 100, 1);
}

function filaConversionDe(filaTotal) {
  const fila = new Array(CABECERA_METRICAS.length).fill(null);
  fila[2] = "% conversión";
  const leads = numero(filaTotal[8]);
  const agendados = numero(filaTotal[10]);
  const asistencias = numero(filaTotal[11]);
  const pendientes = numero(filaTotal[12]);
  const inasistencias = numero(filaTotal[13]);
  const presupuestosEntregados = numero(filaTotal[14]);
  const presupuestosAceptados = numero(filaTotal[15]);
  const mensajes = numero(filaTotal[5]);
  const visitas = numero(filaTotal[6]);
  const clics = numero(filaTotal[7]);

  if (leads > 0) {
    fila[8] = 100;
    fila[5] = porcentaje(leads, mensajes);
    fila[6] = porcentaje(leads, visitas);
    fila[7] = porcentaje(leads, clics);
    if (typeof filaTotal[9] === "number") {
      fila[9] = porcentaje(filaTotal[9], leads);
    }
    fila[10] = porcentaje(agendados, leads);
    fila[14] = porcentaje(presupuestosEntregados, leads);
  }
  if (agendados > 0) {
    fila[11] = porcentaje(asistencias, agendados);
    fila[12] = porcentaje(pendientes, agendados);
    fila[13] = porcentaje(inasistencias, agendados);
  }
  if (presupuestosEntregados > 0) {
    fila[15] = porcentaje(presupuestosAceptados, presupuestosEntregados);
  }
  return fila;
}

function resumenTotalDe(filaTotal) {
  const numeroDe = (indice) => numero(filaTotal[indice]);
  return {
    leads: numeroDe(8),
    agendados: numeroDe(10),
    asistencias: numeroDe(11),
    pendientes: numeroDe(12),
    inasistencias: numeroDe(13),
    presupuestosEntregados: numeroDe(14),
    presupuestosAceptados: numeroDe(15),
    presupuestado: numeroDe(16),
    aceptado: numeroDe(17),
    facturado: numeroDe(18),
    gasto: filaTotal[19],
    mensajes: filaTotal[5],
    visitasPerfil: filaTotal[6],
    clics: filaTotal[7],
  };
}

function crearTextoDiagnostico(totales, sinCampana) {
  if (!(totales.leads > 0)) return "Sin leads en la hoja LEADS.";
  const partes = [`Leads: ${totales.leads}`];
  partes.push(
    `Agendados: ${totales.agendados} (${redondear((totales.agendados / totales.leads) * 100, 1)}%)`,
  );
  partes.push(
    `Asistencias: ${totales.asistencias} (${
      totales.agendados > 0
        ? redondear((totales.asistencias / totales.agendados) * 100, 1)
        : 0
    }% de agendados)`,
  );
  if (typeof totales.gasto === "number") {
    partes.push(`Gasto: ${redondear(totales.gasto, 2)} €`);
    if (totales.gasto > 0) {
      partes.push(`Coste por lead: ${redondear(totales.gasto / totales.leads, 2)} €`);
      partes.push(`ROAS (ACEPTADO): ${redondear(totales.aceptado / totales.gasto, 2)}`);
    }
  }
  if (sinCampana > 0) partes.push(`Leads sin campaña atribuible: ${sinCampana}`);
  return `${partes.join(" · ")}.`;
}

function crearNotaAtribucion(conteoMetodos) {
  const atribuidos =
    conteoMetodos.utm_campaign + conteoMetodos.campana + conteoMetodos.fecha;
  return (
    "Atribución: UTM_CAMPAIGN (id de Meta) → CAMPAÑA (nombre normalizado) → " +
    "campaña con más gasto del día del lead (aproximación por fecha). " +
    `Leads atribuidos: ${atribuidos} (` +
    `UTM_CAMPAIGN ${conteoMetodos.utm_campaign}, CAMPAÑA ${conteoMetodos.campana}, ` +
    `por fecha ${conteoMetodos.fecha}, sin atribuir ${conteoMetodos.sin_atribucion}).`
  );
}

function filaEtiquetaTexto(etiqueta, texto) {
  const fila = new Array(CABECERA_METRICAS.length).fill(null);
  fila[2] = etiqueta;
  fila[3] = texto;
  return fila;
}

function esVeredictoContactado(valor) {
  const veredicto = valor && typeof valor === "object" ? valor.veredicto : valor;
  return veredicto === "contactado" || veredicto === true;
}

function leerVeredictoContactado(contactados, id) {
  if (contactados === null || contactados === undefined) return null;
  if (id === null || id === undefined) return null;
  const clave = String(id);
  if (contactados instanceof Map) {
    if (contactados.has(clave)) return contactados.get(clave);
    if (contactados.has(id)) return contactados.get(id);
    return null;
  }
  if (typeof contactados === "object") {
    return contactados[clave] ?? contactados[id] ?? null;
  }
  return null;
}

function contarContactados(leads, contactados) {
  if (contactados === null || contactados === undefined) return null;
  let total = 0;
  for (const lead of leads ?? []) {
    const clave = claveLead(lead);
    if (clave === null || clave === "") continue;
    if (esVeredictoContactado(leerVeredictoContactado(contactados, clave))) total += 1;
  }
  return total;
}

const METODOS_ATRIBUCION = new Set(["utm_campaign", "campana", "fecha"]);

function resolverAtribucion(entrada) {
  if (
    entrada &&
    typeof entrada === "object" &&
    !Object.hasOwn(entrada, "metodo") &&
    entrada.atribucion &&
    typeof entrada.atribucion === "object"
  ) {
    return entrada.atribucion;
  }
  return entrada;
}

export function agregarMetricas({
  clinica,
  leads = [],
  meta = {},
  atribuciones = null,
  contactados = null,
} = {}) {
  const filtroMeta = filtrarMetaDesde(meta, clinica?.desde);
  const campanasMeta = filtroMeta.campanas;
  const diario = filtroMeta.diario;
  const excluidas = filtroMeta.excluidas;

  const idsExcluidos = new Set();
  const nombresExcluidos = new Set();
  for (const campana of excluidas ?? []) {
    if (campana?.id !== null && campana?.id !== undefined) {
      idsExcluidos.add(String(campana.id));
    }
    const nombre = normalizarNombreCampana(campana?.nombre ?? "");
    if (nombre !== "") nombresExcluidos.add(nombre);
  }
  const idsVisibles = new Set(campanasMeta.map((campana) => String(campana.id)));
  const nombresVisibles = new Set(
    campanasMeta
      .map((campana) => normalizarNombreCampana(campana?.nombre ?? ""))
      .filter((nombre) => nombre !== ""),
  );
  const esExcluida = (atribucion) => {
    if (!atribucion) return false;
    if (atribucion.excluida === true || atribucion.metodo === "excluida") return true;
    const id =
      atribucion.campanaId === null || atribucion.campanaId === undefined
        ? null
        : String(atribucion.campanaId).trim();
    if (id !== null && id !== "" && idsExcluidos.has(id) && !idsVisibles.has(id)) return true;
    const nombre = normalizarNombreCampana(atribucion.nombre ?? "");
    return (
      nombre !== "" && nombresExcluidos.has(nombre) && !nombresVisibles.has(nombre)
    );
  };

  const leadsConAtribucion = Array.isArray(atribuciones)
    ? leads.map((lead, i) => ({
        ...lead,
        atribucion: resolverAtribucion(atribuciones[i]) ?? null,
      }))
    : atribuirLeads(leads, { campanas: campanasMeta, diario, excluidas });

  const conteoMetodos = { utm_campaign: 0, campana: 0, fecha: 0, sin_atribucion: 0 };
  const gruposPorId = new Map();
  const gruposPorNombre = new Map();
  const sinCampana = [];

  for (const lead of leadsConAtribucion) {
    if (esExcluida(lead.atribucion)) continue;
    const atribucion = lead.atribucion ?? {
      campanaId: null,
      nombre: null,
      metodo: "sin_atribucion",
    };
    const id = atribucion.campanaId === null || atribucion.campanaId === undefined
      ? null
      : String(atribucion.campanaId).trim();
    const idValido = id !== null && id !== "" ? id : null;
    const nombre = normalizarNombreCampana(atribucion.nombre ?? "");
    const metodo =
      METODOS_ATRIBUCION.has(atribucion.metodo) && (idValido !== null || nombre !== "")
        ? atribucion.metodo
        : "sin_atribucion";
    conteoMetodos[metodo] += 1;
    if (metodo === "sin_atribucion") {
      sinCampana.push(lead);
      continue;
    }

    if (idValido !== null) {
      if (!gruposPorId.has(idValido)) {
        gruposPorId.set(idValido, { id: idValido, nombre: atribucion.nombre ?? null, leads: [] });
      }
      const grupo = gruposPorId.get(idValido);
      if (!grupo.nombre && atribucion.nombre) grupo.nombre = atribucion.nombre;
      grupo.leads.push(lead);
      continue;
    }

    if (!gruposPorNombre.has(nombre)) {
      gruposPorNombre.set(nombre, { id: null, nombre, leads: [] });
    }
    gruposPorNombre.get(nombre).leads.push(lead);
  }

  const incluidas = [];
  const idsMeta = new Set();
  for (const campana of campanasMeta) {
    const id = String(campana.id);
    idsMeta.add(id);
    const grupo = gruposPorId.get(id) ?? null;
    const gasto = campana.gasto === null || campana.gasto === undefined
      ? null
      : Number(campana.gasto);
    if ((typeof gasto === "number" && gasto > 0) || (grupo && grupo.leads.length > 0)) {
      incluidas.push({ campana: { ...campana, id }, grupo });
    }
  }

  for (const [id, grupo] of gruposPorId) {
    if (idsMeta.has(id) || grupo.leads.length === 0) continue;
    incluidas.push({
      campana: {
        id,
        nombre: grupo.nombre ?? id,
        objetivo: null,
        estado: null,
        activa: null,
        inicio: null,
        fin: null,
        gasto: null,
        clics: null,
        mensajes: null,
        visitasPerfil: null,
      },
      grupo,
    });
  }

  for (const [, grupo] of gruposPorNombre) {
    if (grupo.leads.length === 0) continue;
    incluidas.push({
      campana: {
        id: null,
        nombre: grupo.nombre,
        objetivo: null,
        estado: null,
        activa: null,
        inicio: null,
        fin: null,
        gasto: null,
        clics: null,
        mensajes: null,
        visitasPerfil: null,
      },
      grupo,
    });
  }

  incluidas.sort((a, b) => {
    const inicioA = a.campana.inicio ?? "";
    const inicioB = b.campana.inicio ?? "";
    if (inicioA !== inicioB) return inicioB.localeCompare(inicioA);
    const nombreA = String(a.campana.nombre ?? a.campana.id ?? "");
    const nombreB = String(b.campana.nombre ?? b.campana.id ?? "");
    return nombreA.localeCompare(nombreB);
  });

  const filasCampana = incluidas.map(({ campana, grupo }) =>
    filaDeCampana(
      campana,
      resumenFunnel(grupo?.leads ?? []),
      contarContactados(grupo?.leads ?? [], contactados),
    ),
  );

  const filaSinCampana =
    sinCampana.length > 0
      ? filaSinCampanaDe(resumenFunnel(sinCampana), contarContactados(sinCampana, contactados))
      : null;
  const filasConDatos = [...filasCampana, ...(filaSinCampana ? [filaSinCampana] : [])];
  const filaTotal = filaTotalDe(filasConDatos);
  const filaCoste = filaCosteDe(filaTotal);
  const filaConversion = filaConversionDe(filaTotal);
  const totales = resumenTotalDe(filaTotal);
  const textoDiagnostico = crearTextoDiagnostico(totales, conteoMetodos.sin_atribucion);
  const textoNota = crearNotaAtribucion(conteoMetodos);
  const filaDiagnostico = filaEtiquetaTexto("Diagnóstico", textoDiagnostico);
  const filaNota = filaEtiquetaTexto("Nota de atribución", textoNota);

  return {
    clinica: clinica?.key ?? null,
    nombre: clinica?.nombre ?? null,
    hojaDestino: clinica?.tabMetricas ?? null,
    cabecera: CABECERA_METRICAS,
    filas: [
      ...filasCampana,
      ...(filaSinCampana ? [filaSinCampana] : []),
      filaTotal,
      filaCoste,
      filaConversion,
      filaDiagnostico,
      filaNota,
    ],
    filasCampana,
    filaSinCampana,
    filaTotal,
    filaCoste,
    filaConversion,
    filaDiagnostico,
    filaNota,
    totales,
    atribucionPorMetodo: conteoMetodos,
    diagnostico: textoDiagnostico,
    notaAtribucion: textoNota,
  };
}
