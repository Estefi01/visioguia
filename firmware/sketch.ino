/*
 * VisioGuía - Firmware del prototipo (ESP32 en Wokwi)
 * Sistema portátil de asistencia para personas con discapacidad visual.
 * Autora: Erica Estefania Argumero Chacón - UNAD, Ingeniería de Sistemas.
 *
 * Funciones:
 *  - Lectura de dos sensores HC-SR04 (nivel bajo y nivel alto) con mediana de 5 muestras.
 *  - Zonas LIBRE / PRECAUCIÓN / PELIGRO configurables por MQTT.
 *  - Alertas locales: LED de vibración (rojo = bajo/frontal, amarillo = alto) y buzzer.
 *  - Rumbo aproximado y detección de movimiento con MPU6050.
 *  - Telemetría MQTT cada ~300 ms, evento del botón y comandos (ping/pong).
 *  - Autonomía: las alertas locales funcionan aunque no haya WiFi ni MQTT.
 */

#include <WiFi.h>
#include <Wire.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>

// ---------------------------- Configuración ----------------------------
const char* DEVICE_ID   = "vg-001";            // Debe coincidir con el ID de la app
const char* WIFI_SSID   = "Wokwi-GUEST";
const char* WIFI_PASS   = "";
const char* MQTT_HOST   = "broker.hivemq.com";
const uint16_t MQTT_PORT = 1883;

// Pines
const int PIN_TRIG_BAJO = 4;
const int PIN_ECHO_BAJO = 16;
const int PIN_TRIG_ALTO = 17;
const int PIN_ECHO_ALTO = 5;
const int PIN_BUZZER    = 25;
const int PIN_LED_BAJO  = 26;   // vibración baja / frontal (rojo)
const int PIN_LED_ALTO  = 27;   // vibración alta (amarillo)
const int PIN_BOTON     = 14;
// MPU6050: SDA 21, SCL 22 (I2C por defecto)

// Zonas (cm), modificables por MQTT
float umbralPrecaucion = 150.0;
float umbralPeligro    = 80.0;

// Temporización
const unsigned long PERIODO_MUESTREO_MS   = 60;
const unsigned long PERIODO_TELEMETRIA_MS = 300;
const unsigned long PERIODO_LOG_MS        = 1000;
const unsigned long TIMEOUT_ECHO_US       = 25000;  // ~4 m

// ---------------------------- Tipos y estado ----------------------------
enum Zona { LIBRE = 0, PRECAUCION = 1, PELIGRO = 2 };
const char* NOMBRE_ZONA[] = {"LIBRE", "PRECAUCION", "PELIGRO"};

const int N_MUESTRAS = 5;
float bufBajo[N_MUESTRAS], bufAlto[N_MUESTRAS];
int idxBuf = 0;
int muestrasValidas = 0;

float dBajo = -1, dAlto = -1;
Zona zonaBajo = LIBRE, zonaAlto = LIBRE;

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
Adafruit_MPU6050 mpu;
bool mpuListo = false;

float rumbo = 0;               // grados 0..360 (integración del giroscopio)
bool movimiento = false;
unsigned long tUltimoMpu = 0;

unsigned long seq = 0;
unsigned long tMuestreo = 0, tTelemetria = 0, tLog = 0;
unsigned long tIntentoWifi = 0, tIntentoMqtt = 0;

char topicTelemetria[48], topicEvento[48], topicConfig[48], topicCmd[48], topicPong[48];

// Botón con antirrebote
int botonEstable = HIGH, botonLectura = HIGH;
unsigned long tCambioBoton = 0;

// ---------------------------- Utilidades ----------------------------
float medianaDe(const float* v, int n) {
  float t[N_MUESTRAS];
  for (int i = 0; i < n; i++) t[i] = v[i];
  for (int i = 1; i < n; i++) {           // ordenación por inserción
    float k = t[i];
    int j = i - 1;
    while (j >= 0 && t[j] > k) { t[j + 1] = t[j]; j--; }
    t[j + 1] = k;
  }
  return t[n / 2];
}

