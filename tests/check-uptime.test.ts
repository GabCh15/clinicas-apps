import { describe, expect, it } from "vitest";
import { SLOW_MS, classify } from "../scripts/check-uptime.mjs";

/**
 * Clasificación de la comprobación periódica de disponibilidad
 * (`npm run check:uptime`). Acá se fija, sin red y con datos fijos, cuándo una
 * landing cuenta como caída: si no resuelve, si no responde o si responde otro
 * estado. La latencia alta no es caída, pero queda marcada para poder mirar
 * atrás cuando alguien diga que la web no le carga.
 */

const OK = {
  ips: ["172.66.45.33", "172.66.46.223"],
  status: "200",
  latencyMs: 180,
  expect: "200",
};

describe("classify: una comprobación falla por no responder o por responder otra cosa", () => {
  it("responde el estado esperado y rápido: ok, sin detalle", () => {
    const verdict = classify(OK);
    expect(verdict.ok).toBe(true);
    expect(verdict.slow).toBe(false);
    expect(verdict.reason).toBe("");
  });

  it("compara el estado como texto aunque llegue como número", () => {
    const verdict = classify({ ...OK, status: 200 });
    expect(verdict.ok).toBe(true);
  });

  it("un estado distinto del esperado falla y nombra ambos", () => {
    const verdict = classify({ ...OK, status: "522" });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("522");
    expect(verdict.reason).toContain("200");
  });

  it("el panel espera 302: un 200 también es un fallo", () => {
    const verdict = classify({ ...OK, status: "200", expect: "302" });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("302");
  });

  it("sin respuesta (timeout, conexión rechazada) falla y conserva el motivo", () => {
    const verdict = classify({
      ...OK,
      status: null,
      latencyMs: 8000,
      error: "sin respuesta en 8000 ms",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.slow).toBe(false);
    expect(verdict.reason).toMatch(/sin respuesta/);
    expect(verdict.reason).toContain("sin respuesta en 8000 ms");
  });

  it("sin IPs resueltas falla aunque el host responda: no hay evidencia de a dónde fue", () => {
    for (const ips of [[], null]) {
      const verdict = classify({ ...OK, ips });
      expect(verdict.ok).toBe(false);
      expect(verdict.reason).toMatch(/no resuelve/);
    }
  });

  it("el error de DNS se nombra en el motivo", () => {
    const verdict = classify({ ...OK, ips: null, dnsError: "DoH HTTP 503" });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("DoH HTTP 503");
  });

  it("responde bien pero lento: sigue ok y queda marcado como lento", () => {
    const verdict = classify({ ...OK, latencyMs: SLOW_MS + 1 });
    expect(verdict.ok).toBe(true);
    expect(verdict.slow).toBe(true);
    expect(verdict.reason).toContain(String(SLOW_MS + 1));
  });

  it("justo en el umbral todavía no es lento", () => {
    const verdict = classify({ ...OK, latencyMs: SLOW_MS });
    expect(verdict.slow).toBe(false);
  });

  it("respeta un umbral explícito", () => {
    const verdict = classify({ ...OK, latencyMs: 400, slowMs: 300 });
    expect(verdict.slow).toBe(true);
    expect(verdict.ok).toBe(true);
  });

  it("no muta las IPs que recibe", () => {
    const ips = ["172.66.46.223", "172.66.45.33"];
    classify({ ...OK, ips });
    expect(ips).toEqual(["172.66.46.223", "172.66.45.33"]);
  });
});
