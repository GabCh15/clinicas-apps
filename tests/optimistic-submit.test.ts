import { describe, expect, it, vi, afterEach } from "vitest";
import {
  REDIRECT_TIMEOUT_MS,
  STEP1_PENDING_ERROR,
  raceWithTimeout,
} from "../src/lib/optimistic-submit";

afterEach(() => {
  vi.useRealTimers();
});

describe("optimistic-submit", () => {
  it("expone un timeout de redirección nombrado de ~1200ms", () => {
    expect(REDIRECT_TIMEOUT_MS).toBe(1200);
  });

  it("expone el mensaje de error cuando el paso 1 pendiente falló", () => {
    expect(STEP1_PENDING_ERROR).toBe(
      "No pudimos guardar tus datos. Inténtalo de nuevo.",
    );
  });

  it("gana la respuesta cuando llega antes que el timeout", async () => {
    vi.useFakeTimers();
    const response = Promise.resolve("lead-123");
    const race = raceWithTimeout(response, 1200);
    await vi.advanceTimersByTimeAsync(10);
    const result = await race;
    expect(result).toEqual({ winner: "response", value: "lead-123" });
  });

  it("gana el timeout cuando la respuesta tarda más", async () => {
    vi.useFakeTimers();
    const response = new Promise<string>((resolve) =>
      setTimeout(() => resolve("tarde"), 5000),
    );
    const race = raceWithTimeout(response, 1200);
    await vi.advanceTimersByTimeAsync(1200);
    const result = await race;
    expect(result).toEqual({ winner: "timeout" });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(response).resolves.toBe("tarde");
  });

  it("propaga el rechazo cuando la respuesta falla antes que el timeout", async () => {
    vi.useFakeTimers();
    const response = Promise.reject<string>(new Error("boom"));
    const race = raceWithTimeout(response, 1200);
    await expect(race).rejects.toThrow("boom");
  });
});
