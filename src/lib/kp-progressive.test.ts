import { describe, expect, it } from "vitest";
import {
  KP_INCOMPLETE_STEP_DELAY_MS,
  KP_INCOMPLETE_STEP_REDIRECT,
  shouldRedirectIncompleteKpStep,
} from "./kp-progressive";

describe("KP Dental · abandono del segundo paso", () => {
  it("espera cinco segundos y redirige al gracias alternativo", () => {
    expect(KP_INCOMPLETE_STEP_DELAY_MS).toBe(5_000);
    expect(KP_INCOMPLETE_STEP_REDIRECT).toBe("/gracias-2?lead_ok=1");
  });

  it("redirige si falta el horario o la situación", () => {
    expect(shouldRedirectIncompleteKpStep(undefined, undefined)).toBe(true);
    expect(shouldRedirectIncompleteKpStep("tarde", "")).toBe(true);
    expect(shouldRedirectIncompleteKpStep(undefined, "Tengo dolor")).toBe(true);
    expect(shouldRedirectIncompleteKpStep("otro", "Tengo dolor")).toBe(true);
  });

  it("mantiene el formulario cuando los dos campos están completos", () => {
    expect(shouldRedirectIncompleteKpStep("manana", "Tengo dolor")).toBe(false);
    expect(shouldRedirectIncompleteKpStep("mediodia", "  Molestia al masticar  ")).toBe(false);
    expect(shouldRedirectIncompleteKpStep("tarde", "OK")).toBe(false);
  });
});
