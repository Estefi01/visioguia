import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clasificarZona, zonaMasCritica, mensajeVoz, patronVibracion, evaluarAnuncio,
  errorAbsoluto, errorRelativo, estadisticasLatencia, tasaEntrega, mensajesEsperados,
  umbralesValidos, textoCentimetros, normalizarTelemetria, rumboACardinal,
  escaparCsv, pruebasACsv, siguienteCodigo, textoUbicacion, ZONAS, UBICACION_PRUEBA, compararZonas,
} from '../docs/logic.js';

const U = { precaucion: 150, peligro: 80 };

// --- Clasificación de zonas ---
test('zona LIBRE por encima de 150 cm', () => assert.equal(clasificarZona(200, U), ZONAS.LIBRE));
test('borde 150 cm es PRECAUCION', () => assert.equal(clasificarZona(150, U), ZONAS.PRECAUCION));
test('150,1 cm es LIBRE', () => assert.equal(clasificarZona(150.1, U), ZONAS.LIBRE));
test('borde 80 cm es PRECAUCION', () => assert.equal(clasificarZona(80, U), ZONAS.PRECAUCION));
test('79,9 cm es PELIGRO', () => assert.equal(clasificarZona(79.9, U), ZONAS.PELIGRO));
test('0 cm es PELIGRO', () => assert.equal(clasificarZona(0, U), ZONAS.PELIGRO));
test('valor negativo (sin eco) es LIBRE', () => assert.equal(clasificarZona(-1, U), ZONAS.LIBRE));
test('null y NaN son SIN_DATO', () => {
  assert.equal(clasificarZona(null, U), ZONAS.SIN_DATO);
  assert.equal(clasificarZona(NaN, U), ZONAS.SIN_DATO);
});
test('umbrales personalizados', () => {
  const c = { precaucion: 100, peligro: 40 };
  assert.equal(clasificarZona(120, c), ZONAS.LIBRE);
  assert.equal(clasificarZona(60, c), ZONAS.PRECAUCION);
  assert.equal(clasificarZona(30, c), ZONAS.PELIGRO);
});
test('validación de umbrales', () => {
  assert.equal(umbralesValidos({ precaucion: 150, peligro: 80 }), true);
  assert.equal(umbralesValidos({ precaucion: 80, peligro: 150 }), false);
  assert.equal(umbralesValidos({ precaucion: 150, peligro: 0 }), false);
  assert.equal(umbralesValidos({ precaucion: 500, peligro: 80 }), false);
});
test('zona más crítica', () => {
  assert.equal(zonaMasCritica(ZONAS.LIBRE, ZONAS.PELIGRO), ZONAS.PELIGRO);
  assert.equal(zonaMasCritica(ZONAS.PRECAUCION, ZONAS.LIBRE), ZONAS.PRECAUCION);
  assert.equal(zonaMasCritica(ZONAS.SIN_DATO, ZONAS.SIN_DATO), ZONAS.SIN_DATO);
});

// --- Mensajes de voz ---
test('mensaje: camino libre', () => assert.equal(mensajeVoz('LIBRE', 'LIBRE', 300, 300), 'Camino libre'));
test('mensaje: sin datos', () => assert.equal(mensajeVoz('SIN_DATO', 'SIN_DATO', null, null), 'Sin datos del sensor'));
test('mensaje: obstáculo elevado en peligro', () =>
  assert.equal(mensajeVoz('LIBRE', 'PELIGRO', 300, 60), 'Peligro. Obstáculo elevado a 60 centímetros'));
test('mensaje: obstáculo frontal en precaución', () =>
  assert.equal(mensajeVoz('PRECAUCION', 'LIBRE', 120, 300), 'Precaución. Obstáculo al frente a 120 centímetros'));
test('mensaje: prioriza la zona más grave', () =>
  assert.match(mensajeVoz('PRECAUCION', 'PELIGRO', 100, 50), /^Peligro\. Obstáculo elevado/));
test('texto de centímetros singular y plural', () => {
  assert.equal(textoCentimetros(1), '1 centímetro');
  assert.equal(textoCentimetros(60.4), '60 centímetros');
});

// --- Vibración ---
test('vibración LIBRE vacía', () => assert.deepEqual(patronVibracion('LIBRE'), []));
test('vibración peligro es más densa que precaución', () => {
  assert.ok(patronVibracion('PELIGRO').length > patronVibracion('PRECAUCION').length);
});
test('vibración alto distinta de bajo', () => {
  assert.notDeepEqual(patronVibracion('PELIGRO', true), patronVibracion('PELIGRO', false));
  assert.notDeepEqual(patronVibracion('PRECAUCION', true), patronVibracion('PRECAUCION', false));
});

