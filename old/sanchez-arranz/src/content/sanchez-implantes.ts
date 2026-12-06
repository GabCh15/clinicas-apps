// Content map familia implantes Sánchez-Arranz (sanchez-arranz-lote PR2).
// Copy fiel a los exports WP (_migrar/sanchez1 + _migrar/sanchez2).
// Solo H1 / heroSub / oferta / submit / waPrefill / consent varían por slug;
// la estructura la renderiza `src/layouts/ImplantesSanchezLayout.astro`.

export type ImplanteVariant = "agosto" | "a1" | "a2" | "a3" | "a4";

export const IMPLANTE_VARIANTS: readonly ImplanteVariant[] = [
  "agosto",
  "a1",
  "a2",
  "a3",
  "a4",
] as const;

export type ImplanteSection =
  | { kind: "offer"; title: string; items: string[]; cta: string }
  | { kind: "bullets3"; items: string[] }
  | { kind: "trust"; title: string; body: string; bullets: string[] }
  | { kind: "problem"; title: string; intro: string; bullets: string[]; close: string }
  | { kind: "reviews"; title: string; quotes: string[] }
  | { kind: "doctor"; title: string; body: string[] }
  | { kind: "invite"; title: string; body: string }
  | { kind: "closing"; title: string; body: string[]; cta: string }
  | { kind: "acid"; title: string; lead: string; items: string[]; highlight: string; cta: string }
  | { kind: "numbered"; title: string; lead: string; items: string[]; cta: string }
  | { kind: "soft"; title: string; body: string[]; cta: string };

export interface ImplanteFormConfig {
  submit: string;
  consent: string;
  /** hijo SIEMPRE false en familia implantes (campo solo infantil). */
  hijo: boolean;
  horario: boolean;
  /** selector comercial cerrado (RGPD). Sustituye cualquier textarea libre previo. */
  motivo: boolean;
  /** @deprecated RGPD: no usar textareas libres. Mantener solo por compatibilidad. */
  situacion?: boolean;
  /** @deprecated RGPD: no usar textareas libres. Mantener solo por compatibilidad. */
  consulta?: boolean;
  /** documento SOLO agosto (form CF7 494). */
  documento: boolean;
}

export interface ImplanteCopy {
  slug: string;
  title: string;
  description: string;
  eyebrow: string;
  h1: string;
  heroSub: string;
  /** Texto de la barra superior navy fina (fiel a .eyebrow-strip WP). */
  oferta: string;
  /** Placeholder del campo nombre (fiel a CF7 WP por slug). */
  nombrePlaceholder: string;
  waPrefill: string;
  form: ImplanteFormConfig;
  consent: string;
  submit: string;
  sections: ImplanteSection[];
}

const WA_BASE = "https://wa.me/34683265008?text=";

const CONSENT_VISITA =
  "Acepto la política de privacidad y quiero que se comuniquen conmigo para reservar una visita en Clínica Dental Sanchez Arranz en Burgos.";

const REVIEWS_SHARED = [
  "Llevo solamente un mes yendo a arreglar la boca y cada vez estoy más seguro de que he escogido la mejor clínica dental de Burgos. Estoy haciendo un tratamiento a largo plazo con implantes y todo va sobre ruedas. Poco a poco veo una progresión real, mejora el ánimo, vuelve la calidad de vida y vuelve la sonrisa.",
  "Muy satisfecho con el tratamiento de ortodoncia. Desde el primer día recibí un trato profesional y cercano, explicándome todo el proceso y resolviendo cualquier duda. El resultado ha sido excelente y durante todo el tratamiento me he sentido en buenas manos.",
  "Nuestra experiencia con esta clínica ha sido excelente desde el primer momento. Buscan siempre soluciones conservadoras y realistas, explicándolo todo con claridad y sin intentar vender tratamientos innecesarios. El trato es cercano y muy profesional.",
  "Atención y servicio impecable. Tratamientos totalmente personalizados y siempre informados de las opciones y posibilidades de solución. Facilidades de pago y atención cercana al paciente. Muy recomendable.",
  "Tuve que venir por una emergencia y siendo mi primera vez aquí me atendieron súper bien y muy rápido. Me dieron una explicación muy clara y un plan de tratamiento acorde a mis necesidades. Me sentí muy cómoda y con mucha confianza.",
  "La atención fue excelente desde el primer momento: el equipo escuchó mis necesidades, explicó cada paso con claridad y me hizo sentir muy cómodo durante todo el tratamiento. Instalaciones modernas, personal amable y resultados muy buenos.",
];

