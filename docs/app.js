import {
  UMBRALES_POR_DEFECTO, ZONAS, UBICACION_PRUEBA, clasificarZona, zonaMasCritica, mensajeVoz,
  patronVibracion, evaluarAnuncio, errorAbsoluto, errorRelativo, estadisticasLatencia,
  tasaEntrega, mensajesEsperados, normalizarTelemetria, rumboACardinal, pruebasACsv,
  siguienteCodigo, textoUbicacion, umbralesValidos, compararZonas,
} from './logic.js';

const $ = (id) => document.getElementById(id);
const BROKER = 'wss://broker.hivemq.com:8884/mqtt';
const CLAVE_PRUEBAS = 'visioguia.pruebas';
const NOMBRE_ZONA = { LIBRE: 'LIBRE', PRECAUCION: 'PRECAUCIÓN', PELIGRO: 'PELIGRO', SIN_DATO: 'SIN DATOS' };
const CLASE_ZONA = { LIBRE: 'libre', PRECAUCION: 'precaucion', PELIGRO: 'peligro', SIN_DATO: 'sin-dato' };

const estado = {
  cliente: null, conectado: false, demo: false, demoTimer: null, id: 'vg-001',
  ultima: null,            // última telemetría normalizada
  ultimaCruda: null,       // zonas reportadas por el dispositivo
  umbrales: { ...UMBRALES_POR_DEFECTO },
  anuncio: null,
  ping: null,              // { pendientes: Map, rtts: [], resolver }
  recibidos: [],           // marcas de tiempo para prueba de comunicación
  mapa: null, marcador: null,
  pruebas: [],
};

/* ---------- Utilidades de interfaz ---------- */
function mensajeEstado(el, texto, tipo = '') {
  el.textContent = texto;
  el.className = `estado ${tipo}`.trim();
}
function t(id) { return `visioguia/${estado.id}/${id}`; }

