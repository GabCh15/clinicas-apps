/**
 * Salida legible del dry-run: la misma información que el JSON, en texto para
 * leer de un vistazo qué se crearía. No decide nada: sólo formatea el payload.
 */

const euros = (unidadesMenores) => `${(unidadesMenores / 100).toFixed(2).replace(".", ",")} €`;

/** De dónde sale cada trozo del nombre derivado (S17). */
function descripcionDelNombre(derivado) {
  return [
    `clínica ${derivado.clinica}`,
    derivado.conSede
      ? `sede ${derivado.sede}`
      : "sin sede en el nombre (la clínica tiene una sola)",
    `motivo ${derivado.motivo}`,
    `canal ${derivado.canal}`,
    `periodo ${derivado.periodo}`,
  ].join(" · ");
}

export function formatearTexto(payload, { plan, derivado } = {}) {
  const { campana, conjuntos } = payload;
  const lineas = [];

  lineas.push("Ejecutor en seco · no se llama a la API de Meta");
  lineas.push("");
  if (plan) lineas.push(`Plan: ${plan}`);
  lineas.push(
    `Cuenta: ${payload.cuenta} · clínica ${payload.clinica} · estructura ${payload.estructura}`,
  );
  lineas.push(`Sede: ${payload.sede} · de acá salen la geografía, la landing y el cierre del texto`);
  lineas.push("");
  lineas.push(`CAMPAÑA «${campana.nombre}»`);
  if (derivado) lineas.push(`  nombre derivado (S17): ${descripcionDelNombre(derivado)}`);
  lineas.push(`  objective: ${campana.objective}`);
  lineas.push(
    `  status: ${campana.status} · buying_type: ${campana.buying_type} · bid_strategy: ${campana.bid_strategy}`,
  );
  lineas.push(
    `  special_ad_categories: ${
      campana.special_ad_categories.length === 0
        ? "(ninguna)"
        : campana.special_ad_categories.join(", ")
    }`,
  );
  lineas.push(
    campana.daily_budget === undefined
      ? "  presupuesto: (ABO: va en cada conjunto)"
      : `  presupuesto: ${euros(campana.daily_budget)}/día (CBO: en la campaña)`,
  );

  conjuntos.forEach((conjunto, i) => {
    const { targeting } = conjunto;
    lineas.push("");
    lineas.push(`CONJUNTO ${i + 1} «${conjunto.nombre}»`);
    lineas.push(`  status: ${conjunto.status} · destination_type: ${conjunto.destination_type}`);
    lineas.push(
      `  optimization_goal: ${conjunto.optimization_goal} · billing_event: ${conjunto.billing_event}`,
    );
    if (conjunto.daily_budget !== undefined) {
      lineas.push(`  presupuesto: ${euros(conjunto.daily_budget)}/día`);
    }
    lineas.push("  targeting:");
    lineas.push(`    publisher_platforms: ${targeting.publisher_platforms.join(", ")}`);
    lineas.push(`    facebook_positions: ${targeting.facebook_positions.join(", ")}`);
    lineas.push(`    instagram_positions: ${targeting.instagram_positions.join(", ")}`);
    lineas.push(`    audience_network_positions: ${targeting.audience_network_positions.join(", ")}`);
    lineas.push(
      `    edad: ${targeting.age_min}-${targeting.age_max} · genders: ${targeting.genders.join(", ")}`,
    );
    for (const ubicacion of targeting.geo_locations.custom_locations ?? []) {
      lineas.push(
        `    geo_locations: radius: ${ubicacion.radius} km · ${ubicacion.latitude}, ${ubicacion.longitude} (${ubicacion.distance_unit})`,
      );
    }
    for (const ciudad of targeting.geo_locations.cities ?? []) {
      lineas.push(
        ciudad.radius === undefined
          ? `    geo_locations: municipio ${ciudad.name} (${ciudad.key}, ${ciudad.country}) · término municipal`
          : `    geo_locations: ciudad ${ciudad.name} (${ciudad.key}, ${ciudad.country}) · radio: ${ciudad.radius} mi (${ciudad.distance_unit})`,
      );
    }
    lineas.push(
      `  promoted_object: pixel ${conjunto.promoted_object.pixel_id} · custom_event_type: ${conjunto.promoted_object.custom_event_type}`,
    );
    if (conjunto.promoted_object.custom_event_str !== undefined) {
      lineas.push(`  promoted_object: custom_event_str: ${conjunto.promoted_object.custom_event_str}`);
    }
    lineas.push(`  promoted_object: smart_pse_enabled: ${conjunto.promoted_object.smart_pse_enabled}`);
    lineas.push(
      `  anuncios multianunciante: ${conjunto.anuncios?.[0]?.multi_advertiser_ads_opted_out ? "desactivado" : "activado"}`,
    );
    lineas.push(`  anuncios: ${conjunto.anuncios.length}`);
    conjunto.anuncios.forEach((anuncio, j) => {
      const { creative } = anuncio;
      lineas.push(`    ${j + 1} «${anuncio.nombre}»`);
      lineas.push(`       ángulo: ${anuncio.angulo} · sede: ${anuncio.sede}`);
      if (anuncio.imagen_hash !== undefined) {
        lineas.push(`       imagen: hash ${anuncio.imagen_hash} (ya subida en la cuenta)`);
      } else if (anuncio.imagen_archivo !== undefined) {
        lineas.push(`       imagen: archivo ${anuncio.imagen_archivo} (pendiente de subir con --execute)`);
      } else {
        lineas.push(
          anuncio.video_id !== undefined
            ? `       vídeo: ${anuncio.video} · video_id ${anuncio.video_id} (ya subido en la cuenta)`
            : `       vídeo: ${anuncio.video} · archivo ${anuncio.video_archivo} (pendiente de subir con --execute)`,
        );
      }
      lineas.push(
        `       creative: ${creative.destination_type} · ${creative.call_to_action_type} · página ${creative.page_id}`,
      );
      lineas.push(`       título: ${anuncio.titulo}`);
      const lineasTexto = String(anuncio.texto_principal).split(/\r?\n/);
      lineas.push(`       texto principal: ${lineasTexto[0]}`);
      for (const extra of lineasTexto.slice(1)) lineas.push(`       ${extra}`);
      lineas.push(`       link: ${creative.link}`);
      lineas.push(`       url_tags: ${creative.url_tags}`);
      lineas.push(
        `       formulario instantáneo: ${
          creative.instant_form ? "activado" : "desactivado"
        } · complementos: ${
          creative.browser_add_ons.length === 0
            ? "ninguno"
            : creative.browser_add_ons.join(", ")
        }`,
      );
    });
  });

  return lineas.join("\n");
}

