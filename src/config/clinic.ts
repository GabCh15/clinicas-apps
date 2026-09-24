export interface ClinicConfig {
  clinic: string;
  pixelId: string;
  copy: { headline: string; cta: string };
  noindex: true;
}

const ALLOWED_CLINICS = ["goi", "fades"] as const;
export type AllowedClinic = (typeof ALLOWED_CLINICS)[number];

const PIXEL_IDS: Record<AllowedClinic, string> = {
  goi: process.env.PIXEL_ID_GOI ?? "PIXEL_GOI_PLACEHOLDER",
  fades: process.env.PIXEL_ID_FADES ?? "PIXEL_FADES_PLACEHOLDER",
};

export function isAllowedClinic(clinic: string): clinic is AllowedClinic {
  return (ALLOWED_CLINICS as readonly string[]).includes(clinic);
}

export function getClinicConfig(clinic: string): ClinicConfig {
  if (!isAllowedClinic(clinic)) throw new Error(`Unknown clinic: ${clinic}`);
  return {
    clinic,
    pixelId: PIXEL_IDS[clinic],
    copy: { headline: `${clinic} — implantes`, cta: "Pedir cita" },
    noindex: true,
  };
}
