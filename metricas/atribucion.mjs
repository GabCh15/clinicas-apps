/**
 * Atribución lead → campaña (S2), en tres niveles:
 *
 *   1. UTM_CAMPAIGN: id de Meta (o, si la clínica escribió el nombre ahí, su
 *      nombre normalizado).
 *   2. CAMPAÑA: nombre escrito por la clínica, normalizado (NFKD, espacios
 *      colapsados, mayúsculas). Si casa con una campaña de Meta se devuelve su
 *      id; si no, se conserva como nombre.
 *   3. Por fecha: campaña con más gasto del día del lead (aproximación
 *      declarada en la hoja).
 *
 * Devuelve `{ campanaId, nombre, metodo }`; si no hay ningún dato, `null` y
 * `metodo: "sin_atribucion"`.
 */

export function normalizarNombreCampana(valor) {
  return String(valor ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

const textoLimpio = (valor) => {
  const texto = String(valor ?? "").trim();
  return texto === "" ? null : texto;
};

const numero = (valor) => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};

function construirIndice({ campanas = [], diario = null, excluidas = [] } = {}) {
  const porId = new Map();
  const porNombre = new Map();
  for (const campana of campanas ?? []) {
    if (campana?.id === null || campana?.id === undefined) continue;
    const id = String(campana.id);
    porId.set(id, campana);
    const nombre = normalizarNombreCampana(campana.nombre ?? "");
    if (nombre !== "" && !porNombre.has(nombre)) porNombre.set(nombre, campana);
  }

  const idsExcluidos = new Set();
  const nombresExcluidos = new Set();
  for (const campana of excluidas ?? []) {
    if (campana?.id !== null && campana?.id !== undefined) {
      idsExcluidos.add(String(campana.id));
    }
    const nombre = normalizarNombreCampana(campana?.nombre ?? "");
    if (nombre !== "") nombresExcluidos.add(nombre);
  }

  const indiceDiario = {};
  const acumular = (fecha, id, gasto) => {
    if (!fecha || id === null || id === undefined) return;
    const valor = numero(gasto);
    const dia = (indiceDiario[fecha] ??= {});
    dia[String(id)] = numero(dia[String(id)]) + valor;
  };

  for (const campana of campanas ?? []) {
    if (!campana?.gastoDiario || typeof campana.gastoDiario !== "object") continue;
    for (const [fecha, gasto] of Object.entries(campana.gastoDiario)) {
      acumular(String(fecha).slice(0, 10), campana.id, gasto);
    }
  }
  if (diario && typeof diario === "object") {
    for (const [fecha, mapa] of Object.entries(diario)) {
      if (!mapa || typeof mapa !== "object") continue;
      const dia = (indiceDiario[String(fecha).slice(0, 10)] ??= {});
      for (const [id, gasto] of Object.entries(mapa)) {
        dia[String(id)] = numero(gasto);
      }
    }
  }

  return { porId, porNombre, indiceDiario, idsExcluidos, nombresExcluidos };
}

export function atribuirLead(lead, contexto = {}) {
  const indice = contexto?._indice ?? construirIndice(contexto);
  const { porId, porNombre, indiceDiario, idsExcluidos, nombresExcluidos } = indice;
  const excluida = () => ({ campanaId: null, nombre: null, metodo: "excluida", excluida: true });

  // Nivel 1 · UTM_CAMPAIGN (id de Meta)
  const utm = textoLimpio(lead?.utmCampaign);
  if (utm !== null) {
    const campana = porId.get(utm);
    if (campana) {
      return {
        campanaId: String(campana.id),
        nombre: campana.nombre ?? null,
        metodo: "utm_campaign",
      };
    }
    const utmNormalizado = normalizarNombreCampana(utm);
    const campanaPorNombre = porNombre.get(utmNormalizado);
    if (campanaPorNombre) {
      return {
        campanaId: String(campanaPorNombre.id),
        nombre: campanaPorNombre.nombre ?? null,
        metodo: "utm_campaign",
      };
    }
    if (idsExcluidos.has(utm) || nombresExcluidos.has(utmNormalizado)) return excluida();
    return { campanaId: utm, nombre: null, metodo: "utm_campaign" };
  }

  // Nivel 2 · CAMPAÑA (nombre escrito por la clínica)
  const campanaClínica = textoLimpio(lead?.campana);
  if (campanaClínica !== null) {
    const nombreNormalizado = normalizarNombreCampana(campanaClínica);
    const campana = porNombre.get(nombreNormalizado);
    if (campana) {
      return {
        campanaId: String(campana.id),
        nombre: campana.nombre ?? nombreNormalizado,
        metodo: "campana",
      };
    }
    if (
      nombresExcluidos.has(nombreNormalizado) ||
      idsExcluidos.has(campanaClínica.trim())
    ) {
      return excluida();
    }
    return { campanaId: null, nombre: nombreNormalizado, metodo: "campana" };
  }

  // Nivel 3 · por fecha: campaña con más gasto del día del lead
  const fecha = textoLimpio(lead?.fecha);
  if (fecha !== null) {
    const dia = indiceDiario[fecha.slice(0, 10)];
    if (dia) {
      let mejorId = null;
      let mejorGasto = 0;
      for (const [id, gasto] of Object.entries(dia)) {
        const valor = numero(gasto);
        if (
          valor > mejorGasto ||
          (valor === mejorGasto && valor > 0 && (mejorId === null || id < mejorId))
        ) {
          mejorId = id;
          mejorGasto = valor;
        }
      }
      if (mejorId !== null) {
        const campana = porId.get(mejorId);
        return {
          campanaId: mejorId,
          nombre: campana?.nombre ?? null,
          metodo: "fecha",
        };
      }
    }
  }

  return { campanaId: null, nombre: null, metodo: "sin_atribucion" };
}

/** Adjunta `atribucion` a cada lead reutilizando los índices del lote. */
export function atribuirLeads(leads, contexto = {}) {
  const indice = construirIndice(contexto);
  const contextoConIndice = { ...contexto, _indice: indice };
  return (leads ?? []).map((lead) => ({
    ...lead,
    atribucion: atribuirLead(lead, contextoConIndice),
  }));
}
