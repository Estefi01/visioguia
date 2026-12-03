// VisioGuía - Lógica pura (sin DOM, sin red). Probada con node:test.

export const UMBRALES_POR_DEFECTO = Object.freeze({ precaucion: 150, peligro: 80 });
export const ZONAS = Object.freeze({
  LIBRE: 'LIBRE',
  PRECAUCION: 'PRECAUCION',
  PELIGRO: 'PELIGRO',
  SIN_DATO: 'SIN_DATO',
});

const GRAVEDAD = { SIN_DATO: -1, LIBRE: 0, PRECAUCION: 1, PELIGRO: 2 };

/** Valida umbrales: 0 < peligro < precaución <= 400. */
export function umbralesValidos(u) {
  return !!u && Number.isFinite(u.precaucion) && Number.isFinite(u.peligro) &&
    u.peligro > 0 && u.precaucion > u.peligro && u.precaucion <= 400;
}

/**
 * Clasifica una distancia (cm) en zona.
 * Mayor que precaución: LIBRE. Entre peligro y precaución (inclusive): PRECAUCION. Menor que peligro: PELIGRO.
 * Un valor negativo significa "sin eco" (nada cercano) y se trata como LIBRE.
 */
export function clasificarZona(cm, umbrales = UMBRALES_POR_DEFECTO) {
  if (cm === null || cm === undefined || typeof cm !== 'number' || Number.isNaN(cm)) return ZONAS.SIN_DATO;
  if (cm < 0) return ZONAS.LIBRE;
  if (cm > umbrales.precaucion) return ZONAS.LIBRE;
  if (cm >= umbrales.peligro) return ZONAS.PRECAUCION;
  return ZONAS.PELIGRO;
}

/** Devuelve la zona más crítica entre varias. */
export function zonaMasCritica(...zonas) {
  let mejor = ZONAS.SIN_DATO;
  for (const z of zonas) {
    if ((GRAVEDAD[z] ?? -1) > GRAVEDAD[mejor]) mejor = z;
  }
  return mejor;
}

/** Texto con la distancia en centímetros, redondeada. */
export function textoCentimetros(cm) {
  const n = Math.round(cm);
  return `${n} ${n === 1 ? 'centímetro' : 'centímetros'}`;
}

/**
 * Mensaje de voz según las zonas y distancias de ambos sensores.
 * El sensor alto detecta obstáculos elevados; el bajo, obstáculos frontales.
 */
export function mensajeVoz(zonaBajo, zonaAlto, dBajo, dAlto) {
  const gb = GRAVEDAD[zonaBajo] ?? -1;
  const ga = GRAVEDAD[zonaAlto] ?? -1;
  if (gb < 0 && ga < 0) return 'Sin datos del sensor';
  if (gb <= 0 && ga <= 0) return 'Camino libre';
  const alto = ga > gb || (ga === gb && ga > 0 && dAlto < dBajo);
  const zona = alto ? zonaAlto : zonaBajo;
  const d = alto ? dAlto : dBajo;
  const tipo = alto ? 'Obstáculo elevado' : 'Obstáculo al frente';
  const prefijo = zona === ZONAS.PELIGRO ? 'Peligro. ' : 'Precaución. ';
  return `${prefijo}${tipo} a ${textoCentimetros(d)}`;
}

/**
 * Patrón de vibración (ms, formato navigator.vibrate) según zona y nivel.
 * LIBRE devuelve un arreglo vacío (sin vibración).
 */
export function patronVibracion(zona, alto = false) {
  if (zona === ZONAS.PELIGRO) return alto ? [60, 60, 60, 60, 60, 60, 60] : [100, 100, 100, 100, 100];
  if (zona === ZONAS.PRECAUCION) return alto ? [80, 120, 80] : [200, 300];
  return [];
}

/**
 * Antirrebote del anuncio de voz.
 * Anuncia cuando cambia la zona (respetando un mínimo entre anuncios) o,
 * si se mantiene el PELIGRO, cada `intervaloPeligroMs`.
 * Devuelve { anunciar, estado } sin mutar el estado de entrada.
 */
export function evaluarAnuncio(estado, zona, ahora, opciones = {}) {
  const { minMs = 1500, intervaloPeligroMs = 5000 } = opciones;
  const previo = estado ?? { zona: null, ultimo: -Infinity };
  const cambio = previo.zona !== zona;
  const desde = ahora - previo.ultimo;
  let anunciar = false;
  if (zona === ZONAS.SIN_DATO) anunciar = false;
  else if (cambio) anunciar = desde >= minMs;
  else if (zona === ZONAS.PELIGRO) anunciar = desde >= intervaloPeligroMs;
  if (anunciar) return { anunciar: true, estado: { zona, ultimo: ahora } };
  // Si cambió de zona pero fue silenciado por el mínimo, se conserva la zona anterior
  // para reintentar en la siguiente lectura.
  return { anunciar: false, estado: { zona: previo.zona, ultimo: previo.ultimo } };
}

