import { describe, expect, it } from "vitest";
import { SLOW_MS, TCP_TIMEOUT_MS, buildAllTargets, buildEdgeTargets, buildReport, classify, classifyEdge, renderMarkdown } from "../scripts/check-uptime.mjs";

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

/**
 * Alcance de cada rango de borde. Cloudflare sirve las landings desde dos
 * rangos según el resolutor del visitante: uno europeo (`188.114.96.0/22`) y
 * otro que resuelven fuera de Europa (`172.66.x`). El runner de GitHub está
 * fuera de Europa, así que las comprobaciones por nombre solo ven el segundo:
 * por eso se toca el 443 de una IP fija de cada rango, y un fallo de TCP es
 * incidencia aunque el sitio responda por el otro rango.
 */

const EDGE_OK = { connected: true, latencyMs: 24 };

describe("classifyEdge: cada rango de borde tiene que abrir el 443", () => {
  it("conecta y rápido: ok, sin detalle", () => {
    const verdict = classifyEdge(EDGE_OK);
    expect(verdict.ok).toBe(true);
    expect(verdict.slow).toBe(false);
    expect(verdict.reason).toBe("");
  });

  it("un timeout de TCP falla y nombra el 443 y el motivo", () => {
    const verdict = classifyEdge({
      connected: false,
      latencyMs: TCP_TIMEOUT_MS,
      error: `sin conexión en ${TCP_TIMEOUT_MS} ms (timeout)`,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.slow).toBe(false);
    expect(verdict.reason).toContain("443");
    expect(verdict.reason).toContain("timeout");
    expect(verdict.reason).toContain(String(TCP_TIMEOUT_MS));
  });

  it("una conexión rechazada también falla y conserva el error", () => {
    const verdict = classifyEdge({
      connected: false,
      latencyMs: 12,
      error: "ECONNREFUSED: connect ECONNREFUSED 188.114.96.5:443",
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("ECONNREFUSED");
  });

  it("sin resultado de conexión falla: no hay evidencia de alcance", () => {
    for (const connected of [undefined, null, false]) {
      const verdict = classifyEdge({ ...EDGE_OK, connected });
      expect(verdict.ok).toBe(false);
      expect(verdict.reason).toMatch(/sin conexión TCP al 443/);
    }
  });

  it("conecta pero lento: sigue ok y queda marcado", () => {
    const verdict = classifyEdge({ ...EDGE_OK, latencyMs: SLOW_MS + 1 });
    expect(verdict.ok).toBe(true);
    expect(verdict.slow).toBe(true);
    expect(verdict.reason).toContain(String(SLOW_MS + 1));
  });

  it("justo en el umbral todavía no es lento", () => {
    expect(classifyEdge({ ...EDGE_OK, latencyMs: SLOW_MS }).slow).toBe(false);
  });
});

describe("los dos rangos de borde se comprueban con IPs fijas, no por nombre", () => {
  it("son exactamente el borde europeo y el otro rango que sirve KP", () => {
    const edges = buildEdgeTargets();
    expect(edges.map((t: { ip: string }) => t.ip)).toEqual(["188.114.96.5", "172.66.45.33"]);
    expect(edges.every((t: { kind: string }) => t.kind === "edge")).toBe(true);
    expect(edges.every((t: { port: number }) => t.port === 443)).toBe(true);
    expect(edges.map((t: { label: string }) => t.label)).toEqual([
      "188.114.96.5:443",
      "172.66.45.33:443",
    ]);
  });

  it("cada rango se nombra distinto y el europeo se reconoce como tal", () => {
    const [european, other] = buildEdgeTargets();
    expect(european.range).toContain("europeo");
    expect(other.range).not.toBe(european.range);
    expect(european.block).toBe("188.114.96.0/22");
    expect(other.block).toBe("172.66.x");
  });

  it("la comprobación completa los incluye junto a las de por nombre", () => {
    const targets = buildAllTargets();
    const edges = targets.filter((t: { kind: string }) => t.kind === "edge");
    const named = targets.filter((t: { kind: string }) => t.kind !== "edge");
    expect(edges.length).toBe(2);
    expect(targets.length).toBe(named.length + edges.length);
    expect(named.some((t: { kind: string }) => t.kind === "host")).toBe(true);
    expect(named.some((t: { kind: string }) => t.kind === "pages")).toBe(true);
  });
});

const LANDING_OK = {
  kind: "host",
  label: "goi.publiparadentistas.com",
  url: "https://goi.publiparadentistas.com/",
  expect: "200",
  ips: ["172.66.45.33"],
  status: "200",
  latencyMs: 180,
  ok: true,
  slow: false,
  detail: "",
};

const PAGES_OK = {
  ...LANDING_OK,
  kind: "pages",
  label: "clinica-goi.pages.dev",
  ips: ["172.66.46.223"],
};

function edgeResult(index: number, overrides: Record<string, unknown> = {}) {
  return {
    ...buildEdgeTargets()[index],
    status: null,
    connected: true,
    latencyMs: 24,
    ok: true,
    slow: false,
    detail: "",
    ...overrides,
  };
}

const EDGE_FAIL = {
  connected: false,
  latencyMs: TCP_TIMEOUT_MS,
  ok: false,
  slow: false,
  detail: `sin conexión TCP al 443: sin conexión en ${TCP_TIMEOUT_MS} ms (timeout)`,
};

describe("un fallo de TCP en un rango es incidencia y nombra el rango afectado", () => {
  it("cuenta en el total de fallos que abre la issue única", () => {
    const report = buildReport(
      [LANDING_OK, PAGES_OK, edgeResult(0), edgeResult(1, EDGE_FAIL)],
      "2026-11-08T09:00:00.000Z",
    );
    expect(report.total).toBe(4);
    expect(report.failed).toBe(1);
    expect(report.edgeFailures).toEqual([
      {
        ip: "172.66.45.33",
        range: "borde fuera de Europa",
        block: "172.66.x",
        reason: EDGE_FAIL.detail,
      },
    ]);
  });

  it("sin fallos de rango la lista de rangos afectados queda vacía", () => {
    const report = buildReport(
      [LANDING_OK, PAGES_OK, edgeResult(0), edgeResult(1)],
      "2026-11-08T09:00:00.000Z",
    );
    expect(report.failed).toBe(0);
    expect(report.edgeFailures).toEqual([]);
  });
});

describe("el resumen distingue las comprobaciones de borde de las de por nombre", () => {
  it("la fila de un rango alcanzado muestra su latencia", () => {
    const report = buildReport([LANDING_OK, edgeResult(0)], "2026-11-08T09:00:00.000Z");
    const markdown = renderMarkdown(report);
    expect(markdown).toContain(
      "| `188.114.96.5:443` | borde europeo | conecta | 24 ms | 188.114.96.0/22 | ok |",
    );
    expect(markdown).toContain(
      "| `goi.publiparadentistas.com` | landing | 200 | 180 ms | 172.66.45.33 | ok |",
    );
  });

  it("el fallo de un rango se ve en su fila y en la lista de rangos sin alcanzar", () => {
    const report = buildReport(
      [LANDING_OK, edgeResult(0, EDGE_FAIL), edgeResult(1)],
      "2026-11-08T09:00:00.000Z",
    );
    const markdown = renderMarkdown(report);
    expect(markdown).toContain(
      "| `188.114.96.5:443` | borde europeo | sin conexión | 8000 ms | 188.114.96.0/22 |",
    );
    expect(markdown).toContain("### Rangos de borde sin alcanzar");
    expect(markdown).toContain("- `188.114.96.5:443` (borde europeo, 188.114.96.0/22): " + EDGE_FAIL.detail);
    expect(markdown).toContain("## Comprobaciones con fallos: 1 de 3");
  });

  it("las comprobaciones por nombre siguen mostrándose igual que antes", () => {
    const report = buildReport([LANDING_OK, PAGES_OK], "2026-11-08T09:00:00.000Z");
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("## Comprobaciones OK: 2 de 2 responden");
    expect(markdown).toContain(
      "| `goi.publiparadentistas.com` | landing | 200 | 180 ms | 172.66.45.33 | ok |",
    );
    expect(markdown).toContain(
      "| `clinica-goi.pages.dev` | pages.dev | 200 | 180 ms | 172.66.46.223 | ok |",
    );
    expect(markdown).not.toContain("Rangos de borde sin alcanzar");
  });
});
