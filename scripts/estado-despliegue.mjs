#!/usr/bin/env node
/**
 * Estado del último despliegue, en JSON, para una tabla en vivo de Gentle Shell.
 *
 *   node scripts/estado-despliegue.mjs
 *
 * Imprime { run, url, estado, conclusion, jobs: [{ id, nombre, estado, duracion }] }.
 * Pensado para `live: { command: { cmd: "node scripts/estado-despliegue.mjs" } }`.
 */
import { execFileSync } from "node:child_process";

const gh = (args) => JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));

try {
  const [run] = gh(["run", "list", "--workflow=deploy-vps.yml", "--limit", "1", "--json", "databaseId,status,conclusion,displayTitle,createdAt"]);
  if (!run) { console.log(JSON.stringify({ error: "sin corridas de deploy-vps" })); process.exit(0); }
  const detalle = gh(["run", "view", String(run.databaseId), "--json", "jobs,status,conclusion,url"]);
  const jobs = (detalle.jobs ?? []).map((j) => {
    // GitHub devuelve 0001-01-01 para un job que aún no ha terminado.
    const terminado = j.completedAt && !String(j.completedAt).startsWith("0001");
    const segundos = terminado && j.startedAt
      ? Math.round((new Date(j.completedAt) - new Date(j.startedAt)) / 1000)
      : null;
    const estado = j.conclusion ?? (j.status === "in_progress" ? "en curso" : j.status);
    return {
      id: j.name,
      nombre: j.name,
      estado,
      duracion: segundos === null ? "—" : `${Math.floor(segundos / 60)}m${String(segundos % 60).padStart(2, "0")}s`,
    };
  });
  console.log(JSON.stringify({
    run: run.databaseId,
    url: detalle.url,
    estado: detalle.status,
    conclusion: detalle.conclusion,
    cuando: run.createdAt,
    jobs,
  }));
} catch (error) {
  console.log(JSON.stringify({ error: String(error?.message ?? error).slice(0, 160) }));
}