/** Error absoluto en cm. */
export function errorAbsoluto(real, medido) {
  return Math.abs(medido - real);
}

/** Error relativo en porcentaje respecto a la distancia real. Devuelve null si real <= 0. */
export function errorRelativo(real, medido) {
  if (!(real > 0)) return null;
  return (errorAbsoluto(real, medido) / real) * 100;
}

/** Estadísticas de latencia (ms). Con lista vacía devuelve ceros y n = 0. */
export function estadisticasLatencia(muestras) {
  const v = (muestras ?? []).filter((x) => Number.isFinite(x));
  if (v.length === 0) return { n: 0, promedio: 0, min: 0, max: 0 };
  const suma = v.reduce((a, b) => a + b, 0);
  return { n: v.length, promedio: suma / v.length, min: Math.min(...v), max: Math.max(...v) };
}

/** Tasa de entrega en porcentaje (recibidos / esperados x 100), limitada a 100. */
export function tasaEntrega(recibidos, esperados) {
  if (!(esperados > 0)) return 0;
  return Math.min(100, (recibidos / esperados) * 100);
}

/** Mensajes esperados en una ventana de `segundos` con un periodo en ms. */
export function mensajesEsperados(segundos, periodoMs = 300) {
  return Math.floor((segundos * 1000) / periodoMs);
}

/** Valida y normaliza una telemetría recibida. Devuelve null si no es utilizable. */
export function normalizarTelemetria(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const dBajo = num(obj.d_bajo);
  const dAlto = num(obj.d_alto);
  if (dBajo === null && dAlto === null) return null;
  return {
    seq: num(obj.seq) ?? 0,
    ts: num(obj.ts) ?? 0,
    dBajo,
    dAlto,
    rumbo: num(obj.rumbo),
    movimiento: !!obj.movimiento,
    rssi: num(obj.rssi),
    uptime: num(obj.uptime),
  };
}

/** Convierte un grado de rumbo a punto cardinal (8 direcciones). */
export function rumboACardinal(grados) {
  if (!Number.isFinite(grados)) return '-';
  const puntos = ['Norte', 'Noreste', 'Este', 'Sureste', 'Sur', 'Suroeste', 'Oeste', 'Noroeste'];
  const i = Math.round((((grados % 360) + 360) % 360) / 45) % 8;
  return puntos[i];
}

/** Escapa un valor para CSV. */
export function escaparCsv(valor) {
  const s = String(valor ?? '');
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Genera el texto CSV del registro de pruebas. */
export function pruebasACsv(pruebas) {
  const cab = ['codigo', 'tipo', 'fecha', 'detalle', 'resultado'];
  const filas = (pruebas ?? []).map((p) => [p.codigo, p.tipo, p.fecha, p.detalle, p.resultado].map(escaparCsv).join(','));
  return [cab.join(','), ...filas].join('\n');
}

/** Siguiente código de prueba por tipo, p. ej. PL-001. */
export function siguienteCodigo(prefijo, pruebas) {
  const usados = (pruebas ?? [])
    .map((p) => p.codigo)
    .filter((c) => typeof c === 'string' && c.startsWith(`${prefijo}-`))
    .map((c) => parseInt(c.slice(prefijo.length + 1), 10))
    .filter(Number.isFinite);
  const n = (usados.length ? Math.max(...usados) : 0) + 1;
  return `${prefijo}-${String(n).padStart(3, '0')}`;
}

/** Ubicación de prueba fija: Parque Principal de Facatativá. */
export const UBICACION_PRUEBA = Object.freeze({ lat: 4.8143, lon: -74.3546, precision: 15, nombre: 'Facatativá, Cundinamarca' });

/** Texto hablado para la ubicación. Si es de prueba y no hay dirección, usa el nombre de la ciudad. */
export function textoUbicacion(lat, lon, precisionM, direccion, esPrueba = false) {
  const p = Math.round(precisionM);
  let t = `Tu ubicación aproximada es latitud ${lat.toFixed(5)}, longitud ${lon.toFixed(5)}, con una precisión de ${p} ${p === 1 ? 'metro' : 'metros'}.`;
  if (direccion) t += ` Cerca de ${direccion}.`;
  else if (esPrueba) t += ` Cerca de ${UBICACION_PRUEBA.nombre}.`;
  return t;
}

/** Compara la zona esperada (por distancia real y umbrales) con la reportada por el dispositivo. */
export function compararZonas(distanciaReal, zonaReportada, umbrales = UMBRALES_POR_DEFECTO) {
  const esperada = clasificarZona(distanciaReal, umbrales);
  return { esperada, reportada: zonaReportada, correcta: esperada === zonaReportada };
}
