/**
 * Lectura de Meta Marketing API para las métricas.
 *
 * Reutiliza `clienteMeta` de `scripts/lib/campana/meta.mjs` (Graph v21.0,
 * `Authorization: Bearer`, token redactado y `ErrorMeta`): las lecturas de
 * campañas e insights pasan por `cliente.leer`, que es el único método de
 * lectura del cliente compartido.
 *
 * Datos por campaña: gasto, clics (`inline_link_clicks`), mensajes, estado, inicio y fin. El fin es
 * el último día con gasto real (`spend > 0`); una campaña ACTIVA no tiene
 * fecha de fin. El gasto diario se pide con `date_preset=maximum` y
 * `time_increment=1` (formato verificado contra la API).
 */
import { clienteMeta, URL_POR_DEFECTO, VERSION_POR_DEFECTO } from "../scripts/lib/campana/meta.mjs";

const redondear = (valor, decimales = 2) => {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
};

const numero = (valor) => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};

const ACCIONES_MENSAJES = [
  "onsite_conversion.messaging_conversation_started_7d",
  "onsite_conversion.total_messaging_connection",
  "onsite_conversion.messaging_first_reply",
  "onsite_conversion.messaging_conversation_replied_7d",
  "onsite_conversion.messaging_conversation_started",
];

const ACCIONES_VISITAS_PERFIL = [
  "onsite_conversion.profile_visit",
  "onsite_conversion.profile_visit_total",
  "profile_visit",
];

/** Códigos Graph transitorios: se reintenta la lectura; los definitivos no. */
const CODIGOS_TRANSITORIOS_META = new Set([1, 2, 4, 17, 613, 80000, 80004]);
/** 3 reintentos además del intento inicial: esperas de 1s, 2s y 4s (+ jitter). */
export const REINTENTOS_META = 3;
const ESPERA_BASE_MS = 1000;

const esperarPorDefecto = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function esErrorTransitorioMeta({ estado, codigo, isTransient } = {}) {
  if (isTransient === true) return true;
  if (Number(estado) >= 500) return true;
  if (codigo !== undefined && codigo !== null && CODIGOS_TRANSITORIOS_META.has(Number(codigo))) {
    return true;
  }
  return false;
}

/**
 * Envuelve el `fetch` inyectado para reintentar sólo respuestas transitorias
 * de Meta, buffereando el cuerpo para que `clienteMeta` pueda leerlo igual.
 */
function crearBuscarConReintentos(buscar, { dormir = esperarPorDefecto } = {}) {
  if (typeof buscar !== "function") {
    throw new Error("falta la función de red: el cliente de Meta necesita un fetch");
  }
  return async (destino, init) => {
    for (let intento = 0; ; intento += 1) {
      const respuesta = await buscar(destino, init);
      let cuerpo = null;
      try {
        cuerpo = await respuesta.json();
      } catch {
        cuerpo = null;
      }
      const errorApi = cuerpo !== null && typeof cuerpo === "object" ? cuerpo.error : null;
      const hayError = !respuesta.ok || errorApi !== null;
      const transitorio =
        hayError &&
        esErrorTransitorioMeta({
          estado: respuesta.status,
          codigo: errorApi?.code,
          isTransient: errorApi?.is_transient,
        });
      if (!transitorio || intento >= REINTENTOS_META) {
        return {
          ok: respuesta.ok,
          status: respuesta.status,
          json: async () => cuerpo,
        };
      }
      const base = ESPERA_BASE_MS * 2 ** intento;
      // Jitter acotado (hasta 25% de la base) para no repetir la misma espera.
      await dormir(base + Math.floor(Math.random() * base * 0.25));
    }
  };
}

/** `actions` de Meta → Map `action_type → valor` (suma si se repite). */
export function parsearAcciones(acciones) {
  const mapa = new Map();
  for (const accion of acciones ?? []) {
    const tipo = accion?.action_type;
    if (!tipo) continue;
    const valor = Number(accion?.value);
    if (!Number.isFinite(valor)) continue;
    mapa.set(tipo, (mapa.get(tipo) ?? 0) + valor);
  }
  return mapa;
}

function primeraAccion(mapa, prioridad) {
  for (const tipo of prioridad) {
    if (mapa.has(tipo)) return mapa.get(tipo);
  }
  return null;
}

export function extraerMensajes(acciones) {
  const mapa = acciones instanceof Map ? acciones : parsearAcciones(acciones);
  return primeraAccion(mapa, ACCIONES_MENSAJES) ?? 0;
}

export function extraerVisitasPerfil(acciones) {
  const mapa = acciones instanceof Map ? acciones : parsearAcciones(acciones);
  return primeraAccion(mapa, ACCIONES_VISITAS_PERFIL);
}

function extraerAfter(paging) {
  const cursor = paging?.cursors?.after;
  if (cursor) return String(cursor);
  const siguiente = paging?.next;
  if (!siguiente) return null;
  try {
    return new URL(String(siguiente)).searchParams.get("after");
  } catch {
    return null;
  }
}

