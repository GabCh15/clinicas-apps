/**

 * Clínica Laheradental (Carlet, Valencia) — T3 `/impl`, T4 home y T5

 * `/privacidad` (odd/tasks/lahera-dental.md, specs S1-S6).

 *

 * Regla que manda: nada inventado. Los datos de contacto salen de

 * `PRIVACY_CONTROLLERS` (la única copia del NAP) y la landing no publica

 * precios, financiación, garantías ni una gratuidad que la clínica no ha

 * entregado.

 */

import { existsSync, readFileSync } from "node:fs";

import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {

  allowedSlugsFor,

  getClinicConfig,

  isSlugAllowed,

  rootPageCopyFor,

} from "../src/config/clinic";

import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";

const root = join(__dirname, "..");

const read = (path: string) => readFileSync(join(root, path), "utf8");

const CLINIC = "lahera-dental";

const LANDING = "src/clinics/lahera-dental/implantes.astro";

const ROUTER = "src/pages/impl.astro";

const HOME = "src/pages/index.astro";

const PRIVACY_PAGE = "src/pages/privacidad.astro";

const landing = existsSync(join(root, LANDING)) ? read(LANDING) : "";

const router = read(ROUTER);

const home = read(HOME);

const privacyPage = read(PRIVACY_PAGE);

const GRACIAS = "src/pages/gracias.astro";

const gracias = read(GRACIAS);

const controller = PRIVACY_CONTROLLERS[CLINIC];

/** Clínicas ajenas: su NAP no puede aparecer en ninguna página de Laheradental. */

const OTHER_CLINICS = Object.keys(PRIVACY_CONTROLLERS).filter((clinic) => clinic !== CLINIC);

/** El resto de responsables, con el dato tal y como lo publica la otra clínica. */

const FOREIGN_DATA = OTHER_CLINICS.flatMap((clinic) => {

  const other = PRIVACY_CONTROLLERS[clinic];

  return [other.name, other.address, other.email, other.phone].filter(

    (value): value is string => Boolean(value),

  );

});

/** Título y descripción tal y como los lee el rastreador. */

const landingTitle = landing.match(/title="([^"]*)"/)?.[1] ?? "";

const landingDescription = landing.match(/description="([^"]*)"/)?.[1] ?? "";

/** La allowlist del router, tal y como la declara el propio router. */

