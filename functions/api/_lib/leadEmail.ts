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
import type { LeadRow } from "../adapters/base";

export const BRAND = {
  verde: "#064c2d",
  lima: "#caff00",
  tinta: "#111511",
  muted: "#657068",
  linea: "#dfe3dc",
  fondo: "#f4f5f1",
  crema: "#fbfcf9",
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
};

/** Emoji y código que ya usa el asunto (`🟤 BL · IMP`). */
export const MARCAS_CLINICA: Record<string, { emoji: string; code: string }> = {
  goi: { emoji: "🟢", code: "GOI" },
  "sanchez-arranz": { emoji: "🔵", code: "SA" },
  dentalara: { emoji: "🔴", code: "DA" },
  fades: { emoji: "🟠", code: "FA" },
  "doctor-touron": { emoji: "🟣", code: "DT" },
  "trinidad-fonolla": { emoji: "🟡", code: "TF" },
  "barbara-lizaur": { emoji: "🟤", code: "BL" },
  "kp-dental": { emoji: "⚫", code: "KP" },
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

/** `wa.me` quiere el número sin `+`, sin espacios y sin ceros iniciales. */
export function whatsappHref(telefono: string): string {
  const limpio = String(telefono ?? "").replace(/[^\d]/g, "").replace(/^00/, "");
  // wa.me quiere el número completo con país; un fijo de 9 cifras es español.
  const numero = limpio.length === 9 ? `34${limpio}` : limpio;
  return `https://wa.me/${numero}`;
}

export interface LeadEmailInput {
  clinic: string;
  row: LeadRow;
  /** Página de gracias de la campaña, para el pie técnico. */
  redirect?: string;
  /** Lead de prueba: se marca en el cuerpo, no solo en el asunto. */
  esPrueba?: boolean;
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
  const { clinic, row, redirect, esPrueba } = input;
  const clinica = nombreClinica(clinic);
  const marca = MARCAS_CLINICA[clinic] ?? { emoji: "⚪", code: clinic.slice(0, 3).toUpperCase() };
  const servicio = legibleSlug(row.slug);
  const nombre = String(row.nombre ?? "").trim();
  const telefono = String(row.telefono ?? "").trim();
  const email = String(row.email ?? "").trim();
  const horario = row.horario ? ETIQUETAS_HORARIO[row.horario] ?? row.horario : "";
  const campana = String(row.utms?.["utm_campaign"] ?? "").trim();

  const asunto = `${esPrueba ? "🧪 TEST · " : ""}${marca.emoji} ${marca.code} · ${servicio.slice(0, 12)} — ${nombre || "Lead"}`;

  const filas = [
    fila("Nombre", nombre || "(sin nombre)", { fuerte: true }),
    fila("Móvil", escaparHtml(telefono), { html: true, fuerte: true }),
    email ? fila("Email", escaparHtml(email), { html: true }) : "",
    horario ? fila("Prefiere que le llamen", horario) : "",
    fila("Le interesa", servicio),
    campana ? fila("Campaña", campana) : "",
  ]
    .filter(Boolean)
    .join("\n");

  const botones = [
    telefono
      ? `<a href="${escaparHtml(telHref(telefono))}" style="display:inline-block;background:${BRAND.verde};color:#ffffff;text-decoration:none;font:600 15px/1 ${FUENTE};padding:14px 22px;border-radius:10px">Llamar ahora</a>`
      : "",
    telefono
      ? `<a href="${escaparHtml(whatsappHref(telefono))}" style="display:inline-block;background:${BRAND.lima};color:${BRAND.tinta};text-decoration:none;font:600 15px/1 ${FUENTE};padding:14px 22px;border-radius:10px">Escribir por WhatsApp</a>`
      : "",
  ]
    .filter(Boolean)
    .join("&nbsp;&nbsp;");

  const avisoPrueba = esPrueba
    ? `<tr><td style="padding:0 32px 8px">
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
<body style="margin:0;padding:0;background:${BRAND.fondo}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Nuevo lead de ${escaparHtml(clinica)}: ${escaparHtml(nombre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${BRAND.fondo};padding:24px 12px">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid ${BRAND.linea}">

      <tr><td style="background:${BRAND.verde};padding:22px 32px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td valign="middle">
            <img src="${BRAND.logo}" width="132" height="24" alt="Publiparadentistas" style="display:block;border:0;outline:none;text-decoration:none;height:auto;max-width:132px;filter:brightness(0) invert(1)">
          </td>
          <td valign="middle" align="right" style="font:600 12px/1.2 ${FUENTE};color:${BRAND.lima};letter-spacing:.08em;text-transform:uppercase">Nuevo lead</td>
        </tr></table>
      </td></tr>

      <tr><td style="padding:26px 32px 6px">
        <div style="font:600 12px/1.2 ${FUENTE};color:${BRAND.muted};letter-spacing:.08em;text-transform:uppercase">${escaparHtml(clinica)}</div>
        <h1 style="margin:8px 0 0;font:700 26px/1.2 ${FUENTE};color:${BRAND.tinta}">${escaparHtml(nombre || "Nuevo contacto")}</h1>
        <p style="margin:8px 0 0;font:400 15px/1.5 ${FUENTE};color:${BRAND.muted}">Ha pedido información sobre <strong style="color:${BRAND.tinta};font-weight:600">${escaparHtml(servicio.toLowerCase())}</strong> en la web. Llámalo cuanto antes: los leads que se enfrían se pierden.</p>
      </td></tr>

      ${avisoPrueba}

      <tr><td style="padding:16px 32px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${filas}</table>
      </td></tr>

      ${botones ? `<tr><td style="padding:24px 32px 8px">${botones}</td></tr>` : ""}

      <tr><td style="padding:20px 32px 28px">
        <p style="margin:0;font:400 12px/1.6 ${FUENTE};color:${BRAND.muted}">Este aviso se genera solo cuando alguien rellena un formulario en la web de ${escaparHtml(clinica)}. Si respondes a este correo, no le escribes al paciente: escríbele al móvil o por WhatsApp.</p>
      </td></tr>

      <tr><td style="background:${BRAND.crema};border-top:1px solid ${BRAND.linea};padding:16px 32px">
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
    horario ? `Prefiere que le llamen: ${horario}` : "",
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