/**
 * `clienteMeta.leer` sólo acepta `{ id, campos }`; la ruta con su query viaja
 * en `id` y `campos` se serializa como `fields`. Así no se duplica la
 * autenticación, el manejo de errores ni la redacción del token.
 */
async function listar(cliente, ruta, campos, parametros = {}) {
  const datos = [];
  let after = null;
  for (let pagina = 0; pagina < 50; pagina += 1) {
    const query = new URLSearchParams();
    for (const [clave, valor] of Object.entries(parametros)) {
      if (valor !== undefined && valor !== null) query.set(clave, String(valor));
    }
    if (after) query.set("after", after);
    const rutaConQuery = query.toString() === "" ? ruta : `${ruta}?${query.toString()}`;
    const cuerpo = await cliente.leer({ id: rutaConQuery, campos });
    if (Array.isArray(cuerpo?.data)) datos.push(...cuerpo.data);
    if (!cuerpo?.paging?.next) break;
    const siguiente = extraerAfter(cuerpo.paging);
    if (!siguiente) break;
    after = siguiente;
  }
  return datos;
}

function fusionarInsight(porId, fila) {
  const id = String(fila?.campaign_id ?? "");
  if (id === "") return;
  const previo = porId.get(id);
  const acciones = parsearAcciones(fila?.actions);
  if (!previo) {
    porId.set(id, {
      campaign_id: id,
      campaign_name: fila?.campaign_name ?? null,
      spend: numero(fila?.spend),
      inline_link_clicks: numero(fila?.inline_link_clicks),
      acciones,
    });
    return;
  }
  previo.spend += numero(fila?.spend);
  previo.inline_link_clicks += numero(fila?.inline_link_clicks);
  for (const [tipo, valor] of acciones) {
    previo.acciones.set(tipo, (previo.acciones.get(tipo) ?? 0) + valor);
  }
  if (!previo.campaign_name && fila?.campaign_name) previo.campaign_name = fila.campaign_name;
}

export function normalizarCampanaMeta(campana, insight = null, gastoDiario = {}) {
  const estado = campana?.effective_status ?? campana?.status ?? null;
  const activa = estado === "ACTIVE";
  const inicio = String(campana?.start_time ?? "").slice(0, 10) || null;

  const diario = {};
  for (const [fecha, gasto] of Object.entries(gastoDiario ?? {})) {
    const dia = String(fecha).slice(0, 10);
    const valor = numero(gasto);
    if (dia !== "" && valor > 0) diario[dia] = redondear(valor, 2);
  }
  const diasConGasto = Object.keys(diario).sort();
  const fin = activa ? null : (diasConGasto.length ? diasConGasto[diasConGasto.length - 1] : null);

  const acciones = insight?.acciones instanceof Map ? insight.acciones : parsearAcciones(insight?.actions);
  const gasto = redondear(numero(insight?.spend ?? insight?.gasto), 2);
  const clics = numero(insight?.inline_link_clicks);
  const mensajes = insight?.mensajes !== undefined ? numero(insight.mensajes) : extraerMensajes(acciones);
  const visitasPerfil =
    insight?.visitasPerfil !== undefined
      ? insight.visitasPerfil
      : extraerVisitasPerfil(acciones);

  return {
    id: String(campana.id),
    nombre: campana.name ?? null,
    objetivo: campana.objective ?? null,
    estado,
    activa,
    inicio,
    fin,
    gasto,
    clics,
    mensajes,
    visitasPerfil,
    gastoDiario: diario,
  };
}

/** Lee una cuenta de Meta: campañas + insights all-time + gasto diario. */
export async function leerMetaCuenta({
  cuenta,
  token,
  buscar = globalThis.fetch,
  url = URL_POR_DEFECTO,
  version = VERSION_POR_DEFECTO,
  dormir = esperarPorDefecto,
} = {}) {
  if (!cuenta) throw new Error("falta la cuenta de Meta (act_...)");
  const cliente = clienteMeta({
    token,
    url,
    version,
    buscar: crearBuscarConReintentos(buscar, { dormir }),
  });

  const campanasCrudas = await listar(
    cliente,
    `${cuenta}/campaigns`,
    ["id", "name", "objective", "status", "effective_status", "start_time", "stop_time"],
    { limit: 100 },
  );

  const insightsCrudos = await listar(
    cliente,
    `${cuenta}/insights`,
    ["campaign_id", "campaign_name", "spend", "inline_link_clicks", "actions"],
    { level: "campaign", date_preset: "maximum", limit: 500 },
  );

  const diariosCrudos = await listar(
    cliente,
    `${cuenta}/insights`,
    ["campaign_id", "campaign_name", "spend", "inline_link_clicks", "actions", "date_start", "date_stop"],
    { level: "campaign", date_preset: "maximum", time_increment: "1", limit: 500 },
  );

  const insightsPorId = new Map();
  for (const fila of insightsCrudos) fusionarInsight(insightsPorId, fila);

  const diario = {};
  const diarioPorCampana = new Map();
  for (const fila of diariosCrudos) {
    const id = String(fila?.campaign_id ?? "");
    const fecha = String(fila?.date_start ?? "").slice(0, 10);
    if (id === "" || fecha === "") continue;
    const gasto = numero(fila?.spend);
    if (gasto <= 0) continue;
    (diario[fecha] ??= {})[id] = redondear((diario[fecha][id] ?? 0) + gasto, 2);
    const mapaCampana = diarioPorCampana.get(id) ?? {};
    mapaCampana[fecha] = redondear((mapaCampana[fecha] ?? 0) + gasto, 2);
    diarioPorCampana.set(id, mapaCampana);
  }

  const vistos = new Set();
  const campanas = campanasCrudas.map((cruda) => {
    const id = String(cruda.id);
    vistos.add(id);
    return normalizarCampanaMeta(cruda, insightsPorId.get(id) ?? null, diarioPorCampana.get(id) ?? {});
  });

  // Una campaña con gasto en insights que no vino en el listado (p. ej.
  // archivada) no se pierde: se incluye con su id como nombre de respaldo.
  for (const [id, insight] of insightsPorId) {
    if (vistos.has(id)) continue;
    if (numero(insight.spend) <= 0) continue;
    campanas.push(
      normalizarCampanaMeta(
        { id, name: insight.campaign_name ?? id },
        insight,
        diarioPorCampana.get(id) ?? {},
      ),
    );
  }

  return { campanas, diario };
}