// Devuelve distancia en cm, o -1 si no hay eco
float medirCm(int trig, int echo) {
  digitalWrite(trig, LOW);
  delayMicroseconds(2);
  digitalWrite(trig, HIGH);
  delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long dur = pulseIn(echo, HIGH, TIMEOUT_ECHO_US);
  if (dur == 0) return -1;
  return dur * 0.0343f / 2.0f;
}

Zona clasificar(float cm) {
  if (cm < 0) return LIBRE;                   // sin eco: nada cercano
  if (cm > umbralPrecaucion) return LIBRE;
  if (cm >= umbralPeligro) return PRECAUCION;
  return PELIGRO;
}

// ---------------------------- Buzzer ----------------------------
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  void buzzerInit() { ledcAttach(PIN_BUZZER, 2000, 8); }
  void buzzerTono(int f) { if (f > 0) ledcWriteTone(PIN_BUZZER, f); else ledcWriteTone(PIN_BUZZER, 0); }
#else
  void buzzerInit() { ledcSetup(0, 2000, 8); ledcAttachPin(PIN_BUZZER, 0); }
  void buzzerTono(int f) { if (f > 0) ledcWriteTone(0, f); else ledcWriteTone(0, 0); }
#endif

// ---------------------------- Alertas locales ----------------------------
// Patrón de encendido según la zona y el nivel (bajo/alto).
// Bajo:  precaución = pulso lento (200 ms cada 800 ms); peligro = pulso rápido (100 ms cada 200 ms).
// Alto:  precaución = doble pulso (80 ms x2 cada 900 ms); peligro = ráfaga muy rápida (60 ms cada 120 ms).
bool patronEncendido(Zona z, bool alto, unsigned long t) {
  if (z == LIBRE) return false;
  if (!alto) {
    if (z == PRECAUCION) return (t % 800) < 200;
    return (t % 200) < 100;
  }
  if (z == PRECAUCION) {
    unsigned long f = t % 900;
    return (f < 80) || (f >= 200 && f < 280);
  }
  return (t % 120) < 60;
}

void actualizarAlertas() {
  unsigned long t = millis();
  bool vBajo = patronEncendido(zonaBajo, false, t);
  bool vAlto = patronEncendido(zonaAlto, true, t);
  digitalWrite(PIN_LED_BAJO, vBajo ? HIGH : LOW);
  digitalWrite(PIN_LED_ALTO, vAlto ? HIGH : LOW);

  // Tono distinto: bajo 880 Hz, alto 1568 Hz. Prioridad a la zona más crítica.
  int tono = 0;
  if (vAlto && (zonaAlto >= zonaBajo || !vBajo)) tono = 1568;
  else if (vBajo) tono = 880;
  buzzerTono(tono);
}

// ---------------------------- MPU6050 ----------------------------
void actualizarMpu() {
  if (!mpuListo) return;
  unsigned long ahora = millis();
  float dt = (ahora - tUltimoMpu) / 1000.0f;
  tUltimoMpu = ahora;
  sensors_event_t a, g, temp;
  mpu.getEvent(&a, &g, &temp);

  rumbo += g.gyro.z * dt * 57.29578f;
  while (rumbo >= 360) rumbo -= 360;
  while (rumbo < 0) rumbo += 360;

  float magnitud = sqrtf(a.acceleration.x * a.acceleration.x +
                         a.acceleration.y * a.acceleration.y +
                         a.acceleration.z * a.acceleration.z);
  float variacion = fabsf(magnitud - 9.81f);
  float giro = fabsf(g.gyro.x) + fabsf(g.gyro.y) + fabsf(g.gyro.z);
  movimiento = (variacion > 0.8f) || (giro > 0.3f);
}

// ---------------------------- WiFi / MQTT ----------------------------
void mantenerWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  // Se da tiempo suficiente a la asociación antes de reintentar (evita cortar un intento en curso).
  if (millis() - tIntentoWifi < 15000 && tIntentoWifi != 0) return;
  bool primerIntento = (tIntentoWifi == 0);
  tIntentoWifi = millis();
  Serial.println("[WiFi] Conectando a " + String(WIFI_SSID) + "...");
  if (!primerIntento) WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS, 6);
}

