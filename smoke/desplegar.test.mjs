import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LIMITE_MARCA_MS,
  escribirMarca,
  leerMarca,
  revisarMarca,
  rutaMarca,
} from "../scripts/lib/marca-smoke.mjs";
import { INSTRUCCION, evaluarPush, parsearRefs } from "../scripts/git-hooks/pre-push.mjs";
import { comprobarRama, filasLimpiadas } from "./desplegar.mjs";

const COMMIT = "46371b2a1b2c3d4e5f60718293a4b5c6d7e8f901";
const ARBOL = "abcdef0123456789abcdef0123456789abcdef01";
const AHORA = 1_700_000_000_000;

/** Marca mínima en verde para el commit y árbol de referencia. */
function marcaVerde(extra = {}) {
  return {
    commit: COMMIT,
    tree: ARBOL,
    verde: true,
    hora: AHORA - 60_000,
    origen: "npm run desplegar",
    ...extra,
  };
}

function refsDeMain(sha = COMMIT) {
  return parsearRefs(`refs/heads/main ${sha} refs/heads/main 0000000000000000000000000000000000000000\n`);
}

const temporales = [];

function directorioTemporal() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-marca-"));
  temporales.push(dir);
  return dir;
}

afterEach(() => {
  while (temporales.length > 0) {
    fs.rmSync(temporales.pop(), { recursive: true, force: true });
  }
});

describe("la marca del smoke (.git/smoke-ok)", () => {
  it("vive en .git/smoke-ok", () => {
    expect(rutaMarca(path.join("repo", ".git"))).toBe(path.join("repo", ".git", "smoke-ok"));
  });

  it("se escribe con commit, árbol, verde, hora y origen, y se puede volver a leer", () => {
    const dir = directorioTemporal();
    const ruta = rutaMarca(dir);
    escribirMarca(ruta, { commit: COMMIT, tree: ARBOL, ahora: AHORA, origen: "npm run desplegar" });

    expect(leerMarca(ruta)).toEqual({
      commit: COMMIT,
      tree: ARBOL,
      verde: true,
      hora: AHORA,
      origen: "npm run desplegar",
    });
  });

  it("sin fichero, la revisión falla y lo dice", () => {
    const dir = directorioTemporal();
    expect(leerMarca(rutaMarca(dir))).toBeNull();

    const revision = revisarMarca({ marca: null, commit: COMMIT, tree: ARBOL, ahora: AHORA });
    expect(revision.valida).toBe(false);
    expect(revision.motivo).toContain("smoke-ok");
    expect(revision.motivo).toContain("smoke");
  });

  it("una marca del mismo commit y árbol, recién escrita, es válida", () => {
    const revision = revisarMarca({ marca: marcaVerde(), commit: COMMIT, tree: ARBOL, ahora: AHORA });
    expect(revision).toEqual({ valida: true, motivo: "" });
  });

  it("exige verde === true, no un valor que lo parezca", () => {
    for (const verde of [false, "true", 1, null, undefined]) {
      const revision = revisarMarca({
        marca: marcaVerde({ verde }),
        commit: COMMIT,
        tree: ARBOL,
        ahora: AHORA,
      });
      expect(revision.valida, JSON.stringify(verde)).toBe(false);
      expect(revision.motivo, JSON.stringify(verde)).toContain("verde");
    }
  });

  it("rechaza la marca de otro commit y nombra el commit probado", () => {
    const revision = revisarMarca({
      marca: marcaVerde({ commit: "1111111111111111111111111111111111111111" }),
      commit: COMMIT,
      tree: ARBOL,
      ahora: AHORA,
    });
    expect(revision.valida).toBe(false);
    expect(revision.motivo).toContain("1111111");
    expect(revision.motivo).toContain("commit");
  });

  it("rechaza la marca de otro árbol aunque el commit coincida", () => {
    const revision = revisarMarca({
      marca: marcaVerde({ tree: "2222222222222222222222222222222222222222" }),
      commit: COMMIT,
      tree: ARBOL,
      ahora: AHORA,
    });
    expect(revision.valida).toBe(false);
    expect(revision.motivo).toContain("árbol");
    expect(revision.motivo).toContain("2222222");
  });

  it("caduca a los 30 minutos, no antes", () => {
    const alLimite = revisarMarca({
      marca: marcaVerde({ hora: AHORA - LIMITE_MARCA_MS }),
      commit: COMMIT,
      tree: ARBOL,
      ahora: AHORA,
    });
    expect(alLimite.valida).toBe(true);

    const pasada = revisarMarca({
      marca: marcaVerde({ hora: AHORA - LIMITE_MARCA_MS - 1 }),
      commit: COMMIT,
      tree: ARBOL,
      ahora: AHORA,
    });
    expect(pasada.valida).toBe(false);
    expect(pasada.motivo).toContain("30 minutos");
  });

  it("una marca sin hora válida no vale", () => {
    for (const hora of [undefined, null, "1700000000000", Number.NaN]) {
      const revision = revisarMarca({
        marca: marcaVerde({ hora }),
        commit: COMMIT,
        tree: ARBOL,
        ahora: AHORA,
      });
      expect(revision.valida, JSON.stringify(hora)).toBe(false);
      expect(revision.motivo, JSON.stringify(hora)).toContain("hora");
    }
  });

  it("un fichero ilegible o con JSON roto cuenta como no tener marca", () => {
    const dir = directorioTemporal();
    const ruta = rutaMarca(dir);
    fs.writeFileSync(ruta, "{ esto no es json");
    expect(leerMarca(ruta)).toBeNull();
    fs.writeFileSync(ruta, "null");
    expect(leerMarca(ruta)).toBeNull();
  });
});

