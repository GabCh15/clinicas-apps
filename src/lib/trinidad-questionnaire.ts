/**
 * Trinidad Fonollá · vuelta al cole questionnaire (step 2).
 *
 * The landing asks closed questions only: radios and checkboxes, never free
 * text about health (Meta health-data rule). That catalog lives here so the
 * page, the server and the tests validate the SAME closed set.
 *
 * The answers travel to `/api/lead` as one compact string in `situacion` (the
 * `LeadRow` field the repo already uses for step-2 answers): the page encodes
 * with `encodeTrinidadAnswers`, the server decodes with `decodeTrinidadAnswers`
 * and only then formats `DETALLE` with `trinidadAnswersDetalle`. An unknown
 * code is rejected, so the sheet can never receive free text through this path.
 */

/** Route of the questionnaire (step 2). */
export const TRINIDAD_QUESTIONS_PATH = "/preguntas/";
/**
 * Query param that carries the step-1 row id into the questionnaire.
 *
 * The step-1 response puts it in the redirect, so the questionnaire USES THE
 * ID, never a cookie: an expired cookie can no longer drop the answers in
 * silence, and a missing id is reported on screen.
 */
export const TRINIDAD_QUESTIONS_LEAD_ID_PARAM = "lead_id";

export const teethOptions = [
  { value: "si", label: "Sí" },
  { value: "no", label: "No" },
  { value: "duda", label: "No estoy segura" },
] as const;

export const breathingOptions = [
  { value: "si", label: "Sí" },
  { value: "no", label: "No" },
  { value: "duda", label: "No me he fijado" },
] as const;

export const habitOptions = [
  { value: "unas", label: "Se muerde las uñas" },
  { value: "bolis", label: "Muerde los bolis" },
  { value: "dedo", label: "Se chupa el dedo" },
  { value: "lengua", label: "Mantiene su lengua fuera de la boca" },
  { value: "ninguno", label: "Ninguna de las anteriores" },
] as const;

export const signalOptions = [
  { value: "perfil", label: "Mandíbula adelantada", image: { file: "perfil.png", width: 356, height: 219 } },
  { value: "colmillos-montados", label: "Colmillos montados", image: { file: "dientes-amontonados.png", width: 380, height: 218 } },
  { value: "dientes-hundidos", label: "Dientes hundidos", image: { file: "bordes-de-los-dientes.png", width: 340, height: 222 } },
  { value: "dientes-amontonados", label: "Dientes amontonados", image: { file: "dientes-inferiores-torcidos.png", width: 330, height: 190 } },
  { value: "adelantados", label: "Dientes de arriba sobresalen", image: { file: "dientes-superiores-adelantados.png", width: 210, height: 221 } },
  { value: "separacion-frontal", label: "Los dientes parecen estar en diagonal", image: { file: "separacion-frontal.png", width: 266, height: 174 } },
  { value: "hueco-lateral", label: "Huecos entre los dientes de arriba y abajo", image: { file: "hueco-lateral.png", width: 800, height: 480 } },
  { value: "otra", label: "He notado otra cosa", image: null },
  { value: "nada", label: "No he notado nada", image: null },
] as const;

// Acepta las opciones de la versión anterior si alguien dejó el formulario abierto.
const acceptedSignalOptions = [
  ...signalOptions,
  { value: "torcidos", label: "Los dientes definitivos salen torcidos" },
  { value: "amontonados", label: "Los dientes se amontonan" },
  { value: "mordida", label: "Los dientes no encajan al morder" },
  { value: "respiracion", label: "Respira por la boca" },
  { value: "espacio", label: "Parece que falta espacio para los dientes" },
  { value: "sonrisa", label: "Evita sonreír o enseñar los dientes" },
] as const;

/** Closed answers of the questionnaire. Empty means "not answered". */
export interface TrinidadAnswers {
  /** `dientes`: the teen's teeth have moved. */
  teeth: string;
  /** `respiracion`: the kid breathes through the mouth. */
  breathing: string;
  /** `habitos`: habits, multi-select. */
  habits: string[];
  /** `senales`: what the family noticed, multi-select. */
  signals: string[];
}

/** Outcome of the questionnaire: which thank-you page the lead deserves. */
export type TrinidadOutcome = "principal" | "alternativa" | "omitido";

/** Wire keys of the encoded answers. They match the form input names. */
const ENCODED_KEYS = {
  teeth: "dientes",
  breathing: "respiracion",
  habits: "habitos",
  signals: "senales",
} as const;

function valueOf(values: string[], options: readonly { value: string }[]): string | undefined {
  if (!values.length) return "";
  if (values.length > 1) return undefined;
  return options.some((option) => option.value === values[0]) ? values[0] : undefined;
}

