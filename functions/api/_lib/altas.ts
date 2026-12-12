/**
 * Copia de respaldo de cada alta guardada, para poder reconstruir un lead si la
 * fila de la hoja desaparece (pisada por otra alta, borrada a mano, etc.).
 *
 * Decisión del dueño (12/12/2026): nombre y móvil **sí**, motivo de consulta
 * **no**. El motivo es dato de salud (categoría especial del RGPD) y no se
 * guarda «por si acaso» en texto plano; con el nombre y el móvil se localiza al
 * paciente y la hoja tiene el resto.
 *
 * Reglas del fichero:
 * - Uno por día (`altas-AAAA-MM-DD.jsonl`), línea a línea, para que crezca sin
 *   reescribir y para poder borrar por fecha.
 * - Sólo escribe este proceso: permisos 0600 y directorio 0700.
 * - Caducidad de 30 días, purgada al escribir (como mucho una vez por hora).
 * - **Nunca lanza y nunca cambia la respuesta**: si el disco falla, el alta ya
 *   está guardada en la hoja; el aviso sale sin datos del paciente.
 */
import { appendFile, mkdir, readdir, unlink, chmod } from "node:fs/promises";
import { join } from "node:path";

/** Días que se conserva una copia. */
export const DIAS_DE_CONSERVA = 30;

export interface AltaAnotada {
  clinic: string;
  id: string;
  nombre: string;
  telefono: string;
  slug?: string;
  /** Sólo para distinguir pruebas; no es dato del paciente. */
  test?: boolean;
}

/** Lo que se escribe en disco: sólo lo que sirve para reconstruir el alta. */
export function lineaDeAlta(alta: AltaAnotada, ahora: Date): string {
  const dia = ahora.toISOString().slice(0, 10);
  const registro = {
    fecha: ahora.toISOString(),
    clinic: alta.clinic,
    id: alta.id,
    nombre: alta.nombre,
    telefono: alta.telefono,
    ...(alta.slug ? { slug: alta.slug } : {}),
    ...(alta.test ? { test: true } : {}),
  };
  // El nombre del fichero y la marca de tiempo comparten el día UTC: buscar un
  // alta en `altas-<día>.jsonl` siempre encuentra la línea, sin mirar dos.
  void dia;
  return JSON.stringify(registro);
}

/** `altas-2026-12-12.jsonl` → día. Devuelve null si no es un fichero nuestro. */
export function diaDeFichero(nombre: string): string | null {
  const m = /^altas-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(nombre);
  return m ? m[1] : null;
}

/** Días entre dos fechas `AAAA-MM-DD`, en UTC. */
export function diasEntre(desde: string, hasta: string): number {
  const a = Date.parse(`${desde}T00:00:00Z`);
  const b = Date.parse(`${hasta}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export interface AnotarAltaArgs {
  /** Directorio donde viven las copias. Sin él no se escribe nada. */
  dir?: string;
  alta: AltaAnotada;
  /** Inyectable para las pruebas. */
  ahora?: Date;
  /** Inyectable: se llama cuando se purga (para no repetirlo cada alta). */
  ultimaPurga?: Date;
}

export interface AnotarAltaResultado {
  escrito: boolean;
  fichero?: string;
  purgados?: number;
  /** Momento de la purga, para no repetirla en cada alta. */
  purgadoEn?: Date;
}

/**
 * Apunta un alta. Devuelve lo que hizo para que quien llama pueda decidir; nunca
 * lanza: un fallo del disco no puede tumbar una alta que ya está guardada.
 */
export async function anotarAlta(args: AnotarAltaArgs): Promise<AnotarAltaResultado> {
  const { dir, alta } = args;
  if (!dir) return { escrito: false };
  if (!alta.id || !alta.nombre.trim() || !alta.telefono.trim()) return { escrito: false };
  const ahora = args.ahora ?? new Date();
  const fichero = join(dir, `altas-${ahora.toISOString().slice(0, 10)}.jsonl`);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await appendFile(fichero, lineaDeAlta(alta, ahora) + "\n", { mode: 0o600 });
    await chmod(fichero, 0o600).catch(() => undefined);
  } catch {
    // El disco no puede tumbar el alta. Se avisa sin datos del paciente.
    console.warn(`altas_sin_copia:${alta.clinic}`);
    return { escrito: false };
  }
  const purgado = await purgar(args.dir, ahora, args.ultimaPurga);
  return { escrito: true, fichero, ...purgado };
}

/**
 * Borra las copias de más de `DIAS_DE_CONSERVA`. Como mucho una vez por hora:
 * el alta no puede pagar un `readdir` en cada petición.
 */
export async function purgar(
  dir: string | undefined,
  ahora: Date,
  ultimaPurga?: Date,
): Promise<{ purgados: number; purgadoEn?: Date }> {
  if (!dir) return { purgados: 0 };
  if (ultimaPurga && ahora.getTime() - ultimaPurga.getTime() < 3_600_000) return { purgados: 0 };
  const hoy = ahora.toISOString().slice(0, 10);
  let purgados = 0;
  try {
    for (const nombre of await readdir(dir)) {
      const dia = diaDeFichero(nombre);
      if (!dia) continue;
      if (diasEntre(dia, hoy) > DIAS_DE_CONSERVA) {
        await unlink(join(dir, nombre)).catch(() => undefined);
        purgados += 1;
      }
    }
  } catch {
    return { purgados: 0 };
  }
  return { purgados, purgadoEn: ahora };
}