describe("hook pre-push", () => {
  it("lee las líneas que git pasa por stdin", () => {
    const texto = [
      `refs/heads/main ${COMMIT} refs/heads/main 0000000000000000000000000000000000000000`,
      "refs/heads/feature/x abc refs/heads/feature/x def",
      "",
      "  ",
    ].join("\n");
    expect(parsearRefs(texto)).toEqual([
      { local: "refs/heads/main", localSha: COMMIT, remoto: "refs/heads/main", remotoSha: "0000000000000000000000000000000000000000" },
      { local: "refs/heads/feature/x", localSha: "abc", remoto: "refs/heads/feature/x", remotoSha: "def" },
    ]);
  });

  it("deja pasar cualquier rama que no sea main, sin mirar la marca", () => {
    const decision = evaluarPush({
      refs: parsearRefs("refs/heads/feature/x abc refs/heads/feature/x def\n"),
      commit: COMMIT,
      tree: ARBOL,
      marca: null,
      ahora: AHORA,
    });
    expect(decision).toEqual({ permitir: true, motivo: "", mensaje: "" });
  });

  it("bloquea main sin marca y da una sola instrucción accionable en español de España", () => {
    const decision = evaluarPush({ refs: refsDeMain(), commit: COMMIT, tree: ARBOL, marca: null, ahora: AHORA });
    expect(decision.permitir).toBe(false);
    expect(decision.mensaje).toContain(INSTRUCCION);
    expect(decision.mensaje.startsWith("pre-push: ")).toBe(true);
    expect(decision.mensaje.split("\n")).toHaveLength(1);
    for (const voseo of ["corré", "ejecutá", "fijate", "tenés", "probá"]) {
      expect(decision.mensaje.toLowerCase()).not.toContain(voseo);
    }
  });

  it("deja pasar main con la marca en verde de ese commit y árbol", () => {
    const decision = evaluarPush({
      refs: refsDeMain(),
      commit: COMMIT,
      tree: ARBOL,
      marca: marcaVerde(),
      ahora: AHORA,
    });
    expect(decision).toEqual({ permitir: true, motivo: "", mensaje: "" });
  });

  it("bloquea main con marca caducada, de otro commit, de otro árbol o no verde", () => {
    const casos = [
      ["caducada", marcaVerde({ hora: AHORA - LIMITE_MARCA_MS - 1 }), "30 minutos"],
      ["otro commit", marcaVerde({ commit: "3333333" }), "commit"],
      ["otro árbol", marcaVerde({ tree: "4444444" }), "árbol"],
      ["no verde", marcaVerde({ verde: false }), "verde"],
    ];
    for (const [etiqueta, marca, esperado] of casos) {
      const decision = evaluarPush({ refs: refsDeMain(), commit: COMMIT, tree: ARBOL, marca, ahora: AHORA });
      expect(decision.permitir, etiqueta).toBe(false);
      expect(decision.motivo, etiqueta).toContain(esperado);
      expect(decision.mensaje, etiqueta).toContain(INSTRUCCION);
    }
  });

  it("si el push mezcla una rama con main, manda main", () => {
    const texto = [
      "refs/heads/feature/x abc refs/heads/feature/x def",
      `refs/heads/main ${COMMIT} refs/heads/main 0000000000000000000000000000000000000000`,
    ].join("\n");
    const decision = evaluarPush({
      refs: parsearRefs(texto),
      commit: COMMIT,
      tree: ARBOL,
      marca: null,
      ahora: AHORA,
    });
    expect(decision.permitir).toBe(false);
  });

  it("reconoce main también en un remoto con nombre propio", () => {
    const refs = parsearRefs(`refs/heads/main ${COMMIT} refs/heads/main 0000000000000000000000000000000000000000\n`);
    const decision = evaluarPush({
      refs,
      commit: COMMIT,
      tree: ARBOL,
      marca: marcaVerde(),
      ahora: AHORA,
    });
    expect(decision.permitir).toBe(true);
  });
});

describe("npm run desplegar", () => {
  it("sólo sube desde main y, desde otra rama, dice qué hacer y para", () => {
    expect(comprobarRama("main").ok).toBe(true);

    const otra = comprobarRama("feature/x");
    expect(otra.ok).toBe(false);
    expect(otra.mensaje).toContain("feature/x");
    expect(otra.mensaje).toContain("main");

    const suelta = comprobarRama("HEAD");
    expect(suelta.ok).toBe(false);
    expect(suelta.mensaje).toContain("main");
  });

  it("lee cuántas filas de prueba borró la limpieza", () => {
    const salida = [
      "smoke:limpiar · «LEADS» (goi): borradas 2 fila(s) de prueba",
      "",
      "smoke:limpiar · 2 fila(s) de prueba borradas en 1 hoja(s)",
    ].join("\n");
    expect(filasLimpiadas(salida)).toBe(2);
  });

  it("sin línea de resumen no inventa un número", () => {
    expect(filasLimpiadas("smoke:limpiar · no hay credenciales")).toBeNull();
    expect(filasLimpiadas("")).toBeNull();
  });
});
