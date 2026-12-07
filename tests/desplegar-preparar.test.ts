/**
 * Fase 0 de `npm run desplegar` (`smoke/preparar.mjs`), sin disco ni procesos.
 *
 * Se prueban las seis ramas con dobles: las dos que ARREGLAN algo (falta
 * `node_modules` → `npm ci`, falta el hook → `npm run hooks`), las tres que
 * PARAN porque sólo las puede resolver una persona (`.env`, `GOOGLE_SA_JSON`,
 * `ego-browser`) y la de «todo en orden», que no ejecuta nada.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ETIQUETA_PREPARAR, navegadorDisponible, preparar } from "../smoke/preparar.mjs";

const RAIZ = "/repo";
const NODE_MODULES = path.join(RAIZ, "node_modules");
const GIT = path.join(RAIZ, ".git");
const HOOKS = path.join(GIT, "hooks");
const HOOK = path.join(HOOKS, "pre-push");
const RUTA_ENV = path.join(RAIZ, ".env");

const ENV_COMPLETO = 'GOOGLE_SA_JSON={"type":"service_account"}\n';

type Salida = { status: number; stdout?: string; stderr?: string };

type Opciones = {
  existen?: string[];
  env?: string;
  ejecutar?: (comando: string, argumentos: string[]) => Salida;
  navegador?: () => { disponible: boolean };
};

/** Ejecuta `preparar` con dobles y devuelve el resultado más lo observado. */
function prepararConDobles(opciones: Opciones = {}) {
  const { existen = TODO_INSTALADO, env = ENV_COMPLETO, navegador = () => ({ disponible: true }) } = opciones;
  const lineas: string[] = [];
  const llamadas: string[] = [];
  const consultasNavegador: number[] = [];

  const resultado = preparar({
    raiz: RAIZ,
    existe: (ruta: string) => existen.includes(ruta),
    leer: (ruta: string) => {
      if (ruta === RUTA_ENV) return env;
      throw new Error(`sólo se espera leer ${RUTA_ENV}, se pidió ${ruta}`);
    },
    ejecutar: (comando: string, argumentos: string[]) => {
      llamadas.push([comando, ...argumentos].join(" "));
      return (opciones.ejecutar ?? (() => ({ status: 0 })))(comando, argumentos);
    },
    navegador: () => {
      consultasNavegador.push(1);
      return navegador();
    },
    log: (linea: string) => lineas.push(linea),
  });

  return { ...resultado, lineas, llamadas, consultasNavegador };
}

const TODO_INSTALADO = [NODE_MODULES, GIT, HOOKS, HOOK, RUTA_ENV];

describe("preparar · todo en orden", () => {
  it("no ejecuta nada y deja una línea de log por comprobación", () => {
    const { ok, lineas, llamadas } = prepararConDobles({ existen: TODO_INSTALADO });

    expect(ok).toBe(true);
    expect(llamadas).toEqual([]);
    expect(lineas).toHaveLength(4);
    for (const linea of lineas) {
      expect(linea.startsWith(`${ETIQUETA_PREPARAR}: `)).toBe(true);
    }
    expect(lineas.join("\n")).not.toContain("npm ci");
    expect(lineas.join("\n")).not.toContain("npm run hooks");
  });

  it("numera la fase como 0/8, como los demás pasos", () => {
    const { lineas } = prepararConDobles({ existen: TODO_INSTALADO });
    expect(ETIQUETA_PREPARAR).toBe("desplegar · 0/8 preparar");
    for (const linea of lineas) {
      expect(linea.startsWith("desplegar · 0/8 preparar: ")).toBe(true);
    }
  });

  it("nunca escribe el contenido de la credencial", () => {
    const secreto = "SECRETO-QUE-NO-SE-LOGEA";
    const { lineas } = prepararConDobles({
      existen: TODO_INSTALADO,
      env: `GOOGLE_SA_JSON={"private_key":"${secreto}"}\n`,
    });
    const texto = lineas.join("\n");
    expect(texto).toContain("GOOGLE_SA_JSON");
    expect(texto).not.toContain(secreto);
    expect(texto).not.toContain("private_key");
  });
});

describe("preparar · falta node_modules", () => {
  it("ejecuta «npm ci» (no «npm install») y lo dice", () => {
    const { ok, lineas, llamadas } = prepararConDobles({
      existen: TODO_INSTALADO.filter((ruta) => ruta !== NODE_MODULES),
    });

    expect(ok).toBe(true);
    expect(llamadas).toEqual(["npm ci"]);
    const texto = lineas.join("\n");
    expect(texto).toContain("falta node_modules");
    expect(texto).toContain("npm ci");
    expect(texto).not.toContain("npm install");
  });

  it("si «npm ci» falla, para y nombra la salida", () => {
    const { ok, lineas } = prepararConDobles({
      existen: TODO_INSTALADO.filter((ruta) => ruta !== NODE_MODULES),
      ejecutar: () => ({ status: 1 }),
    });

    expect(ok).toBe(false);
    expect(lineas[lineas.length - 1]).toContain("ROJO");
    expect(lineas[lineas.length - 1]).toContain("npm ci");
  });
});