const LISTA = {
  vídeo: "VÍDEO",
  campaña: "CAMPAÑA",
  conjunto: "CONJUNTO",
  creativo: "CREATIVO",
  anuncio: "ANUNCIO",
};

/**
 * Parte de una ejecución real: qué se creó (con sus ids) y dónde quedó el
 * comprobante. Es lo que se imprime cuando la API dijo que sí a todo.
 */
/**
 * Salida de `--preparar` (T10, S19): qué se bajó, qué se transcribió, qué quedó
 * subido y —explícitamente— qué falta. El ejecutor no inventa textos.
 */
export function formatearPreparacion({ rutaPlan, resultado }) {
  const { documento, transcripciones, subidos, faltanTextos } = resultado;
  const anuncios = documento.conjuntos.flatMap((conjunto) => conjunto.anuncios);
  const lineas = [];

  lineas.push("Preparación del plan · borrador");
  lineas.push("");
  lineas.push(`Plan: ${rutaPlan}`);
  lineas.push(
    `Clínica ${documento.clinica} · sede ${documento.sede} · estructura ${documento.estructura}${documento.canal ? ` · canal ${documento.canal}` : ""}`,
  );
  lineas.push("");
  lineas.push(`Vídeos (${anuncios.length})`);
  for (const anuncio of anuncios) {
    const id = anuncio.video_id !== undefined ? `video_id ${anuncio.video_id}` : `archivo ${anuncio.video_archivo}`;
    lineas.push(`  «${anuncio.video}» · ángulo ${anuncio.angulo} · ${id}`);
  }
  if (subidos.length > 0) {
    lineas.push("");
    lineas.push(`Subidos ahora a la cuenta: ${subidos.map((s) => `${s.video} → ${s.videoId}`).join(" · ")}`);
  }
  lineas.push("");
  lineas.push("Transcripciones");
  for (const ruta of transcripciones) lineas.push(`  ${ruta}`);

  lineas.push("");
  const sinTextos = documento.conjuntos
    .flatMap((conjunto) => conjunto.anuncios)
    .filter((anuncio) => !String(anuncio.titulo ?? "").trim() || !String(anuncio.texto_principal ?? "").trim());
  if (sinTextos.length === 0) {
    lineas.push("Textos: todos los anuncios tienen título y texto principal.");
  } else {
    lineas.push(
      `FALTAN LOS TEXTOS (S7/S8/S16): ${sinTextos.length} de ${anuncios.length} anuncio${
        anuncios.length === 1 ? "" : "s"
      } sin título o sin texto principal.`,
    );
    lineas.push("Los escribe el modelo leyendo cada transcripción: el ejecutor no los inventa.");
    for (const ruta of faltanTextos) lineas.push(`  ${ruta}`);
    lineas.push("El plan queda como borrador y todavía no valida: hasta tener los textos no se crea nada.");
  }
  lineas.push("");
  lineas.push(
    subidos.length === 0
      ? "En Meta no se creó nada: no hubo vídeos que subir."
      : "En Meta sólo se subieron los vídeos: ni campaña, ni conjuntos, ni anuncios.",
  );

  return lineas.join("\n");
}