/** Multi-select values: every code must be in the catalog, duplicates collapse. */
function valuesOf(values: string[], options: readonly { value: string }[]): string[] | undefined {
  const out: string[] = [];
  for (const value of values) {
    if (!options.some((option) => option.value === value)) return undefined;
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

/**
 * One line, closed codes only: `dientes=si; habitos=unas,dedo`.
 *
 * Empty answers are omitted, so an untouched questionnaire encodes to "" (the
 * server reads that as "omitted", never as an error).
 */
export function encodeTrinidadAnswers(answers: TrinidadAnswers): string {
  const parts: string[] = [];
  if (answers.teeth) parts.push(`${ENCODED_KEYS.teeth}=${answers.teeth}`);
  if (answers.breathing) parts.push(`${ENCODED_KEYS.breathing}=${answers.breathing}`);
  if (answers.habits.length) parts.push(`${ENCODED_KEYS.habits}=${answers.habits.join(",")}`);
  if (answers.signals.length) parts.push(`${ENCODED_KEYS.signals}=${answers.signals.join(",")}`);
  return parts.join("; ");
}

/**
 * Inverse of `encodeTrinidadAnswers`. Returns `undefined` when the string is
 * not the closed encoding: an unknown key, an unknown code or a repeated
 * single-choice answer. Never guesses a value.
 */
export function decodeTrinidadAnswers(raw: string | undefined): TrinidadAnswers | undefined {
  const answers: TrinidadAnswers = { teeth: "", breathing: "", habits: [], signals: [] };
  const text = (raw ?? "").trim();
  if (!text) return answers;
  for (const part of text.split(";")) {
    const chunk = part.trim();
    if (!chunk) continue;
    const separator = chunk.indexOf("=");
    if (separator < 0) return undefined;
    const key = chunk.slice(0, separator).trim();
    const values = chunk
      .slice(separator + 1)
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    if (key === ENCODED_KEYS.teeth || key === ENCODED_KEYS.breathing) {
      const single = valueOf(values, key === ENCODED_KEYS.teeth ? teethOptions : breathingOptions);
      if (single === undefined) return undefined;
      if (key === ENCODED_KEYS.teeth) answers.teeth = single;
      else answers.breathing = single;
      continue;
    }
    if (key === ENCODED_KEYS.habits || key === ENCODED_KEYS.signals) {
      const many = valuesOf(values, key === ENCODED_KEYS.habits ? habitOptions : acceptedSignalOptions);
      if (many === undefined) return undefined;
      if (key === ENCODED_KEYS.habits) answers.habits = many;
      else answers.signals = many;
      continue;
    }
    return undefined;
  }
  return answers;
}

/**
 * The outcome of an answered questionnaire. Kept identical to the rule the
 * page used to compute on the client: teeth moved + a habit + a signal is the
 * route that converts; anything else is the alternative route; nothing
 * answered is "omitted".
 */
export function trinidadAnswersOutcome(answers: TrinidadAnswers): TrinidadOutcome {
  const answered =
    Boolean(answers.teeth) ||
    Boolean(answers.breathing) ||
    answers.habits.length > 0 ||
    answers.signals.length > 0;
  if (!answered) return "omitido";
  const hasHabit = answers.habits.length > 0 && !answers.habits.includes("ninguno");
  const hasSignal = answers.signals.length > 0 && !answers.signals.includes("nada");
  return answers.teeth === "si" && hasHabit && hasSignal ? "principal" : "alternativa";
}

function labelFor(options: readonly { value: string; label: string }[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/**
 * `DETALLE` lines of the questionnaire: one line per answer, `label: value`,
 * never a generic prefix and never a duplicated line. Spanish because the
 * clinic reads this cell.
 */
export function trinidadAnswersDetalle(answers: TrinidadAnswers): string[] {
  const lines: string[] = [];
  if (answers.teeth) lines.push(`Dientes movidos: ${labelFor(teethOptions, answers.teeth)}`);
  if (answers.breathing) lines.push(`Respiración: ${labelFor(breathingOptions, answers.breathing)}`);
  if (answers.habits.length) {
    lines.push(`Hábitos: ${answers.habits.map((value) => labelFor(habitOptions, value)).join(", ")}`);
  }
  if (answers.signals.length) {
    lines.push(`Señales: ${answers.signals.map((value) => labelFor(acceptedSignalOptions, value)).join(", ")}`);
  }
  return lines;
}

/** Step-1 redirect: the questionnaire link already carries the row id. */
export function trinidadQuestionsRedirect(leadId: string): string {
  return `${TRINIDAD_QUESTIONS_PATH}?${TRINIDAD_QUESTIONS_LEAD_ID_PARAM}=${encodeURIComponent(leadId)}`;
}
