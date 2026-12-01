export const LAHERA_QUESTIONS_PATH = "/preguntas";
const CONTACT_KEY = "lahera_impl_contact";

type Contact = {
  nombre: string;
  telefono: string;
  email: string;
  consent: boolean;
  hp: string;
  query: string;
  lead_id?: string;
};

export function readLaheraContact(): Contact | null {
  try {
    const contact = JSON.parse(sessionStorage.getItem(CONTACT_KEY) ?? "null") as Contact | null;
    return contact?.nombre && contact.telefono && contact.consent === true ? contact : null;
  } catch {
    return null;
  }
}

export function saveLaheraContact(contact: Contact): void {
  sessionStorage.setItem(CONTACT_KEY, JSON.stringify(contact));
}

export function clearLaheraContact(): void {
  sessionStorage.removeItem(CONTACT_KEY);
}