describe("preparar · falta el hook pre-push", () => {
  it("ejecuta «npm run hooks» y lo dice", () => {
    const { ok, lineas, llamadas } = prepararConDobles({
      existen: TODO_INSTALADO.filter((ruta) => ruta !== HOOK),
    });

    expect(ok).toBe(true);
    expect(llamadas).toEqual(["npm run hooks"]);
    const texto = lineas.join("\n");
    expect(texto).toContain("falta .git/hooks/pre-push");
    expect(texto).toContain("npm run hooks");
  });

  it("si «npm run hooks» falla, para y dice qué hook falta", () => {
    const { ok, lineas } = prepararConDobles({
      existen: TODO_INSTALADO.filter((ruta) => ruta !== HOOK),
      ejecutar: () => ({ status: 1 }),
    });

    expect(ok).toBe(false);
    const ultima = lineas[lineas.length - 1];
    expect(ultima).toContain("ROJO");
    expect(ultima).toContain("pre-push");
  });
});

describe("preparar · falta la credencial", () => {
  it("sin .env para y dice qué pedir y a quién", () => {
    const { ok, lineas, llamadas } = prepararConDobles({
      existen: TODO_INSTALADO.filter((ruta) => ruta !== RUTA_ENV),
    });

    expect(ok).toBe(false);
    expect(llamadas).toEqual([]);
    const mensaje = lineas[lineas.length - 1];
    expect(mensaje).toContain("ROJO");
    expect(mensaje).toContain(".env");
    expect(mensaje).toContain("GOOGLE_SA_JSON");
    expect(mensaje).toContain("propietario del repositorio");
    expect(mensaje).toContain("secreto");
    expect(mensaje).toContain("npm run desplegar");
  });

  it("con .env pero sin GOOGLE_SA_JSON para y dice qué pedir y a quién", () => {
    const { ok, lineas, llamadas } = prepararConDobles({ env: "SHEET_ID_GOI=1\nPIXEL_ID_GOI=2\n" });

    expect(ok).toBe(false);
    expect(llamadas).toEqual([]);
    const mensaje = lineas[lineas.length - 1];
    expect(mensaje).toContain("ROJO");
    expect(mensaje).toContain("no contiene GOOGLE_SA_JSON");
    expect(mensaje).toContain("propietario del repositorio");
    expect(mensaje).toContain("secreto");
  });

  it("una línea vacía no cuenta como credencial", () => {
    const { ok, lineas } = prepararConDobles({ env: "GOOGLE_SA_JSON=\n" });
    expect(ok).toBe(false);
    expect(lineas[lineas.length - 1]).toContain("GOOGLE_SA_JSON");
  });

  it("si la credencial falta, ni se comprueba el navegador (para en el paso 3)", () => {
    const { ok, consultasNavegador } = prepararConDobles({ env: "SHEET_ID_GOI=1\n" });
    expect(ok).toBe(false);
    expect(consultasNavegador).toEqual([]);
  });
});

describe("preparar · falta el navegador del arnés", () => {
  it("para y dice que ego-browser no es un paquete npm", () => {
    const { ok, lineas, llamadas } = prepararConDobles({ navegador: () => ({ disponible: false }) });

    expect(ok).toBe(false);
    expect(llamadas).toEqual([]);
    const mensaje = lineas[lineas.length - 1];
    expect(mensaje).toContain("ROJO");
    expect(mensaje).toContain("ego-browser");
    expect(mensaje).toContain("no es un paquete npm");
    expect(mensaje).toContain("skill ego-browser");
    expect(mensaje).toContain("npm run desplegar");
  });
});

describe("navegadorDisponible · la señal de siempre (ENOENT al lanzarlo)", () => {
  it("el binario que arranca está disponible", () => {
    const consultas: string[] = [];
    const { disponible } = navegadorDisponible({
      ejecutar: (comando: string, argumentos: string[]) => {
        consultas.push([comando, ...argumentos].join(" "));
        return { status: 0, stdout: "ego-browser 0.6.4.31\n" };
      },
    });
    expect(disponible).toBe(true);
    expect(consultas).toEqual(["ego-browser --version"]);
  });

  it("sin el binario en el PATH no está disponible", () => {
    const { disponible } = navegadorDisponible({
      ejecutar: () => ({ status: null, error: { code: "ENOENT", message: "spawnSync ego-browser ENOENT" } }) as never,
    });
    expect(disponible).toBe(false);
  });

  it("un navegador que arranca y falla tampoco vale", () => {
    const { disponible } = navegadorDisponible({ ejecutar: () => ({ status: 1 }) });
    expect(disponible).toBe(false);
  });
});
