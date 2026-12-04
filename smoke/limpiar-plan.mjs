/**
 * Lógica determinista de `npm run smoke:limpiar`, sin red y sin Google.
 *
 * Vive aparte para poder probarla con vitest: la cabecera se localiza por
 * NOMBRE, no por posición fija, y sólo se borra una fila cuando se cumplen las
 * DOS condiciones (el nombre empieza por SMOKE **y** el teléfono es el pedido).
 * Todo lo que no cumple las dos se informa y se deja intacto.
 */

/** Prefijo que marca una fila como alta de prueba del smoke. */
export const PREFIJO_PRUEBA = "SMOKE";

/** Mayúsculas y sin tildes: una cabecera «Teléfono» y «TELEFONO» son la misma. */
export function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

/** Sólo dígitos de un teléfono (para comparar 600 11 12 22 con 600111222). */
export function soloDigitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

/**
 * Columnas de la cabecera VIVA de la hoja, por nombre.
 *
 * Devuelve los índices 0-based y la lista de las que faltan: nunca una posición
 * fija, porque una columna nueva en medio movería todo.
 */
export function columnasDeCabecera(cabecera) {
  const celdas = (cabecera ?? []).map(normalizar);
  const buscar = (...nombres) => {
    for (const nombre of nombres) {
      const indice = celdas.indexOf(nombre);
      if (indice !== -1) return indice;
    }
    return -1;
  };
  const columnas = {
    nombre: buscar("NOMBRE"),
    // Las pestañas de KP llaman «MOVIL» a la columna del teléfono: se aceptan las
    // dos cabeceras reales, nunca una posición fija.
    telefono: buscar("TELEFONO", "MOVIL", "TELEFONO DE CONTACTO", "MOVIL DE CONTACTO"),
    fecha: buscar("FECHA", "FECHA ENTRADA", "FECHA DE ALTA", "FECHA ALTA"),
  };
  const faltan = [];
  if (columnas.nombre === -1) faltan.push("NOMBRE");
  if (columnas.telefono === -1) faltan.push("TELEFONO");
  return { columnas, faltan, celdas };
}

/**
 * Separa las filas de prueba (se borran) de las que sólo se parecen (se
 * informan y no se tocan).
 *
 * `telefono` es el filtro pedido en la línea de comandos; vacío significa «el
 * de cualquier corrida del smoke», y entonces la condición del teléfono es que
 * exista uno con al menos 6 dígitos (una fila sin teléfono no es un alta del
 * smoke y no se borra nunca).
 */
export function filasDePrueba(filas, { columnas, telefono = "" } = {}) {
  const filtro = soloDigitos(telefono);
  const objetivo = filtro ? filtro.slice(-9) : "";
  const borrar = [];
  const ignoradas = [];
  const valor = (fila, indice) => (indice >= 0 ? String(fila?.[indice] ?? "").trim() : "");

  for (let indice = 1; indice < (filas?.length ?? 0); indice += 1) {
    const fila = filas[indice] ?? [];
    const nombre = valor(fila, columnas.nombre);
    const telefonoFila = valor(fila, columnas.telefono);
    const fecha = valor(fila, columnas.fecha);
    const digitos = soloDigitos(telefonoFila);
    const empiezaPorSmoke = normalizar(nombre).startsWith(PREFIJO_PRUEBA);
    const coincideTelefono = objetivo ? digitos.slice(-9) === objetivo : digitos.length >= 6;
    if (empiezaPorSmoke && coincideTelefono) {
      borrar.push({ numeroFila: indice + 1, nombre, telefono: telefonoFila, fecha });
      continue;
    }
    if (empiezaPorSmoke && objetivo) {
      ignoradas.push({
        numeroFila: indice + 1,
        nombre,
        telefono: telefonoFila,
        motivo: `el teléfono ${telefonoFila || "(vacío)"} no es el pedido (${telefono})`,
      });
    } else if (empiezaPorSmoke) {
      ignoradas.push({
        numeroFila: indice + 1,
        nombre,
        telefono: telefonoFila,
        motivo: "la fila no tiene un teléfono con el que identificarla",
      });
    } else if (objetivo && coincideTelefono) {
      ignoradas.push({
        numeroFila: indice + 1,
        nombre: nombre || "(sin nombre)",
        telefono: telefonoFila,
        motivo: `el nombre no empieza por ${PREFIJO_PRUEBA}`,
      });
    }
  }
  return { borrar, ignoradas };
}

/**
 * Rangos `deleteDimension` de una vez, en orden descendente.
 *
 * Se borra de abajo arriba para que los índices de las filas anteriores sigan
 * siendo válidos, y las filas contiguas se agrupan en un solo rango. `startIndex`
 * es 0-based y sin contar la cabecera: la fila N de la hoja empieza en N-1.
 */
export function rangosDescendentes(filas) {
  const ordenadas = [...(filas ?? [])].sort((a, b) => b.numeroFila - a.numeroFila);
  const rangos = [];
  for (const { numeroFila } of ordenadas) {
    const inicio = numeroFila - 1;
    const ultimo = rangos[rangos.length - 1];
    if (ultimo && ultimo.startIndex === inicio + 1) {
      ultimo.startIndex = inicio;
      continue;
    }
    rangos.push({ startIndex: inicio, endIndex: inicio + 1 });
  }
  return rangos;
}

/**
 * Hojas que se limpian y filtro de teléfono, a partir de los argumentos.
 *
 *   npm run smoke:limpiar                      todas las hojas declaradas
 *   npm run smoke:limpiar -- kp-dental         una clínica
 *   npm run smoke:limpiar -- --telefono=600111222
 */
export function seleccionarHojas(landings, argv = []) {
  const errores = [];
  const filtros = [];
  let telefono = "";

  for (const token of argv) {
    if (token.startsWith("--telefono=")) {
      const crudo = token.slice("--telefono=".length).trim();
      const digitos = soloDigitos(crudo);
      if (digitos.length < 6 || digitos.length > 15) {
        errores.push(`--telefono inválido: ${crudo || "(vacío)"} (se esperan entre 6 y 15 dígitos)`);
        continue;
      }
      telefono = crudo;
      continue;
    }
    if (token.startsWith("-")) {
      errores.push(`argumento desconocido: ${token} (formas: --telefono=…, <clave o clínica>)`);
      continue;
    }
    filtros.push(token);
  }

  const claves = landings.map((landing) => landing.clave).join(", ");
  for (const filtro of filtros) {
    if (!landings.some((landing) => landing.clave === filtro || landing.clinica === filtro)) {
      errores.push(`landing desconocida: ${filtro} (claves: ${claves})`);
    }
  }

  const hojas = [];
  const vistas = new Set();
  for (const landing of landings) {
    const nombrada = filtros.includes(landing.clave) || filtros.includes(landing.clinica);
    if (filtros.length > 0 && !nombrada) continue;
    const llave = `${landing.hoja.id}::${landing.hoja.tab}`;
    if (vistas.has(llave)) continue;
    vistas.add(llave);
    hojas.push({ ...landing.hoja, clave: landing.clave });
  }

  return { hojas, telefono, errores };
}
