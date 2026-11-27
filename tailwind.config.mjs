/** @type {import('tailwindcss').Config} */
export default {
  content: ["./src/**/*.{astro,html,js,jsx,ts,tsx}"],
  theme: {
    extend: {
      // Paleta del diseño de la landing de implantes de dentalara
      // (src/clinics/dentalara/implantes.astro). Son los únicos tokens de
      // color propios: el resto de la app sigue usando la escala por defecto.
      colors: {
        brand: {
          terracotta: "#a8432b",
          "terracotta-dark": "#8f3621",
          "terracotta-light": "#fbf1ee",
          charcoal: "#1e2224",
          slate: "#4b5358",
          lino: "#fdfcf9",
          arena: "#f4f1eb",
          "arena-dark": "#e9e4d9",
          salvia: "#4e6b5d",
          "salvia-light": "#edf3f0",
          whatsapp: "#25D366",
          "whatsapp-dark": "#1fa851",
        },
      },
      // Fuentes del diseño (las pide la landing en una sola hoja de Google
      // Fonts vía `fontsHref`). El resto del stack se conserva para que las
      // páginas que no cargan esas fuentes no cambien de tipografía.
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        serif: ['"Playfair Display"', "ui-serif", "Georgia", "Cambria", "Times New Roman", "Times", "serif"],
        // Titulares de la landing de implantes de Laheradental: el mismo
        // Jakarta que el resto, pero nombrado como lo pide el diseño aprobado.
        display: [
          '"Plus Jakarta Sans"',
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      boxShadow: {
        form: "0 25px 50px -12px rgba(4, 24, 26, 0.45)",
      },
    },
  },
  plugins: [],
};