void alRecibirMensaje(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    Serial.println("[MQTT] JSON inválido en " + String(topic));
    return;
  }
  if (strcmp(topic, topicConfig) == 0) {
    float p = doc["precaucion"] | umbralPrecaucion;
    float g = doc["peligro"] | umbralPeligro;
    if (g > 0 && p > g && p <= 400) {
      umbralPrecaucion = p;
      umbralPeligro = g;
      Serial.printf("[CONFIG] Umbrales: precaución=%.0f cm, peligro=%.0f cm\n", p, g);
    } else {
      Serial.println("[CONFIG] Umbrales rechazados (valores incoherentes)");
    }
  } else if (strcmp(topic, topicCmd) == 0) {
    const char* cmd = doc["cmd"] | "";
    if (strcmp(cmd, "ping") == 0) {
      JsonDocument r;
      r["n"] = doc["n"] | 0;
      r["ts"] = millis();
      char buf[96];
      size_t len = serializeJson(r, buf, sizeof(buf));
      mqtt.publish(topicPong, (const uint8_t*)buf, len, false);
      Serial.printf("[CMD] ping n=%d -> pong\n", (int)(doc["n"] | 0));
    }
  }
}

void mantenerMqtt() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) return;
  if (millis() - tIntentoMqtt < 3000 && tIntentoMqtt != 0) return;
  tIntentoMqtt = millis();
  String clientId = String("visioguia-") + DEVICE_ID + "-" + String((uint32_t)esp_random(), HEX);
  Serial.println("[MQTT] Conectando a " + String(MQTT_HOST) + "...");
  if (mqtt.connect(clientId.c_str())) {
    mqtt.subscribe(topicConfig);
    mqtt.subscribe(topicCmd);
    Serial.println("[MQTT] Conectado y suscrito a config y cmd");
  } else {
    Serial.printf("[MQTT] Falló la conexión, estado=%d\n", mqtt.state());
  }
}

void publicarTelemetria() {
  JsonDocument doc;
  doc["seq"] = seq++;
  doc["ts"] = millis();
  doc["d_bajo"] = dBajo < 0 ? -1 : roundf(dBajo * 10) / 10;
  doc["d_alto"] = dAlto < 0 ? -1 : roundf(dAlto * 10) / 10;
  doc["zona_bajo"] = NOMBRE_ZONA[zonaBajo];
  doc["zona_alto"] = NOMBRE_ZONA[zonaAlto];
  doc["alerta"] = (zonaBajo != LIBRE || zonaAlto != LIBRE);
  doc["rumbo"] = (int)roundf(rumbo);
  doc["movimiento"] = movimiento;
  doc["rssi"] = WiFi.RSSI();
  doc["uptime"] = millis() / 1000;
  char buf[320];
  size_t len = serializeJson(doc, buf, sizeof(buf));
  mqtt.publish(topicTelemetria, (const uint8_t*)buf, len, false);
}

void publicarEvento(const char* nombre) {
  JsonDocument doc;
  doc["evento"] = nombre;
  doc["ts"] = millis();
  char buf[96];
  size_t len = serializeJson(doc, buf, sizeof(buf));
  if (mqtt.connected()) mqtt.publish(topicEvento, (const uint8_t*)buf, len, false);
  Serial.printf("[EVENTO] %s\n", nombre);
}

// ---------------------------- Botón ----------------------------
void revisarBoton() {
  int lectura = digitalRead(PIN_BOTON);
  if (lectura != botonLectura) { botonLectura = lectura; tCambioBoton = millis(); }
  if (millis() - tCambioBoton > 40 && lectura != botonEstable) {
    botonEstable = lectura;
    if (botonEstable == LOW) publicarEvento("donde_estoy");
  }
}

