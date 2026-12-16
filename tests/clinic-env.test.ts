import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CLINIC_ENV_PRECEDENCE, assertClinicSlug, clinicFromEnv } from "../src/lib/clinic-env";
import { ALLOWED_CLINICS } from "../src/config/clinic";

/**
 * Un solo artefacto sirve a las nueve clínicas (spec S1/S3/S4).
 *
 * La clínica se resuelve en runtime, no en el build: `process.env.CLINIC`
 * (EnvironmentFile del servicio) gana sobre `import.meta.env.CLINIC` (valor
 * horneado). Sin CLINIC en ninguna capa el proceso falla en voz alta en vez de
 * caer al default histórico "goi"; un slug fuera de la allowlist también.
 */

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

let savedClinic: string | undefined;

beforeEach(() => {
  savedClinic = process.env.CLINIC;
  delete process.env.CLINIC;
});

afterEach(() => {
  if (savedClinic === undefined) delete process.env.CLINIC;
  else process.env.CLINIC = savedClinic;
});

describe("clinicFromEnv: el runtime gana al build", () => {
  it("declara la precedencia de menor a mayor (el último gana)", () => {
    expect(CLINIC_ENV_PRECEDENCE).toEqual(["import.meta.env", "process.env"]);
  });

  it("con process.env.CLINIC=goi e import.meta.env.CLINIC=lahera-dental gana goi", () => {
    process.env.CLINIC = "goi";
    // `undefined` = usar process.env real; el segundo argumento modela import.meta.env.
    expect(clinicFromEnv(undefined, { CLINIC: "lahera-dental" })).toBe("goi");
  });

  it("sin CLINIC en el runtime toma el valor horneado (build por clínica)", () => {
    expect(clinicFromEnv({}, { CLINIC: "lahera-dental" })).toBe("lahera-dental");
  });

  it("un CLINIC vacío o de sólo espacios cuenta como ausente y cae a la otra capa", () => {
    process.env.CLINIC = "   ";
    expect(clinicFromEnv(undefined, { CLINIC: "lahera-dental" })).toBe("lahera-dental");
  });

  it("normaliza espacios alrededor del slug", () => {
    process.env.CLINIC = "  goi  ";
    expect(clinicFromEnv(undefined, {})).toBe("goi");
  });
});

describe("clinicFromEnv: fallo temprano y visible (S4)", () => {
  it("sin CLINIC en ninguna capa lanza y nombra las dos capas; nunca cae a goi", () => {
    const call = () => clinicFromEnv({}, {});
    expect(call).toThrow(/CLINIC no está definido/);
    expect(call).toThrow(/process\.env\.CLINIC/);
    expect(call).toThrow(/import\.meta\.env\.CLINIC/);
    expect(call).toThrow(/EnvironmentFile/);
  });

  it("tampoco inventa goi cuando el proceso real no trae CLINIC", () => {
    delete process.env.CLINIC;
    expect(() => clinicFromEnv(undefined, {})).toThrow(/CLINIC no está definido/);
  });

  it("un slug inválido lanza nombrando el valor recibido", () => {
    const call = () => clinicFromEnv({ CLINIC: "goi-x" }, {});
    expect(call).toThrow(/"goi-x"/);
    expect(call).toThrow(/no es una clínica conocida/);
    expect(call).toThrow(new RegExp(ALLOWED_CLINICS.join(", ")));
  });

  it("el guard de arranque valida contra la allowlist y devuelve el slug", () => {
    expect(assertClinicSlug("goi")).toBe("goi");
    expect(() => assertClinicSlug("no-existe")).toThrow(/"no-existe"/);
  });

  it("acepta todos los slugs de la allowlist", () => {
    for (const clinic of ALLOWED_CLINICS) {
      expect(clinicFromEnv({ CLINIC: clinic }, {})).toBe(clinic);
    }
  });
});