// --- Antirrebote ---
test('antirrebote: primer anuncio se emite', () => {
  const r = evaluarAnuncio(null, 'PELIGRO', 1000);
  assert.equal(r.anunciar, true);
  assert.equal(r.estado.zona, 'PELIGRO');
});
test('antirrebote: misma zona LIBRE no repite', () => {
  const e = { zona: 'LIBRE', ultimo: 1000 };
  assert.equal(evaluarAnuncio(e, 'LIBRE', 20000).anunciar, false);
});
test('antirrebote: PELIGRO sostenido repite cada intervalo', () => {
  const e = { zona: 'PELIGRO', ultimo: 1000 };
  assert.equal(evaluarAnuncio(e, 'PELIGRO', 3000).anunciar, false);
  assert.equal(evaluarAnuncio(e, 'PELIGRO', 6000).anunciar, true);
});
test('antirrebote: cambio de zona demasiado rápido se silencia', () => {
  const e = { zona: 'LIBRE', ultimo: 1000 };
  const r = evaluarAnuncio(e, 'PELIGRO', 1500);
  assert.equal(r.anunciar, false);
  assert.equal(r.estado.zona, 'LIBRE');
  assert.equal(evaluarAnuncio(r.estado, 'PELIGRO', 2600).anunciar, true);
});
test('antirrebote: no muta el estado de entrada', () => {
  const e = { zona: 'LIBRE', ultimo: 0 };
  evaluarAnuncio(e, 'PELIGRO', 5000);
  assert.deepEqual(e, { zona: 'LIBRE', ultimo: 0 });
});

// --- Errores de medida ---
test('error absoluto', () => {
  assert.equal(errorAbsoluto(100, 96), 4);
  assert.equal(errorAbsoluto(100, 103), 3);
});
test('error relativo', () => {
  assert.equal(errorRelativo(100, 96), 4);
  assert.equal(errorRelativo(50, 51), 2);
});
test('error relativo con distancia real inválida', () => {
  assert.equal(errorRelativo(0, 10), null);
  assert.equal(errorRelativo(-5, 10), null);
});

// --- Latencia y entrega ---
test('estadísticas de latencia', () => {
  const s = estadisticasLatencia([100, 200, 300]);
  assert.deepEqual(s, { n: 3, promedio: 200, min: 100, max: 300 });
});
test('estadísticas de latencia vacías o con valores inválidos', () => {
  assert.deepEqual(estadisticasLatencia([]), { n: 0, promedio: 0, min: 0, max: 0 });
  assert.equal(estadisticasLatencia([10, NaN, 30]).promedio, 20);
});
test('tasa de entrega', () => {
  assert.equal(tasaEntrega(90, 100), 90);
  assert.equal(tasaEntrega(0, 100), 0);
});
test('tasa de entrega limitada a 100 y con esperados 0', () => {
  assert.equal(tasaEntrega(110, 100), 100);
  assert.equal(tasaEntrega(5, 0), 0);
});
test('mensajes esperados en 10 s a 300 ms', () => assert.equal(mensajesEsperados(10, 300), 33));

// --- Utilidades ---
test('normalizar telemetría', () => {
  const t = normalizarTelemetria({ seq: 3, ts: 10, d_bajo: 50.5, d_alto: -1, rumbo: 90, movimiento: true });
  assert.equal(t.dBajo, 50.5);
  assert.equal(t.dAlto, -1);
  assert.equal(t.movimiento, true);
  assert.equal(normalizarTelemetria({ foo: 1 }), null);
  assert.equal(normalizarTelemetria(null), null);
});
test('rumbo a cardinal', () => {
  assert.equal(rumboACardinal(0), 'Norte');
  assert.equal(rumboACardinal(90), 'Este');
  assert.equal(rumboACardinal(359), 'Norte');
  assert.equal(rumboACardinal(-90), 'Oeste');
});
test('CSV escapa comas y comillas', () => {
  assert.equal(escaparCsv('a,b'), '"a,b"');
  assert.equal(escaparCsv('di "hola"'), '"di ""hola"""');
  const csv = pruebasACsv([{ codigo: 'PL-001', tipo: 'Latencia', fecha: '2026-12-01', detalle: 'n=5, prom=80', resultado: 'Aprobada' }]);
  assert.equal(csv.split('\n').length, 2);
  assert.match(csv, /"n=5, prom=80"/);
});
test('siguiente código de prueba', () => {
  assert.equal(siguienteCodigo('PL', []), 'PL-001');
  assert.equal(siguienteCodigo('PL', [{ codigo: 'PL-001' }, { codigo: 'PL-004' }, { codigo: 'PD-009' }]), 'PL-005');
});
test('ubicación de prueba sin dirección menciona Facatativá', () => {
  const t = textoUbicacion(UBICACION_PRUEBA.lat, UBICACION_PRUEBA.lon, 15, null, true);
  assert.match(t, /Facatativá, Cundinamarca/);
  assert.match(t, /4\.81430/);
  assert.doesNotMatch(textoUbicacion(4.8, -74.3, 5, null, false), /Facatativá/);
});
test('comparar zonas: correcta e incorrecta', () => {
  assert.equal(compararZonas(60, 'PELIGRO', U).correcta, true);
  const r = compararZonas(120, 'LIBRE', U);
  assert.equal(r.correcta, false);
  assert.equal(r.esperada, 'PRECAUCION');
});
test('texto de ubicación', () => {
  const t = textoUbicacion(4.81333, -74.3544, 12.4);
  assert.match(t, /precisión de 12 metros/);
  assert.match(textoUbicacion(4.8, -74.3, 5, 'Carrera 3'), /Cerca de Carrera 3\./);
});