/** Parte de una preparación que falló: el plan no se escribió y qué quedó en Meta. */
export function formatearFalloPreparacion({ rutaPlan, error }) {
  const lineas = [];
  lineas.push(`la preparación falló: ${error?.message ?? error}`);
  if (rutaPlan) lineas.push(`plan: ${rutaPlan}`);
  if (error?.paso) lineas.push(`paso: ${error.paso}`);
  lineas.push("");
  lineas.push("no se escribió el plan: queda exactamente como estaba.");
  const subidos = Array.isArray(error?.subidos) ? error.subidos : [];
  if (subidos.length > 0) {
    lineas.push("");
    lineas.push("Vídeos que sí quedaron en la cuenta (no se borran: son la subida):");
    for (const subido of subidos) lineas.push(`  «${subido.video}» → ${subido.videoId}`);
    lineas.push("Guardá esos ids: al reintentar, el anuncio con video_id no se vuelve a subir.");
  }
  return lineas.join("\n");
}

export function formatearEjecucion({ resultado, plan, payload, comprobante }) {
  const { creado } = resultado;
  const lineas = [];

  lineas.push("Ejecución real · lo creado en Meta quedó en PAUSED");
  lineas.push("");
  if (plan) lineas.push(`Plan: ${plan}`);
  if (payload) lineas.push(`Cuenta: ${payload.cuenta} · clínica ${payload.clinica}`);
  lineas.push("");

  for (const registro of creado) {
    lineas.push(`${LISTA[registro.tipo] ?? registro.tipo} «${registro.etiqueta}» → ${registro.id}`);
  }

  if (comprobante) {
    lineas.push("");
    lineas.push(`Comprobante: ${comprobante}`);
  }

  return lineas.join("\n");
}

/**
 * Parte de una ejecución que falló: qué se creó, qué se pudo deshacer y, si
 * algo quedó huérfano, el aviso grave con los ids para limpiarlo a mano (S12).
 */
export function formatearFallo({ resultado, plan }) {
  const { error, creado, borrado, fallos } = resultado;
  const lineas = [];

  lineas.push(`la ejecución falló: ${error?.message ?? error}`);
  if (plan) lineas.push(`plan: ${plan}`);
  lineas.push("");
  lineas.push(`se creó y se borró (en orden inverso): ${borrado.length} de ${creado.length}`);
  lineas.push("");
  for (const registro of borrado) {
    lineas.push(`  borrado · ${registro.tipo} ${registro.id} «${registro.etiqueta}»`);
  }
  lineas.push("");

  if (fallos.length === 0) {
    lineas.push("estado final: no quedó nada creado en la cuenta.");
    return lineas.join("\n");
  }

  lineas.push(
    `ERROR GRAVE: no se pudieron borrar ${fallos.length} objeto${fallos.length === 1 ? "" : "s"}.`,
  );
  lineas.push("Quedan huérfanos en la cuenta y hay que limpiarlos a mano:");
  for (const fallo of fallos) {
    lineas.push(`  ${fallo.tipo} ${fallo.id} «${fallo.etiqueta}»: ${fallo.mensaje}`);
  }
  return lineas.join("\n");
}
