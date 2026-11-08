import { describe, expect, it } from "vitest";
import {
  ISSUE_TITLE,
  SPAIN_TARGETS,
  buildSpainReport,
  classifyNode,
  madridTime,
  overallVerdict,
  parseCheckHostResult,
} from "../scripts/spain-verdict.mjs";

/**
 * Decisión de "bloqueo en España" (`npm run check:spain`). Toda la lógica que
 * abre la issue vive en `scripts/spain-verdict.mjs` y se fija acá sin red, con
 * las formas reales que devuelve `check-host.net`: un nodo español puede
 * alcanzar Cloudflare, no alcanzarlo mientras el servidor propio sí responde
 * (bloqueo), o no alcanzar ninguno de los dos. La referencia `1.1.1.1` separa
 * un bloqueo de Cloudflare de un nodo caído.
 */

const OK_CLOUDFLARE = [{ time: 0.0096, address: "188.114.96.5" }];
const OK_SERVER = [{ time: 0.024, address: "130.61.140.170" }];
const OK_CONTROL = [{ time: 0.011, address: "1.1.1.1" }];
const FAIL_TIMEOUT = [{ error: "Connection timed out" }];
const FAIL_MESSAGE = [null, { message: "Connect timeout" }];

function row(
  node: string,
  probes: {
    cloudflare?: unknown;
    server?: unknown;
    control?: unknown;
  },
  location = "Madrid",
) {
  return {
    node,
    location,
    probes: {
      cloudflare: OK_CLOUDFLARE,
      server: OK_SERVER,
      control: OK_CONTROL,
      ...probes,
    },
  };
}

describe("parseCheckHostResult: las formas reales de check-host.net", () => {
  it("un TCP que conecta queda ok con la latencia en ms", () => {
    const probe = parseCheckHostResult(OK_CLOUDFLARE);
    expect(probe.state).toBe("ok");
    expect(probe.ok).toBe(true);
    expect(probe.latencyMs).toBe(10);
    expect(probe.reason).toBe("");
  });

  it("un error de conexión falla y conserva el motivo del nodo", () => {
    for (const raw of [FAIL_TIMEOUT, FAIL_MESSAGE]) {
      const probe = parseCheckHostResult(raw);
      expect(probe.state).toBe("fail");
      expect(probe.ok).toBe(false);
      expect(probe.reason).toContain("sin conexión TCP al 443");
    }
    expect(parseCheckHostResult(FAIL_TIMEOUT).reason).toContain("Connection timed out");
    expect(parseCheckHostResult(FAIL_MESSAGE).reason).toContain("Connect timeout");
  });

  it("un nodo que todavía no respondió queda pendiente, no caído", () => {
    for (const raw of [null, undefined, [], [null], [null, null]]) {
      const probe = parseCheckHostResult(raw);
      expect(probe.state).toBe("pending");
      expect(probe.ok).toBe(null);
    }
  });

  it("un [null, resultado] ya tiene veredicto: el null no oculta el error", () => {
    const probe = parseCheckHostResult(FAIL_MESSAGE);
    expect(probe.state).toBe("fail");
  });
});

describe("classifyNode: los tres casos que importan", () => {
  it("Cloudflare caído y servidor propio bien: bloqueo en España", () => {
    const verdict = classifyNode({
      cloudflare: parseCheckHostResult(FAIL_TIMEOUT),
      server: parseCheckHostResult(OK_SERVER),
      control: parseCheckHostResult(OK_CONTROL),
    });
    expect(verdict.verdict).toBe("cloudflare-blocked");
    expect(verdict.reason).toContain("Cloudflare");
  });

  it("Cloudflare y servidor propio caídos: ambos caídos, no es bloqueo de Cloudflare", () => {
    const verdict = classifyNode({
      cloudflare: parseCheckHostResult(FAIL_TIMEOUT),
      server: parseCheckHostResult(FAIL_TIMEOUT),
      control: parseCheckHostResult(OK_CONTROL),
    });
    expect(verdict.verdict).toBe("both-down");
  });

  it("todo responde: sin bloqueo", () => {
    const verdict = classifyNode({
      cloudflare: parseCheckHostResult(OK_CLOUDFLARE),
      server: parseCheckHostResult(OK_SERVER),
      control: parseCheckHostResult(OK_CONTROL),
    });
    expect(verdict.verdict).toBe("ok");
  });

  it("la referencia caída invalida la conclusión: el nodo está caído, no hay bloqueo", () => {
    const verdict = classifyNode({
      cloudflare: parseCheckHostResult(FAIL_TIMEOUT),
      server: parseCheckHostResult(OK_SERVER),
      control: parseCheckHostResult(FAIL_TIMEOUT),
    });
    expect(verdict.verdict).toBe("node-down");
    expect(verdict.reason).toContain("1.1.1.1");
  });

  it("Cloudflare bien y servidor propio caído se distingue del bloqueo", () => {
    const verdict = classifyNode({
      cloudflare: parseCheckHostResult(OK_CLOUDFLARE),
      server: parseCheckHostResult(FAIL_TIMEOUT),
      control: parseCheckHostResult(OK_CONTROL),
    });
    expect(verdict.verdict).toBe("server-down");
  });

  it("un nodo sin resultado todavía no concluye", () => {
    const verdict = classifyNode({
      cloudflare: parseCheckHostResult(null),
      server: parseCheckHostResult(OK_SERVER),
      control: parseCheckHostResult(OK_CONTROL),
    });
    expect(verdict.verdict).toBe("inconclusive");
    expect(verdict.reason).toContain("Cloudflare");
  });
});