// ---------------------------- Muestreo ----------------------------
void muestrear() {
  bufBajo[idxBuf] = medirCm(PIN_TRIG_BAJO, PIN_ECHO_BAJO);
  delay(5);
  bufAlto[idxBuf] = medirCm(PIN_TRIG_ALTO, PIN_ECHO_ALTO);
  idxBuf = (idxBuf + 1) % N_MUESTRAS;
  if (muestrasValidas < N_MUESTRAS) muestrasValidas++;
  dBajo = medianaDe(bufBajo, muestrasValidas);
  dAlto = medianaDe(bufAlto, muestrasValidas);
  zonaBajo = clasificar(dBajo);
  zonaAlto = clasificar(dAlto);
}

void registrarSerial() {
  Serial.printf("[%6lus] bajo=%6.1f cm (%s) | alto=%6.1f cm (%s) | rumbo=%3d | mov=%s | WiFi=%s | MQTT=%s\n",
                millis() / 1000, dBajo, NOMBRE_ZONA[zonaBajo], dAlto, NOMBRE_ZONA[zonaAlto],
                (int)roundf(rumbo), movimiento ? "si" : "no",
                WiFi.status() == WL_CONNECTED ? "ok" : "no",
                mqtt.connected() ? "ok" : "no");
}

// ---------------------------- Arduino ----------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("=== VisioGuía - prototipo UNAD ===");
  Serial.printf("Dispositivo: %s\n", DEVICE_ID);
  // Conexión inicial con espera acotada (máx. 20 s), antes de iniciar periféricos.
  // Si no hay red, el dispositivo sigue funcionando de forma autónoma y reintenta en el loop.
  Serial.print("[WiFi] Conectando a " + String(WIFI_SSID));
  WiFi.begin(WIFI_SSID, WIFI_PASS, 6);
  tIntentoWifi = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - tIntentoWifi < 20000) {
    delay(100);
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? " conectado" : " sin red (modo autónomo)");

  pinMode(PIN_TRIG_BAJO, OUTPUT); pinMode(PIN_ECHO_BAJO, INPUT);
  pinMode(PIN_TRIG_ALTO, OUTPUT); pinMode(PIN_ECHO_ALTO, INPUT);
  pinMode(PIN_LED_BAJO, OUTPUT);
  pinMode(PIN_LED_ALTO, OUTPUT);
  pinMode(PIN_BOTON, INPUT_PULLUP);
  buzzerInit();

  snprintf(topicTelemetria, sizeof(topicTelemetria), "visioguia/%s/telemetria", DEVICE_ID);
  snprintf(topicEvento, sizeof(topicEvento), "visioguia/%s/evento", DEVICE_ID);
  snprintf(topicConfig, sizeof(topicConfig), "visioguia/%s/config", DEVICE_ID);
  snprintf(topicCmd, sizeof(topicCmd), "visioguia/%s/cmd", DEVICE_ID);
  snprintf(topicPong, sizeof(topicPong), "visioguia/%s/pong", DEVICE_ID);

  Wire.begin(21, 22);
  if (mpu.begin()) {
    mpuListo = true;
    mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
    mpu.setGyroRange(MPU6050_RANGE_500_DEG);
    mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
    Serial.println("[MPU6050] Listo");
  } else {
    Serial.println("[MPU6050] No detectado; se continúa sin rumbo ni movimiento");
  }
  tUltimoMpu = millis();

  for (int i = 0; i < N_MUESTRAS; i++) { bufBajo[i] = -1; bufAlto[i] = -1; }

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setCallback(alRecibirMensaje);
}

void loop() {
  unsigned long ahora = millis();

  // Núcleo autónomo: muestreo y alertas locales, sin depender de la red.
  if (ahora - tMuestreo >= PERIODO_MUESTREO_MS) {
    tMuestreo = ahora;
    muestrear();
    actualizarMpu();
  }
  actualizarAlertas();
  revisarBoton();

  // Comunicaciones
  mantenerWifi();
  mantenerMqtt();
  mqtt.loop();

  if (ahora - tTelemetria >= PERIODO_TELEMETRIA_MS) {
    tTelemetria = ahora;
    if (mqtt.connected()) publicarTelemetria();
  }
  if (ahora - tLog >= PERIODO_LOG_MS) {
    tLog = ahora;
    registrarSerial();
  }
}
