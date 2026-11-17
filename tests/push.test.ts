import { describe, expect, it, vi } from "vitest";
import {
  parsePushTokens,
  pushBodyFor,
  pushTitleFor,
  sendExpoPush,
  EXPO_PUSH_ENDPOINT,
} from "../functions/api/_lib/push";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";
import type { LeadAdapter } from "../functions/api/adapters/base";

const TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";

function mockFetch() {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return { ok: true, status: 200 } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

const okAdapter: LeadAdapter = {
  async persistLead() {
    return { id: "uuid-push-1" };
  },
};

const lead = {
  clinic: "sanchez-arranz",
  nombre: "Lucía Gil",
  telefono: "612345678",
  email: "lucia@example.com",
  slug: "implantes",
  edad: "7-o-mas",
  consent: true,
  hp: "",
  utms: { utm_source: "meta" },
};

describe("push MVP (Expo)", () => {
  it("parsePushTokens filtra válidos y descarta basura", () => {
    expect(parsePushTokens(undefined)).toEqual([]);
    expect(parsePushTokens("")).toEqual([]);
    expect(parsePushTokens(`${TOKEN_A}, basura, ${TOKEN_B} `)).toEqual([TOKEN_A, TOKEN_B]);
  });

  it("title/body reutilizan nombre + teléfono del lead", () => {
    expect(pushTitleFor({ nombre: "Lucía Gil", telefono: "1", consent: true, clinic: "x", utms: {} }, "sanchez-arranz")).toContain("Lucía Gil");
    expect(pushBodyFor({ nombre: "Lucía Gil", telefono: "612345678", consent: true, clinic: "x", utms: {} })).toContain("612345678");
  });

  it("sendExpoPush manda a Expo con alta prioridad y nunca lanza sin tokens", async () => {
    const { fetchFn, calls } = mockFetch();
    const res = await sendExpoPush({ fetchFn, tokens: [TOKEN_A, TOKEN_B], title: "t", body: "b", data: { a: 1 }, channelId: "leads" });
    expect(res).toEqual({ sent: true, count: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(EXPO_PUSH_ENDPOINT);
    const payload = JSON.parse(calls[0].init.body as string);
    expect(payload).toHaveLength(2);
    expect(payload[0]).toMatchObject({ to: TOKEN_A, title: "t", priority: "high", channelId: "leads" });

    const empty = await sendExpoPush({ fetchFn, tokens: [], title: "t", body: "b" });
    expect(empty).toEqual({ sent: false, reason: "no_tokens" });
  });

  it("handleLeadRequest manda email + push cuando hay EXPO_PUSH_TOKENS", async () => {
    clearRateLimit();
    const { fetchFn, calls } = mockFetch();
    const env = {
      CLINIC: "sanchez-arranz",
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-test",
      BREVO_API_KEY: "brevo_test_key",
      EXPO_PUSH_TOKENS: TOKEN_A,
    };
    const res = await handleLeadRequest(lead, env, okAdapter, { ip: "10.99.0.1", fetchFn });
    expect(res.status).toBe(200);
    const urls = calls.map((c) => c.url);
    expect(urls.some((u) => u.includes("api.brevo.com"))).toBe(true);
    expect(urls.some((u) => u.includes("exp.host"))).toBe(true);
  });

  it("sin EXPO_PUSH_TOKENS solo manda email (tests viejos intactos)", async () => {
    clearRateLimit();
    const { fetchFn, calls } = mockFetch();
    const env = {
      CLINIC: "sanchez-arranz",
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-test",
      BREVO_API_KEY: "brevo_test_key",
    };
    await handleLeadRequest(lead, env, okAdapter, { ip: "10.99.0.2", fetchFn });
    expect(calls.map((c) => c.url).some((u) => u.includes("exp.host"))).toBe(false);
  });
});
