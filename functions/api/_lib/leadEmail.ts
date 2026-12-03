/**
 * Correo de aviso de lead, con la marca de Publiparadentistas.
 *
 * Se manda HTML y texto: el HTML para quien lo ve, el texto para quien lo lee en
 * un reloj o tiene las imágenes bloqueadas. Los dos dicen lo mismo.
 *
 * Reglas de la casa para correo, porque los clientes de correo son de 2005:
 * - tablas y estilos en línea, nada de grid ni flex
 * - nada de imágenes que hagan falta para entender el aviso: si el logo no
 *   carga, el alt dice quién escribe y el contenido sigue completo
 * - todos los datos del paciente vienen del formulario: se ESCAPAN siempre
 *
 * Marca (la misma del panel y de la web): verde #064c2d, lima #caff00, tinta
 * #111511, muted #657068, línea #dfe3dc, fondo #f4f5f1, Bricolage Grotesque con
 * respaldo de sistema. Logo: https://publiparadentistas.com/LOGO-PPD.png
 */
import { campaignLabel } from "./campanas";
import type { LeadRow } from "../adapters/base";

export const BRAND = {
  verde: "#064c2d",
  lima: "#caff00",
  tinta: "#111511",
  muted: "#657068",
  linea: "#dfe3dc",
  fondo: "#f4f5f1",
  crema: "#fbfcf9",
  rojo: "#ff3824",
  logo: "https://publiparadentistas.com/LOGO-PPD.png",
} as const;

const FUENTE =
  "'Bricolage Grotesque', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** Nombre comercial de cada clínica, el mismo que publica su política. */
const NOMBRES: Record<string, string> = {
  dentalara: "Clínica Dental Dentalara",
  "sanchez-arranz": "Clínica Dental Sánchez Arranz",
  goi: "Clínica Dental Goi",
  "kp-dental": "Clínica Dental KP",
  fades: "Clínica Dental Fades",
  "doctor-touron": "Clínica Dental Doctor Tourón",
  "barbara-lizaur": "Clínica Dental Bárbara Lizaur",
  "trinidad-fonolla": "Clínica Trinidad Fonollá",
  "lahera-dental": "Clínica Laheradental",
};

/** Emoji y código que ya usa el asunto (`🟤 BL · IMP`). */
export const MARCAS_CLINICA: Record<string, { emoji: string; code: string }> = {
  goi: { emoji: "🟢", code: "GOI" },
  "sanchez-arranz": { emoji: "🔵", code: "SA" },
  dentalara: { emoji: "🔴", code: "DE" },
  fades: { emoji: "🟠", code: "FA" },
  "doctor-touron": { emoji: "🟣", code: "DT" },
  "trinidad-fonolla": { emoji: "🟡", code: "TF" },
  "barbara-lizaur": { emoji: "🟤", code: "BL" },
  "kp-dental": { emoji: "⚫", code: "KP" },
  "lahera-dental": { emoji: "🔶", code: "LH" },
};

export function nombreClinica(clinic: string): string {
  return NOMBRES[clinic] ?? clinic;
}

