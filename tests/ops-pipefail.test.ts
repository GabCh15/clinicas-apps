import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Los scripts de `scripts/ops/` corren bajo `set -o pipefail`, y ahí `algo | head`
 * es una trampa: cuando `head` ya tiene lo que pidió cierra la tubería, el que
 * escribe recibe SIGPIPE y el script termina con **141** en el peor momento
 * posible. Pasó dos veces con `tar tzf | head -8`: el respaldo se escribía bien y
 * el script moría antes de borrar, dejando el trabajo a medias.
 *
 * `sed -n '1,8p'` consume todo el stream y no tiene el problema.
 */
const DIR = path.join(process.cwd(), "scripts", "ops");

describe("scripts de ops bajo pipefail", () => {
  const archivos = fs.readdirSync(DIR).filter((f) => f.endsWith(".sh"));

  it("hay scripts que revisar", () => {
    expect(archivos.length).toBeGreaterThan(5);
  });

  it("ninguno corta una tubería con head", () => {
    const culpables: string[] = [];
    for (const archivo of archivos) {
      const lineas = fs.readFileSync(path.join(DIR, archivo), "utf8").split("\n");
      lineas.forEach((linea, i) => {
        const codigo = linea.replace(/#.*$/, "");
        if (/\|\s*head\b/.test(codigo)) {
          culpables.push(`${archivo}:${i + 1}: ${linea.trim()}`);
        }
      });
    }
    expect(culpables, `usá «sed -n '1,Np'» en lugar de head:\n${culpables.join("\n")}`).toEqual([]);
  });
});
