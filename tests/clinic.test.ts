import { describe, expect, it } from "vitest";
import { getClinicConfig, isAllowedClinic } from "../src/config/clinic";

describe("ClinicConfig", () => {
  it("resolves goi clinic with noindex:true and public pixel id", () => {
    const cfg = getClinicConfig("goi");
    expect(cfg.clinic).toBe("goi");
    expect(cfg.noindex).toBe(true);
    expect(cfg.pixelId.length).toBeGreaterThan(0);
  });

  it("rejects unknown clinic via allowlist", () => {
    expect(isAllowedClinic("goi")).toBe(true);
    expect(isAllowedClinic("unknown-xxx")).toBe(false);
  });

  it("never exposes server secrets in client config", () => {
    const cfg = getClinicConfig("goi");
    expect(JSON.stringify(cfg).toLowerCase()).not.toContain("sheet");
    expect(JSON.stringify(cfg).toLowerCase()).not.toContain("secret");
  });
});