/**
 * Separa las campañas de una clínica según su corte `desde` (opcional):
 * se compara `inicio.slice(0,10) >= desde`. Las campañas sin fecha de inicio
 * (`inicio` null o vacío) se conservan como visibles.
 */
export function filtrarCampanasDesde(campanas, desde) {
  const lista = Array.isArray(campanas) ? campanas : [];
  const corte = desde === null || desde === undefined ? "" : String(desde).slice(0, 10);
  if (corte === "") return { visibles: lista, excluidas: [] };

  const visibles = [];
  const excluidas = [];
  for (const campana of lista) {
    const inicio = campana?.inicio === null || campana?.inicio === undefined
      ? null
      : String(campana.inicio).slice(0, 10) || null;
    if (inicio === null || inicio >= corte) visibles.push(campana);
    else excluidas.push(campana);
  }
  return { visibles, excluidas };
}

/**
 * Aplica el corte `desde` a `campanas` y quita del `diario` los ids de las
 * campañas excluidas, para que la atribución por fecha tampoco las use.
 */
export function filtrarMetaDesde(meta = {}, desde) {
  const campanas = Array.isArray(meta?.campanas) ? meta.campanas : [];
  const diarioOriginal = meta?.diario && typeof meta.diario === "object" ? meta.diario : {};
  const previas = Array.isArray(meta?.excluidas) ? meta.excluidas : [];
  const corte = desde === null || desde === undefined ? "" : String(desde).slice(0, 10);
  if (corte === "") {
    return { campanas, diario: diarioOriginal, excluidas: previas };
  }

  const { visibles, excluidas: nuevas } = filtrarCampanasDesde(campanas, corte);
  const excluidas = [...previas];
  const idsExcluidos = new Set(
    excluidas
      .map((campana) => String(campana?.id ?? ""))
      .filter((id) => id !== ""),
  );
  for (const campana of nuevas) {
    const id = String(campana?.id ?? "");
    if (id !== "" && idsExcluidos.has(id)) continue;
    excluidas.push(campana);
    if (id !== "") idsExcluidos.add(id);
  }

  if (idsExcluidos.size === 0) {
    return { campanas: visibles, diario: diarioOriginal, excluidas };
  }
  const diario = {};
  for (const [fecha, mapa] of Object.entries(diarioOriginal)) {
    if (!mapa || typeof mapa !== "object") continue;
    for (const [id, gasto] of Object.entries(mapa)) {
      if (idsExcluidos.has(String(id))) continue;
      (diario[fecha] ??= {})[String(id)] = gasto;
    }
  }
  return { campanas: visibles, diario, excluidas };
}

/** Lee todas las cuentas Meta declaradas por una clínica y las consolida. */
export async function leerMetaClinica(clinica, opciones = {}) {
  const token =
    opciones.token ??
    process.env.META_ACCESS_TOKEN ??
    process.env.META_ADS_TOKEN ??
    process.env.META_TOKEN;
  if (!token) {
    throw new Error("falta META_ACCESS_TOKEN en el entorno para leer Meta");
  }
  const campanas = [];
  const diario = {};
  for (const cuenta of clinica.cuentasMeta ?? []) {
    const resultado = await leerMetaCuenta({ ...opciones, cuenta, token });
    campanas.push(...resultado.campanas);
    for (const [fecha, mapa] of Object.entries(resultado.diario)) {
      const dia = (diario[fecha] ??= {});
      for (const [id, gasto] of Object.entries(mapa)) {
        dia[id] = redondear((dia[id] ?? 0) + gasto, 2);
      }
    }
  }
  const filtrado = filtrarMetaDesde({ campanas, diario }, clinica?.desde);
  if (filtrado.excluidas.length > 0) {
    return {
      campanas: filtrado.campanas,
      diario: filtrado.diario,
      excluidas: filtrado.excluidas,
    };
  }
  return { campanas: filtrado.campanas, diario: filtrado.diario };
}
