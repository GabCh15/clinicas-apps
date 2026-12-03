export const TRINIDAD_QUESTIONS_PATH = "/preguntas/";
export const TRINIDAD_QUESTIONS_COOKIE = "tf_questionnaire_pending";
export const TRINIDAD_QUESTIONS_COOKIE_PATH = "/preguntas";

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
  { value: "amontonados", label: "Colmillos montados", image: { file: "dientes-amontonados.png", width: 380, height: 218 } },
  { value: "mordida", label: "Dientes hundidos", image: { file: "bordes-de-los-dientes.png", width: 340, height: 222 } },
  { value: "torcidos", label: "Dientes amontonados", image: { file: "dientes-inferiores-torcidos.png", width: 330, height: 190 } },
  { value: "adelantados", label: "Dientes de arriba sobresalen", image: { file: "dientes-superiores-adelantados.png", width: 210, height: 221 } },
  { value: "separacion-frontal", label: "Los dientes parecen estar en diagonal", image: { file: "separacion-frontal.png", width: 266, height: 174 } },
  { value: "hueco-lateral", label: "Huecos entre los dientes de arriba y abajo", image: { file: "hueco-lateral.png", width: 800, height: 480 } },
  { value: "otra", label: "He notado otra cosa", image: null },
  { value: "nada", label: "No he notado nada", image: null },
] as const;

function validSelection(values: FormDataEntryValue[], options: readonly { value: string }[]): boolean {
  return values.every((value) => options.some((option) => option.value === value));
}

export function trinidadQuestionnaireOutcome(data: FormData): "principal" | "alternativa" | "omitido" | "invalido" {
  const teeth = data.getAll("dientes");
  const breathing = data.getAll("respiracion");
  const habits = data.getAll("habitos");
  const signals = data.getAll("senales");

  if (
    teeth.length > 1 || !validSelection(teeth, teethOptions) ||
    breathing.length > 1 || !validSelection(breathing, breathingOptions) ||
    !validSelection(habits, habitOptions) || !validSelection(signals, signalOptions)
  ) {
    return "invalido";
  }

  if (!teeth.length && !breathing.length && !habits.length && !signals.length) return "omitido";

  const hasHabit = habits.length > 0 && !habits.includes("ninguno");
  const hasSignal = signals.length > 0 && !signals.includes("nada");
  return teeth[0] === "si" && hasHabit && hasSignal
    ? "principal"
    : "alternativa";
}
