/**
 * Extrae la primera edad infantil inequívoca de un texto como
 * "Leo, 7 años". Se limita a 1..17 para no confundir teléfonos, años o
 * cualquier otro número ajeno a una edad pediátrica.
 */
export function extractPequesAge(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const matches = value.match(/\d{1,2}/g) ?? [];
  for (const match of matches) {
    const age = Number(match);
    if (Number.isInteger(age) && age >= 1 && age <= 17) return age;
  }
  return undefined;
}