describe("clinicOverride manda sobre el entorno", () => {
  it("gracias.astro resuelve el override antes de leer el entorno", () => {
    const src = read("src/pages/gracias.astro");
    expect(src).toContain("const clinic = Astro.props.clinicOverride ?? clinicFromEnv();");
  });

  it.each([
    ["src/pages/gracias-2.astro", '<Gracias clinicOverride="kp-dental" />'],
    ["src/pages/gracias-cordoba.astro", "<Gracias clinicOverride={clinic} />"],
    ["src/pages/gracias-financiacion.astro", "<Gracias sinPixel clinicOverride={Astro.props.clinicOverride} />"],
  ])("%s sigue pasando su override a <Gracias>", (page, call) => {
    expect(read(page)).toContain(call);
  });
});

describe("las páginas que hornearían clínica se renderizan por request (B2/S3)", () => {
  it.each(["src/pages/index.astro", "src/pages/gracias.astro"])(
    "%s declara prerender = false",
    (page) => {
      expect(read(page)).toContain("export const prerender = false;");
    },
  );
});

describe("no vuelve la lectura inline de CLINIC", () => {
  const astroFiles = readdirSync(join(root, "src"), { recursive: true })
    .map(String)
    .filter((path) => path.endsWith(".astro"))
    .map((path) => join("src", path));

  it("ninguna página lee import.meta.env.CLINIC por su cuenta", () => {
    const offenders = astroFiles.filter((path) => read(path).includes("import.meta.env.CLINIC"));
    expect(offenders).toEqual([]);
  });

  it("las páginas que necesitan la clínica usan el helper", () => {
    const users = astroFiles.filter((path) => read(path).includes("clinicFromEnv"));
    // La landing de GOI /imp añade una página al inventario; la de /carmona
    // salió a `old/`, así que el inventario baja en uno.
    // La campaña de fin de año de Doctor Tourón (/impl-antes-del-2027) suma otra.
    expect(users.some((file) => file.replace(/\\/g, "/").endsWith("/imp.astro"))).toBe(true);
    expect(users.some((file) => file.replace(/\\/g, "/").endsWith("/estructura.astro"))).toBe(true);
    expect(users.some((file) => file.replace(/\\/g, "/").endsWith("/impl-antes-del-2027.astro"))).toBe(true);
    expect(users).toHaveLength(29);
  });
});

describe("build compartido: sin contaminación (S3/L6)", () => {
  it("avisa cuando el build lleva CLINIC y no avisa si el entorno está limpio", async () => {
    const { sharedBuildClinicWarning } = await import("../astro.config.mjs");
    expect(sharedBuildClinicWarning("")).toBeNull();
    expect(sharedBuildClinicWarning("   ")).toBeNull();
    expect(sharedBuildClinicWarning("goi")).toContain('CLINIC="goi"');
  });

  it("registra el guard como integración y con SHARED_BUILD=1 rompe el build", async () => {
    const mod = await import("../astro.config.mjs");
    const config = mod.default as {
      integrations?: Array<{ name?: string; hooks?: Record<string, (args: unknown) => unknown> }>;
    };
    const guard = config.integrations?.find((integration) => integration.name === "clinic-env-guard");
    expect(guard).toBeDefined();

    process.env.CLINIC = "goi";
    process.env[mod.SHARED_BUILD_FLAG] = "1";
    try {
      const setup = guard?.hooks?.["astro:config:setup"];
      expect(setup).toBeDefined();
      expect(() => setup?.({ command: "build", config: { root: pathToFileURL(join(root, "/")) } })).toThrow(
        /SHARED_BUILD=1/,
      );
    } finally {
      delete process.env[mod.SHARED_BUILD_FLAG];
      delete process.env.CLINIC;
    }
  });

  it("en dev no avisa: un .env con CLINIC es legítimo", async () => {
    const mod = await import("../astro.config.mjs");
    const config = mod.default as {
      integrations?: Array<{ name?: string; hooks?: Record<string, (args: unknown) => unknown> }>;
    };
    const guard = config.integrations?.find((integration) => integration.name === "clinic-env-guard");
    process.env.CLINIC = "goi";
    try {
      expect(
        guard?.hooks?.["astro:config:setup"]?.({ command: "dev", config: { root: pathToFileURL(join(root, "/")) } }),
      ).toBeUndefined();
    } finally {
      delete process.env.CLINIC;
    }
  });
});