function routerAllowlist(): string[] {

  const start = router.indexOf("const IMPLANTES_CLINICS");

  if (start < 0) return [];

  const block = router.slice(start, router.indexOf("];", start));

  return (block.match(/"([a-z-]+)"/g) ?? []).map((entry) => entry.replace(/"/g, ""));

}

/** Vocabulario de tratamiento que la ficha de la home no puede nombrar. */

const TREATMENT_BLOCKLIST = [

  "implante",

  "implantes",

  "dental",

  "dentales",

  "odontolog",

  "dientes",

  "muela",

  "prótesis",

  "protesis",

  "tratamiento",

  "cirugía",

  "cirugia",

  "ortodoncia",

  "salud",

] as const;

/** El slug es la única aparición permitida de una palabra como "dental". */

function treatmentHits(text: string): string[] {

  const haystack = text.toLowerCase().split(CLINIC).join("");

  return TREATMENT_BLOCKLIST.filter((word) => haystack.includes(word));

}

describe("lahera-dental · identidad, píxel propio y slugs cortados (S1, S5, S6)", () => {

  it("publica su píxel de Meta y su WhatsApp, y no comparte ninguno", () => {

    const config = getClinicConfig(CLINIC);

    expect(config.pixelId).toBe("2169345287310750");

    expect(config.whatsapp).toBe("34619181532");

    const shared = Object.keys(PRIVACY_CONTROLLERS)

      .filter((clinic) => clinic !== CLINIC)

      .filter((clinic) => getClinicConfig(clinic).pixelId === config.pixelId);

    expect(shared).toEqual([]);

    const sharedWhatsapp = Object.keys(PRIVACY_CONTROLLERS)

      .filter((clinic) => clinic !== CLINIC)

      .filter((clinic) => getClinicConfig(clinic).whatsapp === config.whatsapp);

    expect(sharedWhatsapp).toEqual([]);

  });

  it("no hereda las landings de slug de ninguna otra clínica", () => {

    expect(allowedSlugsFor(CLINIC)).toEqual([]);

    for (const slug of ["implantes", "moratalaz", "av-asturias", "vuelta-cole", "estetica"]) {

      expect(isSlugAllowed(CLINIC, slug), slug).toBe(false);

    }

  });

});

describe("lahera-dental · /impl (T3, S2)", () => {

  it("el router sirve la landing de Laheradental en /impl, sin heredar la de otra", () => {

    expect(existsSync(join(root, LANDING))).toBe(true);

    expect(router).toContain(

      'import LaheraImplantes from "../clinics/lahera-dental/implantes.astro"',

    );

    expect(routerAllowlist()).toContain(CLINIC);

    expect(router).toContain(`clinic === "${CLINIC}" ? <LaheraImplantes />`);

    // El guard del router sigue ejecutándose antes de cualquier rama.

    expect(router.indexOf("if (!IMPLANTES_CLINICS.includes(clinic))")).toBeLessThan(

      router.indexOf("{clinic ==="),

    );

  });

  it("declara el título y la descripción del diseño aprobado por la clínica", () => {

    // El dueño entregó el diseño de la campaña de implantes de fin de año y se

    // reproduce tal cual, incluida su promesa de primera cita gratuita.

    expect(landingTitle).toBe(

      "Implantes Dentales en Carlet | 1ª Cita Gratuita · Clínica Lahera Dental",

    );

    expect(landingDescription).toContain("Carlet");

    expect(landingDescription).toContain("Primera cita de valoración gratuita");

    expect(landingTitle).not.toMatch(/TODO/);

    expect(landingDescription).not.toMatch(/TODO/);

  });

  it("solo publica los importes de los beneficios indicados para la campaña", () => {
    // Sólo se mira el texto que lee el paciente: los degradados del diseño
    // llevan porcentajes de CSS que no son una oferta.
    const flat = landing
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/\s(class|style|href)="[^"]*"/g, " ")
      .toLowerCase();

    // Las reseñas son testimonios literales aportados por pacientes. La
    // prohibición de promesas comerciales se aplica a la voz de la clínica,
    // no a una cita identificada con el nombre de quien la escribió.
    const clinicCopy = flat.replace(/const resenas = \[[\s\S]*?\];/, " ");

    // Los importes de la campaña son valoraciones de beneficios, no precios
    // de tratamiento. La excepción solo aplica a estos importes en el bloque.
    const copyWithoutBenefitValues = clinicCopy.replace(
      /<section\s+aria-labelledby="lahera-beneficios-title"[\s\S]*?<\/section>/,
      (benefits) => benefits
        .replace(/<\/?strong\s*>/g, " ")
        .replace(/(?:valorada en\s+(?:60|65)|valorado en\s+100) €/g, " "),
    );
    expect(copyWithoutBenefitValues).not.toMatch(/€|\beuros?\b|\d+\s*%/);
    expect(clinicCopy).not.toMatch(/garant[ií]a|garantiz/);
    expect(clinicCopy).not.toMatch(/financiaci[oó]n|financiar|mensualidad/);
  });

  it("monta los formularios de contacto que continúan en la página de preguntas", () => {

    // El mismo componente que usan las demás landings de un solo paso: sin

    // código nuevo y sin campos de salud ni selectores de tratamiento.

    expect(landing).toContain('import LeadForm from "../../components/FormLeadKp.astro"');

    expect(landing).toContain(`const clinic = "${CLINIC}"`);

    expect(landing).toContain('const slug = "impl"');

    // Cuatro: el popup se retiró porque guardaba el lead pero no continuaba al
    // cuestionario. El CTA principal ahora enlaza al primer formulario.
    expect(landing.match(/<LeadForm\b/g)).toHaveLength(4);
    expect(landing).not.toContain("lahera-beneficios-dialog");
    expect(landing).toContain('href="#formulario-cita"');
    expect(landing).toContain('instanceId="lahera-impl"');
    expect(landing).toContain('instanceId="lahera-familia"');
    expect(landing).toContain('instanceId="lahera-resenas"');
    expect(landing).toContain('instanceId="lahera-final"');

    expect(landing).toContain('emailPlaceholder="Tu correo electrónico (opcional)"');

    expect(landing).toContain("consentPurpose=");

    expect(landing).toMatch(/consentPurpose="[^"]*valoración gratuita[^"]*"/);

    // Cuatro formularios, y los cuatro llevan al cuestionario con su id en la URL.
    expect(landing.match(/contactNextPath=\{LAHERA_QUESTIONS_PATH\}/g)).toHaveLength(4);
    // Las preguntas cerradas están en su propia página.
    expect(landing).not.toMatch(/financingQuestions/);

    // Nada de salud ni texto libre.

    expect(landing).not.toMatch(/<select|<textarea/i);

    expect(landing).not.toMatch(/name="(motivo|consulta|situacion|hijo|horario|documento)"/);

  });

  it("publica el NAP verificado de la clínica desde PRIVACY_CONTROLLERS", () => {

    // Una sola copia del NAP: la landing imprime lo que hay en el mapa.

    expect(landing).toContain("PRIVACY_CONTROLLERS[clinic]");

    expect(landing).toContain("{address}");

    expect(landing).toContain("{phone}");

    expect(landing).toContain("{email}");

    expect(controller).toMatchObject({

      address: "Avgda. Bolero de Carlet, 1 · Piso 1, Pta 2 · 46240 Carlet (Valencia)",

      phone: "619 181 532",

      email: "laheradental@gmail.com",

    });

    // Sin datos del responsable no se inventa un hueco: la línea se omite.

    expect(landing).toMatch(/address \?/);

    expect(landing).toMatch(/phone \?/);

    expect(landing).toContain("Carlet");

  });

  it("la tarjeta de gracias es la de KP pero sólo con lo de Lahera", () => {
    // El diseño se comparte; el contenido propio de KP queda detrás de su
    // condición, y Lahera recibe un enlace directo a su único WhatsApp.
    expect(gracias).toContain('data-clinic={isLaheraDental ? "lahera-dental" : "kp-dental"}');
    expect(gracias).toMatch(/config\.whatsapp && !isLaheraDental/);
    expect(gracias).toContain("https://wa.me/${config.whatsapp}");
    expect(gracias).toContain('data-testid="thanks-lahera-whatsapp"');
    // Las sedes y los teléfonos de KP no se le ofrecen a un paciente de Carlet.
    const rama = gracias.slice(
      gracias.indexOf("isKpDental || isLaheraDental ? ("),
      gracias.indexOf(") : isGeneric ? ("),
    );
    expect(rama).toMatch(/isLaheraDental \? null/);
  });

  it("no menciona ninguna otra clínica ni sus datos", () => {

    for (const value of FOREIGN_DATA) {

      expect(landing, value).not.toContain(value);

    }

    expect(landing).not.toMatch(/\bGoi\b/);

    expect(landing).not.toMatch(/Ciudad Real/);

    expect(landing).not.toMatch(/\bKP\b|Moratalaz/);

  });

});

describe("lahera-dental · home como ficha mínima (T4, S3)", () => {

  /** Lo que la home imprime de verdad: metadatos, entradilla y bloque de contacto. */

  function servedHomeText(): string {

    const copy = rootPageCopyFor(CLINIC);

    const contact = copy.contact.flatMap((line) => [line.label, line.value]);

    return [copy.title, copy.description, copy.h1, copy.intro, ...contact].join("\n");

  }

  it("muestra la dirección y el teléfono reales de la clínica", () => {

    const values = rootPageCopyFor(CLINIC).contact.map((line) => line.value);

    expect(values).toContain(

      "Avgda. Bolero de Carlet, 1 · Piso 1, Pta 2 · 46240 Carlet (Valencia)",

    );

    expect(values).toContain("619 181 532");

    expect(values).toContain("laheradental@gmail.com");

  });

  it("no monta formulario ni capta leads en la raíz", () => {

    expect(home).not.toMatch(/FormLead/);

    expect(home).not.toMatch(/<form/i);

    expect(home).toContain("href={privacyHref}");

  });

  it("no imprime vocabulario de tratamiento fuera del slug", () => {

    // El correo verificado de la clínica (`laheradental@gmail.com`) es un dato

    // real, no copy que se pueda reescribir: se descuenta igual que en

    // tests/root-neutral.test.ts y se vigila el resto de la página.

    const controlled = [

      controller?.address,

      controller?.email,

      controller?.phone,

      `+${getClinicConfig(CLINIC).whatsapp}`,

    ].filter((value): value is string => Boolean(value));

    const withoutData = controlled.reduce(

      (text, value) => text.split(value).join(""),

      servedHomeText(),

    );

    expect(treatmentHits(rootPageCopyFor(CLINIC).h1)).toEqual([]);

    expect(treatmentHits(withoutData)).toEqual([]);

  });

});

describe("lahera-dental · /privacidad (T5)", () => {

  it("resuelve el responsable de Laheradental con su NAP verificado", () => {

    expect(controller).toEqual({

      name: "Clínica Laheradental",

      address: "Avgda. Bolero de Carlet, 1 · Piso 1, Pta 2 · 46240 Carlet (Valencia)",

      phone: "619 181 532",

      email: "laheradental@gmail.com",

    });

    // La página toma el responsable del mapa; sin entrada caería al texto

    // genérico y no publicaría ni dirección ni teléfono.

    expect(privacyPage).toContain("PRIVACY_CONTROLLERS[clinic]");

    expect(PRIVACY_CONTROLLERS[CLINIC]?.name).not.toBe(

      "La clínica dental titular de este sitio web",

    );

  });

  it("no filtra el responsable, la dirección ni el contacto de otra clínica", () => {

    for (const value of FOREIGN_DATA) {

      expect(privacyPage, value).not.toContain(value);

    }

    for (const clinic of OTHER_CLINICS) {

      expect(privacyPage, clinic).not.toContain(PRIVACY_CONTROLLERS[clinic].name);

    }

  });

});