describe("overallVerdict: un solo nodo bloqueado ya es bloqueo", () => {
  it("bloqueo gana sobre ambos caídos y sobre ok", () => {
    expect(
      overallVerdict([
        { verdict: "ok" },
        { verdict: "both-down" },
        { verdict: "cloudflare-blocked" },
      ]),
    ).toBe("blocked");
  });

  it("sin bloqueo, ambos caídos es incidencia", () => {
    expect(overallVerdict([{ verdict: "ok" }, { verdict: "both-down" }])).toBe("both-down");
  });

  it("todo ok", () => {
    expect(overallVerdict([{ verdict: "ok" }, { verdict: "ok" }])).toBe("ok");
  });

  it("solo nodos sin referencia queda inconcluso", () => {
    expect(overallVerdict([{ verdict: "node-down" }])).toBe("inconclusive");
  });
});

describe("los destinos son fijos y miden lo que hay que medir", () => {
  it("Cloudflare europeo, servidor propio y referencia, todos al 443", () => {
    expect(SPAIN_TARGETS.map((t: { host: string }) => t.host)).toEqual([
      "188.114.96.5",
      "130.61.140.170",
      "1.1.1.1",
    ]);
    expect(SPAIN_TARGETS.every((t: { port: number }) => t.port === 443)).toBe(true);
    expect(SPAIN_TARGETS.map((t: { id: string }) => t.id)).toEqual([
      "cloudflare",
      "server",
      "control",
    ]);
  });

  it("la issue única tiene nombre estable y reconocible", () => {
    expect(ISSUE_TITLE).toBe("[spain] Operadores españoles sin acceso a Cloudflare");
  });
});

describe("madridTime: la hora que se escribe es la de España", () => {
  it("en invierno, UTC+1", () => {
    expect(madridTime(new Date("2026-11-08T09:00:00.000Z"))).toBe("10:00");
  });

  it("en verano, UTC+2", () => {
    expect(madridTime(new Date("2026-07-01T12:34:00.000Z"))).toBe("14:34");
  });
});

describe("el informe de bloqueo abre la issue con la línea pedida", () => {
  const blocked = buildSpainReport(
    [
      row("es1.node.check-host.net", { cloudflare: FAIL_TIMEOUT }),
      row("es2.node.check-host.net", { cloudflare: FAIL_MESSAGE }, "Barcelona"),
    ],
    new Date("2026-11-08T09:00:00.000Z"),
  );

  it("el veredicto global es bloqueo y nombra los dos nodos", () => {
    expect(blocked.verdict).toBe("blocked");
    expect(blocked.blockedNodes.map((n: { node: string }) => n.node)).toEqual([
      "es1.node.check-host.net",
      "es2.node.check-host.net",
    ]);
  });

  it("la línea dice la hora de España, el servidor propio y los nodos", () => {
    expect(blocked.blockLine).toContain(
      "operador español sin acceso a Cloudflare a las 10:00; el servidor propio responde",
    );
    expect(blocked.blockLine).toContain("es1.node.check-host.net");
    expect(blocked.blockLine).toContain("es2.node.check-host.net");
  });

  it("el resumen trae la tabla por nodo y los resultados crudos", () => {
    const markdown = blocked.markdown;
    expect(markdown).toContain("| Nodo | Ubicación | Cloudflare");
    expect(markdown).toContain("| `es1.node.check-host.net` | Madrid |");
    expect(markdown).toContain("| `es2.node.check-host.net` | Barcelona |");
    expect(markdown).toContain("sin conexión TCP al 443: Connection timed out");
    expect(markdown).toContain("sin conexión TCP al 443: Connect timeout");
    expect(markdown).toContain("### Resultados crudos");
    expect(markdown).toContain('"address": "130.61.140.170"');
    expect(markdown).toContain('"message": "Connect timeout"');
    expect(markdown).toContain(blocked.blockLine as string);
  });
});

describe("el informe distingue los otros dos casos", () => {
  it("ambos caídos: hay incidencia, pero no línea de bloqueo", () => {
    const report = buildSpainReport(
      [row("es1.node.check-host.net", { cloudflare: FAIL_TIMEOUT, server: FAIL_TIMEOUT })],
      new Date("2026-11-08T09:00:00.000Z"),
    );
    expect(report.verdict).toBe("both-down");
    expect(report.blockLine).toBe(null);
    expect(report.markdown).toContain("Cloudflare y el servidor propio caídos");
    expect(report.markdown).not.toContain("operador español sin acceso a Cloudflare");
  });

  it("todo bien: sin bloqueo y sin línea", () => {
    const report = buildSpainReport(
      [row("es1.node.check-host.net", {}), row("es2.node.check-host.net", {}, "Barcelona")],
      new Date("2026-11-08T09:00:00.000Z"),
    );
    expect(report.verdict).toBe("ok");
    expect(report.blockLine).toBe(null);
    expect(report.markdown).toContain("sin bloqueo");
  });

  it("un nodo bloqueado y otro bien sigue siendo bloqueo", () => {
    const report = buildSpainReport(
      [
        row("es1.node.check-host.net", { cloudflare: FAIL_TIMEOUT }),
        row("es2.node.check-host.net", {}),
      ],
      new Date("2026-11-08T09:00:00.000Z"),
    );
    expect(report.verdict).toBe("blocked");
  });

  it("nodo caído (referencia incluida) no se disfraza de bloqueo", () => {
    const report = buildSpainReport(
      [
        row("es1.node.check-host.net", {
          cloudflare: FAIL_TIMEOUT,
          control: FAIL_TIMEOUT,
        }),
      ],
      new Date("2026-11-08T09:00:00.000Z"),
    );
    expect(report.verdict).toBe("inconclusive");
    expect(report.blockLine).toBe(null);
  });
});