function hablar(texto) {
  if (!$('chkVoz').checked || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(texto);
  const voces = window.speechSynthesis.getVoices();
  const v = voces.find((x) => x.lang === 'es-CO') || voces.find((x) => x.lang && x.lang.startsWith('es'));
  if (v) u.voice = v;
  u.lang = v ? v.lang : 'es-CO';
  window.speechSynthesis.speak(u);
}
function vibrar(patron) {
  if (!$('chkVibracion').checked || !('vibrate' in navigator) || !patron.length) return;
  navigator.vibrate(patron);
}

/* ---------- Telemetría ---------- */
function procesarTelemetria(obj) {
  const tel = normalizarTelemetria(obj);
  if (!tel) return;
  estado.recibidos.push({ t: Date.now(), seq: tel.seq });
  if (estado.recibidos.length > 2000) estado.recibidos.splice(0, 1000);
  estado.ultima = tel;
  const zB = typeof obj.zona_bajo === 'string' ? obj.zona_bajo : clasificarZona(tel.dBajo, estado.umbrales);
  const zA = typeof obj.zona_alto === 'string' ? obj.zona_alto : clasificarZona(tel.dAlto, estado.umbrales);
  estado.ultimaCruda = { zB, zA };
  const global = zonaMasCritica(zB, zA);

  $('dBajo').textContent = tel.dBajo === null ? '--' : (tel.dBajo < 0 ? '>400' : tel.dBajo.toFixed(0));
  $('dAlto').textContent = tel.dAlto === null ? '--' : (tel.dAlto < 0 ? '>400' : tel.dAlto.toFixed(0));
  $('zBajo').textContent = `Zona: ${NOMBRE_ZONA[zB] ?? zB}`;
  $('zAlto').textContent = `Zona: ${NOMBRE_ZONA[zA] ?? zA}`;
  $('cajaBajo').className = `medida z-${CLASE_ZONA[zB] ?? 'sin-dato'}`;
  $('cajaAlto').className = `medida z-${CLASE_ZONA[zA] ?? 'sin-dato'}`;
  $('zonaGlobal').className = `zona zona-${CLASE_ZONA[global] ?? 'sin-dato'}`;
  $('zonaTexto').textContent = NOMBRE_ZONA[global] ?? global;
  const rumbo = tel.rumbo === null ? '--' : `${tel.rumbo} grados (${rumboACardinal(tel.rumbo)})`;
  $('extra').textContent = `Rumbo: ${rumbo} | Movimiento: ${tel.movimiento ? 'sí' : 'no'} | Señal WiFi: ${tel.rssi === null ? '--' : tel.rssi + ' dBm'}`;

  const r = evaluarAnuncio(estado.anuncio, global, performance.now());
  estado.anuncio = r.estado;
  if (r.anunciar) {
    const texto = mensajeVoz(zB, zA, tel.dBajo, tel.dAlto);
    $('anuncio').textContent = texto;
    hablar(texto);
    const alto = (zA === global) && zA !== ZONAS.LIBRE;
    vibrar(patronVibracion(global, alto));
  }
}

/* ---------- MQTT ---------- */
function alMensaje(topic, payload) {
  let obj;
  try { obj = JSON.parse(payload.toString()); } catch { return; }
  const tema = topic.split('/').pop();
  if (tema === 'telemetria') procesarTelemetria(obj);
  else if (tema === 'evento' && obj.evento === 'donde_estoy') dondeEstoy();
  else if (tema === 'pong') recibirPong(obj);
}

function conectar() {
  desconectar();
  estado.id = $('deviceId').value.trim() || 'vg-001';
  if (typeof mqtt === 'undefined') {
    mensajeEstado($('estadoConexion'), 'No se pudo cargar la biblioteca MQTT. Revisa tu conexión a internet.', 'error');
    return;
  }
  mensajeEstado($('estadoConexion'), `Conectando como ${estado.id}...`);
  const c = mqtt.connect(BROKER, { reconnectPeriod: 3000, connectTimeout: 10000, clientId: `visioguia-app-${Math.random().toString(16).slice(2, 10)}` });
  estado.cliente = c;
  c.on('connect', () => {
    estado.conectado = true;
    c.subscribe([t('telemetria'), t('evento'), t('pong')]);
    mensajeEstado($('estadoConexion'), `Conectado al broker. Escuchando al dispositivo ${estado.id}.`, 'ok');
    $('btnConectar').textContent = 'Desconectar';
  });
  c.on('reconnect', () => mensajeEstado($('estadoConexion'), 'Reconectando...'));
  c.on('close', () => { if (estado.cliente === c) { estado.conectado = false; mensajeEstado($('estadoConexion'), 'Conexión cerrada. Reintentando...', 'error'); } });
  c.on('error', (e) => mensajeEstado($('estadoConexion'), `Error de conexión: ${e.message}`, 'error'));
  c.on('message', alMensaje);
}
function desconectar() {
  if (estado.cliente) { const c = estado.cliente; estado.cliente = null; c.end(true); }
  estado.conectado = false;
  $('btnConectar').textContent = 'Conectar';
}
function publicar(sub, obj) {
  if (estado.demo) return true;
  if (!estado.cliente || !estado.conectado) return false;
  estado.cliente.publish(t(sub), JSON.stringify(obj));
  return true;
}

/* ---------- Modo demostración ---------- */
function iniciarDemo() {
  estado.demo = true;
  desconectar();
  $('btnDemo').textContent = 'Modo demostración: encendido';
  $('btnDemo').setAttribute('aria-pressed', 'true');
  mensajeEstado($('estadoConexion'), 'Modo demostración activo: lecturas simuladas.', 'ok');
  let seq = 0; const t0 = Date.now();
  estado.demoTimer = setInterval(() => {
    const s = (Date.now() - t0) / 1000;
    const dBajo = Math.max(15, 190 + 150 * Math.sin(s / 4) + (Math.random() * 6 - 3));
    const dAlto = Math.max(15, 200 + 160 * Math.sin(s / 6 + 2) + (Math.random() * 6 - 3));
    procesarTelemetria({
      seq: seq++, ts: Date.now() - t0, d_bajo: +dBajo.toFixed(1), d_alto: +dAlto.toFixed(1),
      zona_bajo: clasificarZona(dBajo, estado.umbrales), zona_alto: clasificarZona(dAlto, estado.umbrales),
      rumbo: Math.round((s * 8) % 360), movimiento: true, rssi: -55, uptime: Math.round(s),
    });
  }, 300);
}
function detenerDemo() {
  estado.demo = false;
  clearInterval(estado.demoTimer);
  $('btnDemo').textContent = 'Modo demostración: apagado';
  $('btnDemo').setAttribute('aria-pressed', 'false');
  mensajeEstado($('estadoConexion'), 'Desconectado');
}

/* ---------- Ubicación ---------- */
function iniciarMapa() {
  if (estado.mapa || typeof L === 'undefined') return;
  estado.mapa = L.map('mapa').setView([UBICACION_PRUEBA.lat, UBICACION_PRUEBA.lon], 15);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; Colaboradores de OpenStreetMap' }).addTo(estado.mapa);
}
function obtenerPosicion() {
  if ($('fuenteUbi').value === 'prueba') {
    return Promise.resolve({ lat: UBICACION_PRUEBA.lat, lon: UBICACION_PRUEBA.lon, precision: UBICACION_PRUEBA.precision, prueba: true });
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Este navegador no admite geolocalización.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy, prueba: false }),
      (e) => reject(new Error(e.code === 1 ? 'Permiso de ubicación denegado.' : 'No se pudo obtener la ubicación.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
async function direccionAproximada(lat, lon) {
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=es&lat=${lat}&lon=${lon}`, { signal: ctl.signal });
    clearTimeout(tm);
    if (!r.ok) return null;
    const d = await r.json();
    const a = d.address || {};
    const via = [a.road, a.neighbourhood || a.suburb, a.city || a.town || a.village].filter(Boolean).join(', ');
    return via || null;
  } catch { return null; }
}
async function dondeEstoy() {
  mensajeEstado($('estadoUbi'), 'Obteniendo ubicación...');
  try {
    const p = await obtenerPosicion();
    $('lat').textContent = p.lat.toFixed(5);
    $('lon').textContent = p.lon.toFixed(5);
    $('prec').textContent = `${Math.round(p.precision)} m${p.prueba ? ' (ubicación de prueba)' : ''}`;
    iniciarMapa();
    if (estado.mapa) {
      estado.mapa.setView([p.lat, p.lon], 17);
      if (estado.marcador) estado.marcador.setLatLng([p.lat, p.lon]);
      else estado.marcador = L.marker([p.lat, p.lon]).addTo(estado.mapa);
      setTimeout(() => estado.mapa.invalidateSize(), 100);
    }
    const dir = await direccionAproximada(p.lat, p.lon);
    $('dir').textContent = dir || (p.prueba ? UBICACION_PRUEBA.nombre : 'No disponible');
    mensajeEstado($('estadoUbi'), 'Ubicación actualizada.', 'ok');
    hablar(textoUbicacion(p.lat, p.lon, p.precision, dir, p.prueba));
  } catch (e) {
    mensajeEstado($('estadoUbi'), e.message, 'error');
    hablar(e.message);
  }
}

/* ---------- Configuración ---------- */
function enviarConfig() {
  const u = { precaucion: Number($('umPrecaucion').value), peligro: Number($('umPeligro').value) };
  if (!umbralesValidos(u)) {
    mensajeEstado($('estadoConfig'), 'Valores no válidos: el peligro debe ser menor que la precaución (máximo 400 cm).', 'error');
    return;
  }
  estado.umbrales = u;
  if (publicar('config', u)) mensajeEstado($('estadoConfig'), `Umbrales aplicados: precaución ${u.precaucion} cm, peligro ${u.peligro} cm.`, 'ok');
  else mensajeEstado($('estadoConfig'), 'Umbrales guardados en la app, pero no hay conexión con el dispositivo.', 'error');
}

/* ---------- Pruebas ---------- */
function cargarPruebas() {
  try { estado.pruebas = JSON.parse(localStorage.getItem(CLAVE_PRUEBAS)) || []; } catch { estado.pruebas = []; }
  pintarPruebas();
}
function guardarPrueba(prefijo, tipo, detalle, resultado) {
  estado.pruebas.push({ codigo: siguienteCodigo(prefijo, estado.pruebas), tipo, fecha: new Date().toLocaleString('es-CO'), detalle, resultado });
  try { localStorage.setItem(CLAVE_PRUEBAS, JSON.stringify(estado.pruebas)); } catch { /* sin almacenamiento */ }
  pintarPruebas();
}
function pintarPruebas() {
  const tb = $('tbodyPruebas');
  tb.textContent = '';
  for (const p of estado.pruebas) {
    const tr = document.createElement('tr');
    for (const k of ['codigo', 'tipo', 'fecha', 'detalle', 'resultado']) {
      const td = document.createElement('td'); td.textContent = p[k]; tr.appendChild(td);
    }
    tb.appendChild(tr);
  }
}
function recibirPong(obj) {
  const e = estado.ping;
  if (!e || !e.pendientes.has(obj.n)) return;
  const t0 = e.pendientes.get(obj.n);
  e.pendientes.delete(obj.n);
  e.rtts.push(performance.now() - t0);
  e.resolver(obj.n);
}
async function pruebaLatencia() {
  if (!estado.conectado && !estado.demo) { mensajeEstado($('estadoPrueba'), 'Conecta primero con el dispositivo o activa el modo demostración.', 'error'); return; }
  const N = Math.min(50, Math.max(1, parseInt($('nPing').value, 10) || 10));
  $('btnLatencia').disabled = true;
  estado.ping = { pendientes: new Map(), rtts: [], resolver: () => {} };
  let perdidos = 0;
  for (let n = 1; n <= N; n++) {
    mensajeEstado($('estadoPrueba'), `Latencia: muestra ${n} de ${N}...`);
    const espera = new Promise((res) => { estado.ping.resolver = res; setTimeout(() => res(null), 2000); });
    estado.ping.pendientes.set(n, performance.now());
    if (estado.demo) setTimeout(() => recibirPong({ n }), 40 + Math.random() * 60);
    else publicar('cmd', { cmd: 'ping', n });
    const r = await espera;
    if (r === null) { perdidos++; estado.ping.pendientes.delete(n); }
    await new Promise((res) => setTimeout(res, 150));
  }
  const s = estadisticasLatencia(estado.ping.rtts);
  const ok = s.n > 0 && s.promedio < 1000;
  guardarPrueba('PL', 'Latencia', `N=${N}, recibidas=${s.n}, perdidas=${perdidos}, prom=${s.promedio.toFixed(0)} ms, mín=${s.min.toFixed(0)} ms, máx=${s.max.toFixed(0)} ms`, ok ? 'Aprobada' : 'No aprobada');
  mensajeEstado($('estadoPrueba'), `Latencia promedio ${s.promedio.toFixed(0)} ms (mín ${s.min.toFixed(0)}, máx ${s.max.toFixed(0)}).`, ok ? 'ok' : 'error');
  estado.ping = null;
  $('btnLatencia').disabled = false;
}
function pruebaDistancia() {
  const real = parseFloat($('distReal').value);
  if (!(real > 0)) { mensajeEstado($('estadoPrueba'), 'Ingresa la distancia real en centímetros.', 'error'); return; }
  const u = estado.ultima;
  const sensor = $('sensorPrueba').value;
  const medido = u ? (sensor === 'bajo' ? u.dBajo : u.dAlto) : null;
  if (medido === null || medido < 0) { mensajeEstado($('estadoPrueba'), 'No hay una medida válida del sensor en este momento.', 'error'); return; }
  const ea = errorAbsoluto(real, medido), er = errorRelativo(real, medido);
  const ok = er <= 5;
  guardarPrueba('PD', 'Distancia', `Sensor ${sensor}, real=${real.toFixed(1)} cm, medido=${medido.toFixed(1)} cm, error abs=${ea.toFixed(1)} cm, error rel=${er.toFixed(1)} %`, ok ? 'Aprobada' : 'No aprobada');
  mensajeEstado($('estadoPrueba'), `Error absoluto ${ea.toFixed(1)} cm; error relativo ${er.toFixed(1)} %.`, ok ? 'ok' : 'error');
}
function pruebaZonas() {
  const real = parseFloat($('distReal').value);
  if (!(real > 0)) { mensajeEstado($('estadoPrueba'), 'Ingresa la distancia real en centímetros.', 'error'); return; }
  if (!estado.ultimaCruda) { mensajeEstado($('estadoPrueba'), 'No hay lecturas del dispositivo todavía.', 'error'); return; }
  const sensor = $('sensorPrueba').value;
  const rep = sensor === 'bajo' ? estado.ultimaCruda.zB : estado.ultimaCruda.zA;
  const c = compararZonas(real, rep, estado.umbrales);
  guardarPrueba('PZ', 'Zonas', `Sensor ${sensor}, real=${real.toFixed(1)} cm, esperada=${c.esperada}, reportada=${c.reportada}`, c.correcta ? 'Correcta' : 'Incorrecta');
  mensajeEstado($('estadoPrueba'), `Zona esperada ${NOMBRE_ZONA[c.esperada]}, reportada ${NOMBRE_ZONA[c.reportada] ?? c.reportada}: ${c.correcta ? 'correcta' : 'incorrecta'}.`, c.correcta ? 'ok' : 'error');
}
async function pruebaComunicacion() {
  if (!estado.conectado && !estado.demo) { mensajeEstado($('estadoPrueba'), 'Conecta primero con el dispositivo o activa el modo demostración.', 'error'); return; }
  const seg = Math.min(120, Math.max(3, parseInt($('ventana').value, 10) || 10));
  $('btnComunicacion').disabled = true;
  const inicio = Date.now();
  for (let i = seg; i > 0; i--) { mensajeEstado($('estadoPrueba'), `Comunicación: observando, faltan ${i} s...`); await new Promise((r) => setTimeout(r, 1000)); }
  // Se cuentan los mensajes por número de secuencia: los huecos de la secuencia son mensajes perdidos.
  // Así la prueba no depende de la velocidad del simulador (Wokwi puede correr por debajo del tiempo real).
  const ventana = estado.recibidos.filter((x) => x.t >= inicio);
  const recibidos = ventana.length;
  const seqs = ventana.map((x) => x.seq);
  const esperados = recibidos ? Math.max(...seqs) - Math.min(...seqs) + 1 : mensajesEsperados(seg, 300);
  const tasa = tasaEntrega(recibidos, esperados);
  const ok = tasa >= 90;
  guardarPrueba('PC', 'Comunicación', `Ventana=${seg} s, recibidos=${recibidos}, esperados por secuencia=${esperados}, entrega=${tasa.toFixed(1)} %`, ok ? 'Aprobada' : 'No aprobada');
  mensajeEstado($('estadoPrueba'), `Tasa de entrega ${tasa.toFixed(1)} % (${recibidos} de ${esperados}).`, ok ? 'ok' : 'error');
  $('btnComunicacion').disabled = false;
}
function exportarCsv() {
  const blob = new Blob(['﻿' + pruebasACsv(estado.pruebas)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'visioguia-pruebas.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- Inicio ---------- */
$('btnConectar').addEventListener('click', () => {
  if (estado.conectado || estado.cliente) { desconectar(); mensajeEstado($('estadoConexion'), 'Desconectado'); return; }
  if (estado.demo) detenerDemo();
  conectar();
});
$('btnDemo').addEventListener('click', () => { if (estado.demo) detenerDemo(); else iniciarDemo(); });
$('btnDonde').addEventListener('click', dondeEstoy);
$('fuenteUbi').addEventListener('change', () => mensajeEstado($('estadoUbi'), `Fuente: ${$('fuenteUbi').selectedOptions[0].textContent}.`));
$('btnConfig').addEventListener('click', enviarConfig);
$('btnLatencia').addEventListener('click', pruebaLatencia);
$('btnDistancia').addEventListener('click', pruebaDistancia);
$('btnZonas').addEventListener('click', pruebaZonas);
$('btnComunicacion').addEventListener('click', pruebaComunicacion);
$('btnCsv').addEventListener('click', exportarCsv);
$('btnBorrar').addEventListener('click', () => {
  if (!confirm('¿Borrar todo el registro de pruebas de este navegador?')) return;
  estado.pruebas = []; localStorage.removeItem(CLAVE_PRUEBAS); pintarPruebas();
});
if (!('vibrate' in navigator)) $('avisoVibracion').hidden = false;
cargarPruebas();
iniciarMapa();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* sin soporte o contexto no seguro */ });
}
