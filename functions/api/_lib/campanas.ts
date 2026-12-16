/**
 * Readable names for the campaigns whose ids reach the consolidated `LEADS` tab.
 *
 * Meta writes the campaign ID into `utm_campaign` (`campaigns/estandar.yaml`:
 * `utm_campaign={{campaign.id}}`), so `UTM_CAMPAIGN` stores an opaque number and
 * whoever reads the tab cannot tell two campaigns apart. `CAMPAÑA` carries the
 * readable name next to it.
 *
 * Only ids verified in this repository get a label, with the source next to the
 * entry. An id nobody can verify stays out: a label nobody can check is worse
 * than the raw number, because it looks like knowledge.
 */

/** Campaign ID → readable name, as the campaign is actually called in Meta. */
export const CAMPAIGN_LABELS: Record<string, string> = {
  // Names read from the live Meta API (GET /act_<cuenta>/campaigns) on 2026-11-24.
  // Every entry here is a verified id -> name pair; a campaign missing from this
  // map falls back to its raw id on purpose.
  "120250968945410277": "BL | IMPLANTES | CBO 70 | NOV2026",
  // Campaña de Navidad de BL: creada para la landing /navidad (verificada en
  // la cuenta act_2481806949006088 el 2/12/2026).
  "120251239052370277": "BL | NAVIDAD | CBO 70 | DIC2026",
  "52569894871794": "DT | JORNADA DENTAL | CBO 35 | NOV2026",
  "52564107031594": "DT | JORNADA IMPLANTES | CP - Landing | OCT2026 | CBO 20",
  "120250693191630097": "GOI | ALINEADORES | CBO 30 | Landing | NOV2026",
  "120250747244200097": "GOI | NAVIDAD | CBO 70 | Landing | NOV2026",
  // GOI · campaña de implantes sobre la landing /imp, creada por
  // scripts/campana.mjs y verificada en la API el 2026-12-09 (PAUSADA).
  "120250966319410097": "GOI | IMPLANTES | CBO 100 | LANDING | DIC2026",
  // Lahera · la primera campaña de Carlet (nombre copiado de la API).
  "120254222712320486": "LAHERA | IMPLANTES | CBO 60 | LANDING | DIC2026",
  "120254323707460486": "LAHERA | IMPLANTES V1 | CBO 60 | LANDING | DIC2026",
  // Alta 11/12/2026 con el plan lahera-impl-v2 (cuatro anuncios). ACTIVA.
  "120254392331270486": "LAHERA | IMPLANTES V2 | CBO 60 | LANDING | DIC2026",
  // KP · escalamiento vertical de la sede de Tetuán (nombre copiado de la API).
  "120252942905570104": "KP | AV. DE ASTURIAS | IMPLANTES | ABO 150 | LANDING | DIC2026",
  // id: campaigns/planes/goi-alineadores.yaml · name: tests/campana-dry-run.test.ts (leída de la API)
  "120250361176390097": "GOI | ALINEADORES | ABO 15 | Landing | NOV2026",
  "120250343035310097": "GOI | PEQUES | CBO 10 | Landing | NOV2026",
  "120252526511080104": "KP | AV. ASTURIAS | CBO 100 | IMPLANTES",
  "120252526503390104": "KP | MORATALAZ | ABO 25 | IMPLANTES",
  "120252711511700104": "KP | MORATALAZ | CBO 50 | IMPLANTES",
  "120252736906820104": "KP | PROFESIONES MORATALAZ | CBO 20 | IMPL",
  // Verificadas contra la API el 2026-12-05 (`node scripts/campanas-mapa.mjs`).
  // Son las que estaban ACTIVAS sin etiqueta: sin esto, sus leads llegaban con
  // el id crudo en CAMPAÑA.
  "52572566572594": "DT | JORNADA DENTAL | CBO 35 | DIC2026",
  // Campaña de fin de año: landing propia (/impl-antes-del-2027), 30 €/día CBO.
  "52575654927194": "DT | IMPLANTES | CBO 30 | LANDING | DIC2026",
  "52528877105394": "Visitas Perfil | Prevención e Implantes| CBO | Adv+",
  "6997522506790": "Jornada Preventiva | CP | ADV+ | ABO | 04.06",
  "120249663427880097": "24 /09/2026 - TOF - Implantes - GOI",
  "120256050708790166": "TRINIDAD | ORTODONCIA | CBO 40 | LANDING | DIC2026",
  // Alta 11/12/2026 con el plan trinidad-ortodoncia (ganchos de edad). ACTIVA.
  "120256205322280166": "TRINIDAD | ORTODONCIA V1 | CBO 40 | LANDING | DIC2026",
};

/**
 * Readable name of a campaign, or the raw id when the campaign is not known.
 *
 * The fallback is deliberately the raw id and not an empty string or a made-up
 * name: an unknown campaign must stay visible in the tab (a blank cell reads as
 * "no campaign" and a guess reads as a fact), and the raw id is the one value
 * that is always true. An empty id stays empty — there is nothing to show.
 */
export function campaignLabel(id: string | undefined | null): string {
  const raw = typeof id === "string" ? id.trim() : "";
  if (raw.length === 0) return "";
  return CAMPAIGN_LABELS[raw] ?? raw;
}