export const SANCHEZ_IMPLANTES_COPY: Record<ImplanteVariant, ImplanteCopy> = {
  agosto: {
    slug: "implantes",
    title: "Implantes agosto — Clínica Dental Sanchez Arranz",
    description:
      "¿Cuánto tiempo más vas a seguir adaptando tu vida al estado de tus dientes? Cuéntanos tu caso y descubre qué opciones tienes para recuperar dientes fijos.",
    eyebrow: "Clínica Sánchez Arranz · Burgos",
    h1: "¿Cuánto tiempo más vas a seguir adaptando tu vida al estado de tus dientes?",
    heroSub: "Cuéntanos tu caso y descubre qué opciones tienes para recuperar dientes fijos.",
    oferta: "Cuéntanos tu caso y descubre qué opciones tienes para recuperar dientes fijos.",
    nombrePlaceholder: "Nombre completo",
    waPrefill: `${WA_BASE}Hola%2C%20os%20he%20visto%20y%20quiero%20contar%20mi%20caso%20sobre%20implantes.`,
    form: {
      submit: "QUIERO VISITAROS",
      consent:
        "Acepto la política de privacidad y quiero que se comuniquen conmigo para agendar una Revisión Gratuita en Clínica Dental Sanchez Arranz en Burgos.",
      hijo: false,
      horario: true,
      motivo: true,
      documento: true,
    },
    consent:
      "Acepto la política de privacidad y quiero que se comuniquen conmigo para agendar una Revisión Gratuita en Clínica Dental Sanchez Arranz en Burgos.",
    submit: "QUIERO VISITAROS",
    sections: [
      // Fiel post 495: sin tarjeta oferta — tras el form hero va directo el checklist.
      {
        kind: "acid",
        title: "Puede que ya te hayas acostumbrado.",
        lead: "A veces el problema no es solo la boca. Es todo lo que has ido cambiando para adaptarte a ella.",
        items: [
          "A comer con más cuidado.",
          "A evitar algunos alimentos.",
          "A masticar de un solo lado.",
          "A sonreír menos.",
          "A pensar demasiado en tu boca.",
        ],
        highlight: "Pero acostumbrarte no significa que tengas que seguir así.",
        cta: "QUIERO CONTAR MI CASO",
      },
      {
        kind: "numbered",
        title: "Primero queremos saber qué necesitas",
        lead: "No todas las personas necesitan el mismo tratamiento. Antes de hablar de implantes, lo importante es valorar bien tu situación.",
        items: [
          "Qué dientes faltan",
          "Qué piezas pueden conservarse",
          "Cómo están tus encías",
          "Cuánto hueso tienes",
          "Qué opciones tienes",
          "Qué solución puede darte más estabilidad",
        ],
        cta: "QUIERO VALORAR MI CASO",
      },
      {
        kind: "soft",
        title: "¿Llevas tiempo posponiéndolo?",
        body: [
          "Es normal. Muchas personas pasan años pensando “ya iré”, “seguro que mi caso es complicado” o “ahora no es buen momento”.",
          "Lo importante no es cuánto tiempo has esperado. Lo importante es saber qué posibilidades tienes a partir de ahora.",
        ],
        cta: "QUIERO SABER MIS OPCIONES",
      },
      {
        kind: "closing",
        title: "Recuperar tus dientes puede cambiar cosas muy simples",
        body: [
          "Comer con más tranquilidad. Sonreír sin pensar tanto. Hablar con más seguridad. Y sentir que tu boca vuelve a acompañar tu vida, en lugar de limitarla.",
          "El primer paso es muy sencillo: valorar tu caso y explicarte qué opciones tienes.",
        ],
        cta: "QUIERO QUE ME LLAMEN",
      },
    ],
  },
  a1: {
    slug: "lp-a1-no-esperes-a-que-empeore",
    title: "LP A1 – No esperes a que empeore – Clínica Dental Sanchez Arranz",
    description:
      "¿Te falta una pieza dental? No dejes que el problema crezca en silencio. Valoración gratuita en Clínica Sánchez Arranz, Burgos.",
    eyebrow: "Clínica Sánchez Arranz · C/ Progreso, 10 · Burgos",
    h1: "Perder un diente no duele... pero el problema no se detiene.",
    heroSub:
      "Cada mes que pasa sin reponerlo, se pierde más hueso y los dientes vecinos se mueven. Cuanto antes lo revisemos, más sencilla (y económica) es la solución.",
    oferta: "¿Te falta una pieza dental? No dejes que el problema crezca en silencio.",
    nombrePlaceholder: "Nombre completo",
    waPrefill: `${WA_BASE}Hola%2C%20os%20he%20visto%20y%20quiero%20una%20valoraci%C3%B3n%20sobre%20una%20pieza%20dental%20que%20me%20falta.`,
    form: { submit: "PEDIR MI VALORACIÓN GRATUITA", consent: CONSENT_VISITA, hijo: false, horario: true, motivo: true, documento: false },
    consent: CONSENT_VISITA,
    submit: "PEDIR MI VALORACIÓN GRATUITA",
    sections: [
      {
        kind: "offer",
        title: "Qué te llevas en tu primera visita, sin coste",
        items: [
          "Valoración completa con la Dra. Olga Sánchez Arranz",
          "Radiografía diagnóstica incluida",
          "Escaneo 3D de tu boca para ver exactamente qué está pasando",
          "Plan de tratamiento claro, sin letra pequeña",
        ],
        cta: "Quiero mi valoración gratuita",
      },
      {
        kind: "bullets3",
        items: [
          "Un primer diagnóstico real para entender en qué punto estás.",
          "Una conversación clara sobre opciones, tiempos y siguientes pasos.",
          "La tranquilidad de saber qué se puede hacer antes de que el problema avance.",
        ],
      },
      {
        kind: "trust",
        title: "24 años cuidando las sonrisas de Burgos",
        body: "Generaciones enteras de familias burgalesas han confiado en nosotros. No somos una clínica que acaba de llegar: conocemos a nuestros pacientes, y muchos de ellos ya han traído a sus hijos o a sus padres.",
        bullets: [
          "Más de dos décadas de experiencia en implantología en Burgos",
          "Miles de pacientes tratados en la ciudad",
          "Tecnología de última generación combinada con trato cercano y de confianza",
        ],
      },
      {
        kind: "problem",
        title: "Esto es lo que le pasa a la mayoría de pacientes que posponen la solución",
        intro: "Muchos pacientes llegan pensando que, si no duele, no hay prisa. Pero esto es justo lo que ocurre por debajo, sin avisar:",
        bullets: [
          "El hueco donde falta el diente empieza a perder hueso",
          "Los dientes de al lado se desplazan poco a poco para ocupar ese espacio",
          "La mordida cambia, y el resto de dientes trabajan de más: más desgaste, más riesgo de fracturas",
          "Cuanto más se aplaza, más complejo (y más caro) se vuelve el tratamiento",
        ],
        close: "Tu boca no espera, pero tú sí puedes adelantarte.",
      },
      { kind: "reviews", title: "Pacientes de Burgos que decidieron no esperar más", quotes: REVIEWS_SHARED },
      {
        kind: "doctor",
        title: "Conoce a la Dra. Olga Sánchez Arranz",
        body: [
          "Especialista en implantología y estética dental, con casi 8.000 pacientes tratados en su consulta de Burgos. Su trabajo se centra en devolver la función de los dientes y la seguridad en la imagen personal de cada paciente.",
          "En Clínica Sánchez Arranz combinamos tecnología 3D con un equipo humano volcado en acompañarte durante todo el proceso, explicándote en cada paso qué vemos y qué se puede hacer, sin sorpresas de última hora.",
        ],
      },
      {
        kind: "closing",
        title: "El mejor momento para revisarlo era ayer. El segundo mejor, es hoy.",
        body: ["Pide tu valoración gratuita: sin compromiso, con diagnóstico real y un plan claro para saber exactamente en qué punto estás."],
        cta: "PEDIR MI VALORACIÓN GRATUITA",
      },
    ],
  },
  a2: {
    slug: "lp-a2-vuelve-a-sonreir",
    title: "LP A2 – Vuelve a sonreir – Clínica Dental Sanchez Arranz",
    description:
      "Un equipo especialista que te acompaña en cada paso. Reserva tu cita gratuita en Clínica Sánchez Arranz, Burgos.",
    eyebrow: "Clínica Sánchez Arranz · C/ Progreso, 10 · Burgos",
    h1: "No estarás solo en este proceso",
    heroSub:
      "Ya sea que hayas perdido un diente por fractura, caries o cualquier otra causa, en Clínica Sánchez Arranz te acompañamos con tecnología de última generación y un equipo altamente cualificado desde la primera visita hasta el resultado final.",
    oferta: "Un equipo especialista que te acompaña en cada paso.",
    nombrePlaceholder: "Nombre completo",
    waPrefill: `${WA_BASE}Hola%2C%20os%20he%20visto%20y%20me%20gustar%C3%ADa%20pedir%20una%20visita%20para%20volver%20a%20sonre%C3%ADr%20con%20seguridad.`,
    form: { submit: "PEDIR MI VALORACIÓN GRATUITA", consent: CONSENT_VISITA, hijo: false, horario: true, motivo: true, documento: false },
    consent: CONSENT_VISITA,
    submit: "PEDIR MI VALORACIÓN GRATUITA",
    sections: [
      {
        kind: "offer",
        title: "Qué te llevas en tu primera visita, sin coste",
        items: [
          "Valoración con la Dra. Olga Sánchez Arranz",
          "Radiografía diagnóstica incluida",
          "Un plan de acompañamiento claro para todo el tratamiento",
        ],
        cta: "Quiero hablar con la clínica",
      },
      {
        kind: "bullets3",
        items: [
          "Un equipo pendiente de ti desde la primera valoración.",
          "Explicaciones claras y tecnología para saber qué hacer sin improvisar.",
          "La tranquilidad de sentirte acompañado en cada paso.",
        ],
      },
      {
        kind: "trust",
        title: "24 años de experiencia, generaciones de confianza en Burgos",
        body: "Familias enteras de Burgos han pasado por nuestra clínica a lo largo de los años. Contamos con un equipo altamente cualificado y con tecnología de última generación, pero por encima de eso, con calidad humana para acompañarte durante todo el proceso.",
        bullets: [],
      },
      {
        kind: "problem",
        title: "Lo que le pasa a quien no repone un diente a tiempo",
        intro: "La falta de una pieza dental afecta a cómo te ves, cómo sonríes y cómo masticas. Muchos pacientes llegan pensando que no tiene solución o posponiéndolo por miedo. La realidad es que sí tiene solución, y cuanto antes se valore, más sencillo es el proceso.",
        bullets: [],
        close: "",
      },
      { kind: "reviews", title: "Lo que dicen quienes ya confiaron en nuestro equipo", quotes: REVIEWS_SHARED },
      {
        kind: "doctor",
        title: "Conoce a la Dra. Olga Sánchez Arranz y a su equipo",
        body: [
          "Especialista en implantología dental y estética, con casi 8.000 pacientes tratados en Burgos. Junto a su equipo, quiere devolverte la función de tus dientes y la seguridad de tu imagen personal, acompañándote de principio a fin, con calidad humana y tecnología de última generación.",
        ],
      },
      {
        kind: "invite",
        title: "Una invitación personal de la doctora",
        body: "Sabemos que dar este paso puede imponerte respeto. Por eso, antes de decidir nada, queremos escucharte, estudiar tu caso contigo y explicarte con calma qué opciones tienes para que te sientas acompañado desde el primer momento.",
      },
      {
        kind: "closing",
        title: "Te esperamos, y te acompañamos en cada paso",
        body: ["Pincha aquí abajo y reserva tu cita gratuita en Clínica Sánchez Arranz, aquí en Burgos."],
        cta: "PEDIR MI VALORACIÓN GRATUITA",
      },
    ],
  },
  a3: {
    slug: "lp-a3-solucion-rapida",
    title: "LP A3 – Solución rápida – Clínica Dental Sanchez Arranz",
    description:
      "Implantes dentales en un solo día, con opciones de pago a tu medida. Reserva tu consulta gratuita en Clínica Sánchez Arranz, Burgos.",
    eyebrow: "Clínica Sánchez Arranz · C/ Progreso, 10 · Burgos",
    h1: "Recupera tu sonrisa sin meses de espera",
    heroSub:
      "Gracias a la tecnología de última generación, en Clínica Sánchez Arranz colocamos implantes dentales en un solo día, con resultados naturales, acompañamiento durante todo el proceso y financiación personalizada.",
    oferta: "Implantes dentales en un solo día, con opciones de pago a tu medida.",
    nombrePlaceholder: "Nombre y apellido",
    waPrefill: `${WA_BASE}Hola%2C%20os%20he%20visto%20y%20quiero%20una%20consulta%20sobre%20implantes%20en%20un%20solo%20d%C3%ADa.`,
    form: { submit: "RESERVAR MI VISITA GRATUITA", consent: CONSENT_VISITA, hijo: false, horario: true, motivo: true, documento: false },
    consent: CONSENT_VISITA,
    submit: "RESERVAR MI VISITA GRATUITA",
    sections: [
      {
        kind: "offer",
        title: "Qué te llevas en tu primera visita, sin coste",
        items: [
          "Valoración completa con la Dra. Olga Sánchez Arranz",
          "Radiografía diagnóstica incluida",
          "Escaneo 3D de tu boca (estudio de implantología)",
          "Opciones de pago adaptadas a tus necesidades",
        ],
        cta: "Reservar mi cita gratuita",
      },
      {
        kind: "bullets3",
        items: [
          "Un estudio real para saber si tu caso puede resolverse desde el primer día.",
          "Tecnología 3D para planificar con precisión y sin improvisar.",
          "Opciones de pago adaptadas a tus necesidades.",
        ],
      },
      {
        kind: "trust",
        title: "24 años en Burgos, a la vanguardia en implantología",
        body: "Generaciones de familias burgalesas confían en nuestra clínica desde hace más de dos décadas. Hoy contamos con tecnología 3D y protocolos que permiten colocar implantes fijos desde el primer día, sin esperas largas ni meses de tratamiento previo.",
        bullets: [],
      },
      {
        kind: "problem",
        title: "Lo que le ocurre a quien pierde un diente y no actúa a tiempo",
        intro: "",
        bullets: [
          "Se pierde hueso en la zona donde faltaba el diente",
          "Los dientes vecinos se desplazan para ocupar ese hueco",
          "Con el tiempo, el rostro puede adelantarse y envejecer más rápido por la pérdida ósea",
          "Muchos pacientes llegan tarde por miedo o por desconocimiento, no por falta de ganas",
        ],
        close: "La buena noticia: con la tecnología actual, el implante se coloca sin que apenas lo notes, con recuperación inmediata y resultados 100% naturales.",
      },
      { kind: "reviews", title: "Pacientes que ya recuperaron su sonrisa en un solo día", quotes: REVIEWS_SHARED },
      {
        kind: "doctor",
        title: "Conoce a la Dra. Olga Sánchez Arranz",
        body: [
          "Especialista en implantología y estética dental, con casi 8.000 pacientes tratados en Burgos. Todo tratamiento empieza con un estudio personalizado: valoración completa, pruebas diagnósticas y un plan claro antes de dar cualquier paso.",
          "Contamos con especialistas en todas las áreas de la odontología para lograr resultados naturales, y con opciones de pago adaptadas a tus necesidades para que costear tu tratamiento nunca sea un obstáculo.",
        ],
      },
      {
        kind: "closing",
        title: "Tu solución puede empezar hoy, no en meses",
        body: ["Reserva tu consulta gratuita en Clínica Sánchez Arranz, aquí en Burgos. Estudio personalizado, sin dolor y con financiación a tu medida."],
        cta: "RESERVAR MI VISITA GRATUITA",
      },
    ],
  },
  a4: {
    slug: "lp-a4-especialista-que-acompana",
    title: "LP A4 – Especialista que acompaña – Clínica Dental Sanchez Arranz",
    description:
      "Un equipo especialista que te acompaña en cada paso. Habla con la clínica sobre tu caso en Clínica Sánchez Arranz, Burgos.",
    eyebrow: "Clínica Sánchez Arranz · C/ Progreso, 10 · Burgos",
    h1: "“Quiero ayudarte a recuperar tu sonrisa” — Dra. Olga Sánchez Arranz",
    heroSub:
      "Ya sea que hayas perdido un diente por fractura, caries o cualquier otra causa, en Clínica Sánchez Arranz te acompañamos, con tecnología de última generación y un equipo altamente cualificado, desde la primera visita hasta el resultado final.",
    oferta: "Un equipo especialista que te acompaña en cada paso.",
    nombrePlaceholder: "Nombre y apellido",
    waPrefill: `${WA_BASE}Hola%2C%20os%20he%20visto%20y%20quiero%20hablar%20con%20la%20cl%C3%ADnica%20sobre%20mi%20caso.`,
    form: { submit: "AGENDA TU VISITA", consent: CONSENT_VISITA, hijo: false, horario: true, motivo: true, documento: false },
    consent: CONSENT_VISITA,
    submit: "AGENDA TU VISITA",
    sections: [
      {
        kind: "offer",
        title: "Qué te llevas en tu primera visita, sin coste",
        items: [
          "Valoración con la Dra. Olga Sánchez Arranz",
          "Radiografía diagnóstica incluida",
          "Un plan de acompañamiento claro para todo el tratamiento",
        ],
        cta: "Quiero hablar con la clínica",
      },
      {
        kind: "bullets3",
        items: [
          "Un equipo pendiente de ti desde la primera valoración.",
          "Explicaciones claras y tecnología para saber qué hacer sin improvisar.",
          "La tranquilidad de sentirte acompañado en cada paso.",
        ],
      },
      {
        kind: "trust",
        title: "24 años de experiencia, generaciones de confianza en Burgos",
        body: "Familias enteras de Burgos han pasado por nuestra clínica a lo largo de los años. Contamos con un equipo altamente cualificado y con tecnología de última generación, pero por encima de eso, con calidad humana para acompañarte durante todo el proceso.",
        bullets: [],
      },
      {
        kind: "problem",
        title: "Lo que le pasa a quien no repone un diente a tiempo",
        intro: "La falta de una pieza dental afecta a cómo te ves, cómo sonríes y cómo masticas. Muchos pacientes llegan pensando que no tiene solución, o posponiéndolo por miedo. La realidad es que sí tiene solución, y cuanto antes se valore, más sencillo es el proceso.",
        bullets: [],
        close: "",
      },
      { kind: "reviews", title: "Lo que dicen quienes ya confiaron en nuestro equipo", quotes: REVIEWS_SHARED },
      {
        kind: "doctor",
        title: "Conoce a la Dra. Olga Sánchez Arranz y a su equipo",
        body: [
          "Especialista en implantología dental y estética, con casi 8.000 pacientes tratados en Burgos. Junto a su equipo, quiere devolverte la función de tus dientes y la seguridad de tu imagen personal, acompañándote de principio a fin, con calidad humana y tecnología de última generación.",
        ],
      },
      {
        kind: "invite",
        title: "Una invitación personal de la doctora",
        body: "Sabemos que dar este paso puede imponerte respeto. Por eso, antes de decidir nada, queremos escucharte, estudiar tu caso contigo y explicarte con calma qué opciones tienes para que te sientas acompañado desde el primer momento.",
      },
      {
        kind: "closing",
        title: "Te esperamos, y te acompañamos en cada paso",
        body: ["Pincha aquí abajo y reserva tu cita gratuita en Clínica Sánchez Arranz, aquí en Burgos."],
        cta: "AGENDA TU VISITA",
      },
    ],
  },
};
