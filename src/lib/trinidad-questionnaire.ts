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
  { value: "torcidos", label: "Los dientes definitivos salen torcidos", image: { file: "1.png", width: 1493, height: 1054 } },
  { value: "amontonados", label: "Los dientes se amontonan", image: { file: "6.jpg", width: 1188, height: 800 } },
  { value: "mordida", label: "Los dientes no encajan al morder", image: { file: "3.png", width: 342, height: 205 } },
  { value: "respiracion", label: "Respira por la boca", image: { file: "4.png", width: 416, height: 357 } },
  { value: "espacio", label: "Parece que falta espacio para los dientes", image: { file: "5.jpg", width: 294, height: 171 } },
  { value: "sonrisa", label: "Evita sonreír o enseñar los dientes", image: { file: "2.jpg", width: 1200, height: 590 } },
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
