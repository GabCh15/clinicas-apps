import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveGoiTab, GOI_SHEET_TAB_ESTETICA } from "../functions/api/adapters/goi";
import { validateLead } from "../functions/api/_lib/validate";
import { isSlugAllowed } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("GOI /vecino", () => {
  it("publica una página exclusiva de GOI con el formulario de alineadores", () => {
    const page = read("src/pages/vecino.astro");

    expect(page).toContain('import FormLeadKp from "../components/FormLeadKp.astro"');
    expect(page).toContain('slug = "vecino"');
    expect(page).toContain('instanceId="goi-vecino"');
    expect(page).toContain('submitLabel="Quiero mi valoración"');
    expect(page).toContain('nameRequired={false}');
    expect(page).toContain('errorPrompt="Déjanos tu número y te llamamos"');
    expect(page).toContain("errorPhoneOnly");
    expect(page).toContain("Recupera la salud de tu boca y disfruta de tu familia y amigos, sin incomodidad para comer ni inseguridad en estas fiestas");
    expect(page).not.toContain("Estas fiestas vuelve a disfrutar");
    expect(page).toContain("Rellena tus datos y te llamaremos en las próximas horas");
    expect(page).toContain('class="-mt-2 mb-4 text-xl');
    expect(page).toContain('showEmail={false}');
    expect(page).toContain('bodyClass="min-h-screen bg-black');
    expect(page).toContain('bg-white px-5 py-5');
    expect(page).toContain("Clínica Dental Goi · Ciudad Real");
    expect(page).toContain("Calle Alamillo Alto 4, local 2");
    expect(page).toContain("<footer");
    expect(page).toContain('href="/privacidad"');
    expect(page).toContain('class="vecino-carousel');
    expect(page).toContain("@keyframes vecino-carousel");
    expect(page).toContain("object-fit: contain");
    expect(page).not.toContain('vecino-carousel-slide m-0 shrink-0 overflow-hidden');
    expect(page.match(/\/img\/goi-vecino\/[a-z-]+\.webp/g) ?? []).toHaveLength(4);
    expect(page).toContain("5 estrellas en Google, gracias a 321 personas que nos confían la salud de su sonrisa");
    expect(page).toContain('src="/img/goi-estetica/equipo-goi.webp"');
    expect(page).toContain("Patricia y Javier, doctores de Clínica Dental Goi");
    expect(page).toContain('text-[clamp(2.6rem,10vw,5.4rem)]');
    expect(page).toContain("reviews.slice(index * 5, index * 5 + 5)");
    expect(page).toContain("goi-vecino-reviews-${groupIndex + 1}");
    expect(page).toContain("https://wa.me/34687559836");
    expect(page).toContain("data-whatsapp-start");
    expect(page).toContain('class="mt-3 text-lg leading-relaxed text-[#eee9df] sm:text-xl"');
    expect(page).toContain('window.addEventListener("scroll", onScroll');
    expect(isSlugAllowed("goi", "vecino")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "vecino")).toBe(false);
  });

  it("acepta solo teléfono y mantiene la atribución propia de /vecino", () => {
    const result = validateLead({
      clinic: "goi",
      slug: "vecino",
      nombre: "",
      telefono: "600123123",
      email: "",
      consent: true,
      utms: {},
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.row.slug).toBe("vecino");
      expect(result.row.nombre).toBe("");
      expect(result.row.horario).toBeUndefined();
    }
  });

  it("envía la campaña a la misma cola de trabajo que alineadores", () => {
    expect(resolveGoiTab("vecino")).toBe(GOI_SHEET_TAB_ESTETICA);
  });
});
