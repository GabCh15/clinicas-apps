import { describe, expect, it } from "vitest";
import {
  AUDITED_HOSTS,
  PROXIED_EXCEPTIONS,
  ZONE,
  classify,
  fqdn,
} from "../scripts/dns-expectations.mjs";

/**
 * Regla de DNS de clínicas (docs/dns-cloudflare.md): toda landing es un CNAME
 * de solo DNS a su `*.pages.dev`, nunca proxied. `classify` es la decisión pura
 * que toma la auditoría; acá se fija sin red, para que el incidente del
 * 2026-11-07 no vuelva por un cambio silencioso en la comparación de IPs.
 */

const PAGES_EDGE = ["172.66.0.96", "162.159.140.98"];
const ZONE_PAIR = ["104.21.68.181", "172.67.197.141"];

describe("classify: la auditoría compara contra el borde del proyecto, no contra un 200", () => {
  it("mismas IPs que su proyecto: cumple la regla", () => {
    const verdict = classify({ hostIps: PAGES_EDGE, projectIps: PAGES_EDGE });
    expect(verdict.ok).toBe(true);
    expect(verdict.reason).toMatch(/mismo borde/i);
  });

  it("no importa el orden en que DNS devuelve las IPs", () => {
    const verdict = classify({
      hostIps: [...PAGES_EDGE].reverse(),
      projectIps: PAGES_EDGE,
    });
    expect(verdict.ok).toBe(true);
  });

  it("IPs del par de la zona y ninguna coincidencia: falla y lo atribuye al proxy", () => {
    const verdict = classify({ hostIps: ZONE_PAIR, projectIps: PAGES_EDGE });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/proxied/i);
    // El fallo nombra ambas respuestas: sin eso no se puede diagnosticar.
    for (const ip of [...ZONE_PAIR, ...PAGES_EDGE]) {
      expect(verdict.reason).toContain(ip);
    }
  });

  it("coincidencia parcial: falla por cambio de IPs del proyecto, no por proxy", () => {
    const verdict = classify({
      hostIps: ["172.66.0.96", "172.66.9.9"],
      projectIps: PAGES_EDGE,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/cambió de IPs/i);
    expect(verdict.reason).not.toMatch(/proxied/i);
  });

  it("sin respuestas A: el host no resuelve", () => {
    for (const hostIps of [[], null]) {
      const verdict = classify({ hostIps, projectIps: PAGES_EDGE });
      expect(verdict.ok).toBe(false);
      expect(verdict.reason).toMatch(/no resuelve/i);
    }
  });

  it("sin respuestas A del proyecto: falla aunque el host resuelva", () => {
    const verdict = classify({ hostIps: PAGES_EDGE, projectIps: [] });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/proyecto de Pages no resuelve/i);
  });

  it("no muta las listas que recibe", () => {
    const hostIps = ["172.66.9.9", "172.66.0.96"];
    const projectIps = [...PAGES_EDGE];
    classify({ hostIps, projectIps });
    expect(hostIps).toEqual(["172.66.9.9", "172.66.0.96"]);
    expect(projectIps).toEqual(PAGES_EDGE);
  });
});

describe("listas de la regla: auditados y excepciones no se solapan", () => {
  it("audita diez hosts, cada uno con su estado esperado", () => {
    expect(AUDITED_HOSTS).toHaveLength(10);
    for (const entry of AUDITED_HOSTS) {
      expect(entry.host).toBeTruthy();
      expect(entry.project).toBeTruthy();
      // El `expect` es el estado HTTP real del host: `panel` responde 302.
      expect(["200", "302"]).toContain(entry.expect);
    }
    expect(AUDITED_HOSTS.filter((h) => h.expect === "302").map((h) => h.host)).toEqual([
      "panel",
    ]);
  });

  it("ningún host auditado está en las excepciones proxied", () => {
    const audited = AUDITED_HOSTS.map((h) => fqdn(h.host));
    const proxied = PROXIED_EXCEPTIONS.map((e) => fqdn(e.host));
    expect(audited.filter((host) => proxied.includes(host))).toEqual([]);
  });

  it("sin duplicados en ninguna de las dos listas", () => {
    const audited = AUDITED_HOSTS.map((h) => h.host);
    expect(new Set(audited).size).toBe(audited.length);
    const proxied = PROXIED_EXCEPTIONS.map((e) => e.host);
    expect(new Set(proxied).size).toBe(proxied.length);
  });

  it("toda excepción trae su razón medida y el apex está entre ellas", () => {
    for (const exception of PROXIED_EXCEPTIONS) {
      expect(exception.host).toBeTruthy();
      expect(String(exception.reason ?? "").trim().length).toBeGreaterThan(20);
    }
    expect(PROXIED_EXCEPTIONS.map((e) => e.host)).toContain(ZONE);
  });

  it("fqdn devuelve el apex tal cual y el resto bajo la zona", () => {
    expect(fqdn(ZONE)).toBe("publiparadentistas.com");
    expect(fqdn("kp-dental")).toBe("kp-dental.publiparadentistas.com");
  });
});