/** Escapa lo que escribe el paciente: el correo nunca inyecta HTML. */
export function escaparHtml(valor: unknown): string {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "vuelta-cole" → "Vuelta cole": legible sin inventar un diccionario. */
/**
 * Lo que el paciente viene a hacerse, por clinica y landing. El slug solo no lo
 * dice: "sonrisa" no es un servicio y "vuelta-cole" era el nombre de una
 * campana. Quien lee el correo tiene que entender en una linea que se le ofrece.
 */
const SERVICIO_POR_LANDING: Record<string, Record<string, string>> = {
  "trinidad-fonolla": { sonrisa: "Ortodoncia", "vuelta-cole": "Ortodoncia" },
};

export function legibleSlug(slug?: string): string {
  const limpio = String(slug ?? "").trim();
  if (!limpio) return "Lead";
  const texto = limpio.replace(/[-_]+/g, " ").trim();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Un móvil español se puede marcar con `tel:` sin espacios ni símbolos. */
export function telHref(telefono: string): string {
  const crudo = String(telefono ?? "").replace(/[^\d+]/g, "");
  // 0034… y 34… son el mismo número que +34…; un fijo de 9 cifras es español.
  let numero = crudo.startsWith("+") ? crudo.slice(1) : crudo;
  numero = numero.replace(/^00/, "");
  if (!numero.startsWith("34") && numero.length === 9) numero = `34${numero}`;
  return `tel:+${numero}`;
}

export interface LeadEmailInput {
  clinic: string;
  row: LeadRow;
  /** Página de gracias de la campaña, para el pie técnico. */
  redirect?: string;
  /** Lead de prueba: se marca en el cuerpo, no solo en el asunto. */
  esPrueba?: boolean;
  /** Respuestas del cuestionario: el paso 2 completa un lead que ya avisó. */
  detalles?: string[];
}

export interface LeadEmail {
  subject: string;
  html: string;
  text: string;
}

const ETIQUETAS_HORARIO: Record<string, string> = {
  manana: "Mañana",
  mediodia: "Mediodía",
  tarde: "Tarde",
};

function fila(label: string, valor: string, opciones: { html?: boolean; fuerte?: boolean } = {}): string {
  const contenido = opciones.html ? valor : escaparHtml(valor);
  const peso = opciones.fuerte ? "600" : "400";
  return `<tr>
    <td style="padding:10px 0;border-bottom:1px solid ${BRAND.linea};font:400 13px/1.4 ${FUENTE};color:${BRAND.muted};width:38%;vertical-align:top">${escaparHtml(label)}</td>
    <td style="padding:10px 0;border-bottom:1px solid ${BRAND.linea};font:${peso} 15px/1.4 ${FUENTE};color:${BRAND.tinta};vertical-align:top">${contenido}</td>
  </tr>`;
}

/**
 * Renderiza el aviso. Puro: mismas entradas, mismo HTML; sin red ni fecha oculta.
 */
export function renderLeadEmail(input: LeadEmailInput): LeadEmail {
  const { clinic, row, redirect, esPrueba, detalles } = input;
  const clinica = nombreClinica(clinic);
  const marca = MARCAS_CLINICA[clinic] ?? { emoji: "⚪", code: clinic.slice(0, 3).toUpperCase() };
  const servicio = SERVICIO_POR_LANDING[clinic]?.[String(row.slug ?? "").trim()] ?? legibleSlug(row.slug);
  const nombre = String(row.nombre ?? "").trim();
  const telefono = String(row.telefono ?? "").trim();
  const email = String(row.email ?? "").trim();
  // El horario quedó depreciado en los formularios: si un lead viejo lo trae,
  // no se muestra como si el paciente lo hubiera elegido hoy.
  const horario = "";
  // El id de campaña se traduce al nombre legible con el mismo mapa que usa la
  // hoja: quien lee el correo reconoce "KP | MORATALAZ | CBO 50" y no un número.
  const campana = campaignLabel(String(row.utms?.["utm_campaign"] ?? "").trim());

  const asunto = `${esPrueba ? "🧪 TEST · " : ""}${marca.emoji} ${marca.code} · ${servicio.slice(0, 12)} — ${nombre || "Lead"}`;

  const filas = [
    fila("Nombre", nombre || "(sin nombre)", { fuerte: true }),
    fila("Móvil", escaparHtml(telefono), { html: true, fuerte: true }),
    email ? fila("Email", escaparHtml(email), { html: true }) : "",
    fila("Le interesa", servicio),
    campana ? fila("Campaña", campana) : "",
    ...(detalles?.length
      ? [fila("Cuestionario", detalles.map((linea) => escaparHtml(linea)).join("<br>"), { html: true })]
      : []),
  ]
    .filter(Boolean)
    .join("\n");

  // Un solo botón: llamar. El aviso es para que alguien coja el teléfono.
  const botones = telefono
    ? `<a href="${escaparHtml(telHref(telefono))}" style="display:block;background:${BRAND.verde};color:#ffffff;text-align:center;text-decoration:none;font:600 16px/1 ${FUENTE};padding:16px 22px;border-radius:12px">Llamar ahora</a>`
    : "";

  const avisoPrueba = esPrueba
    ? `<tr><td style="padding:0 24px 8px">
         <div style="background:#fff6d6;border:1px solid #f0d98a;border-radius:10px;padding:12px 14px;font:600 13px/1.4 ${FUENTE};color:#6b5300">
           Lead de prueba. No es un paciente: este aviso solo llega a los buzones internos.
         </div>
       </td></tr>`
    : "";

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${escaparHtml(asunto)}</title>
</head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Nuevo lead de ${escaparHtml(clinica)}: ${escaparHtml(nombre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff">

      <tr><td style="padding:22px 24px 14px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td valign="bottom" style="white-space:nowrap">
            <span style="font:800 24px/1 ${FUENTE};color:${BRAND.verde};letter-spacing:-.02em">Publi<span style="color:${BRAND.rojo}">.</span></span>
            <span style="font:600 10px/1 ${FUENTE};color:${BRAND.muted};letter-spacing:.14em;text-transform:uppercase;padding-left:6px;white-space:nowrap">para Dentistas</span>
          </td>
          <td valign="bottom" align="right" width="1" style="white-space:nowrap">
            <span style="display:inline-block;background:${BRAND.verde};color:${BRAND.lima};font:700 11px/1 ${FUENTE};letter-spacing:.04em;text-transform:uppercase;padding:8px 12px;border-radius:14px;white-space:nowrap">${esPrueba ? "Ejemplo" : "Nuevo lead"}</span>
          </td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:0 24px"><div style="height:3px;background:${BRAND.lima};border-radius:2px"></div></td></tr>

      <tr><td style="padding:22px 24px 6px">
        <div style="font:600 12px/1.2 ${FUENTE};color:${BRAND.muted};letter-spacing:.08em;text-transform:uppercase">${escaparHtml(clinica)}</div>
        <h1 style="margin:8px 0 0;font:700 26px/1.2 ${FUENTE};color:${BRAND.tinta}">${escaparHtml(nombre || "Nuevo contacto")}</h1>
      </td></tr>

      ${botones ? `<tr><td style="padding:18px 24px 0">${botones}</td></tr>` : ""}

      <tr><td style="padding:14px 24px 0">
        <p style="margin:0;font:400 15px/1.5 ${FUENTE};color:${BRAND.muted}">Llámalo cuanto antes.</p>
      </td></tr>

      ${avisoPrueba}

      <tr><td style="padding:14px 24px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${filas}</table>
      </td></tr>

      <tr><td style="padding:16px 24px 24px">
        <p style="margin:0;font:400 12px/1.6 ${FUENTE};color:${BRAND.muted}">Este aviso se genera solo cuando alguien rellena un formulario en la web de ${escaparHtml(clinica)}. Si respondes a este correo, no le escribes al paciente: llámale al móvil.</p>
      </td></tr>

      <tr><td style="background:${BRAND.crema};border-top:1px solid ${BRAND.linea};padding:14px 24px">
        <div style="font:400 11px/1.6 ${FUENTE};color:${BRAND.muted}">
          Publiparadentistas · gestión de campañas para clínicas dentales<br>
          ${redirect ? `Origen: ${escaparHtml(redirect)}` : "Origen: formulario de la web"}
        </div>
      </td></tr>

    </table>
  </td></tr>
</table>
</body>
</html>`;

  const text = [
    `NUEVO LEAD · ${clinica}`,
    esPrueba ? "(LEAD DE PRUEBA — no es un paciente)" : "",
    "",
    `Nombre: ${nombre || "(sin nombre)"}`,
    `Móvil: ${telefono}`,
    email ? `Email: ${email}` : "",
    `Le interesa: ${servicio}`,
    campana ? `Campaña: ${campana}` : "",
    "",
    "Este aviso se genera solo cuando alguien rellena un formulario en la web.",
    "Si respondes a este correo, no le escribes al paciente.",
    redirect ? `Origen: ${redirect}` : "",
  ]
    .filter((linea) => linea !== "")
    .join("\n");

  return { subject: asunto, html, text };
}
