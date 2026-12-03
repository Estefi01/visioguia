# Firmware de VisioGuía (Wokwi)

Firmware del prototipo para una placa ESP32 DevKit v1 simulada en [Wokwi](https://wokwi.com).

## Archivos

- `sketch.ino`: lógica completa del dispositivo.
- `diagram.json`: circuito (ESP32, 2 HC-SR04, MPU6050, buzzer, 2 LED con resistencias y pulsador).
- `libraries.txt`: bibliotecas necesarias (PubSubClient, ArduinoJson, Adafruit MPU6050, Adafruit Unified Sensor).

## Cómo ejecutarlo

1. Entra a wokwi.com y crea un proyecto nuevo con la placa **ESP32** (Arduino).
2. Reemplaza el contenido de `sketch.ino` con el de este directorio.
3. Reemplaza `diagram.json` y `libraries.txt` (pestañas del proyecto) con los de este directorio.
4. Pulsa **Iniciar la simulación**.
5. Cambia la distancia de cada HC-SR04 (clic sobre el sensor) para ver las alertas.

El ID del dispositivo es `vg-001` (constante `DEVICE_ID`). Debe coincidir con el campo "ID de dispositivo" de la app.

## Conexiones

| Elemento | Pin ESP32 |
|---|---|
| HC-SR04 bajo: TRIG / ECHO | GPIO 4 / GPIO 16 |
| HC-SR04 alto: TRIG / ECHO | GPIO 17 / GPIO 5 |
| MPU6050: SDA / SCL | GPIO 21 / GPIO 22 |
| Buzzer | GPIO 25 |
| LED rojo (vibración baja o frontal) | GPIO 26 |
| LED amarillo (vibración alta) | GPIO 27 |
| Pulsador "¿Dónde estoy?" | GPIO 14 (a tierra, con pull-up interno) |

## Zonas y alertas

| Zona | Distancia | LED (nivel bajo) | LED (nivel alto) |
|---|---|---|---|
| LIBRE | mayor de 150 cm | apagado | apagado |
| PRECAUCIÓN | 80 a 150 cm | pulso lento | doble pulso |
| PELIGRO | menor de 80 cm | pulso rápido | ráfaga muy rápida |

El buzzer suena a 880 Hz para el nivel bajo y a 1568 Hz para el nivel alto. Los umbrales se pueden cambiar desde la app.

## Temas MQTT (broker `broker.hivemq.com:1883`)

| Tema | Sentido | Contenido |
|---|---|---|
| `visioguia/<id>/telemetria` | dispositivo a app | `{seq, ts, d_bajo, d_alto, zona_bajo, zona_alto, alerta, rumbo, movimiento, rssi, uptime}` cada ~300 ms |
| `visioguia/<id>/evento` | dispositivo a app | `{"evento":"donde_estoy","ts":...}` al pulsar el botón |
| `visioguia/<id>/config` | app a dispositivo | `{"precaucion":150,"peligro":80}` |
| `visioguia/<id>/cmd` | app a dispositivo | `{"cmd":"ping","n":5}` |
| `visioguia/<id>/pong` | dispositivo a app | `{"n":5,"ts":...}` |

## Notas

- El broker público es compartido: si dos personas usan el mismo ID, verán datos mezclados. Cambia `DEVICE_ID` por uno único si es necesario.
- Si falla la red, las alertas locales (LED y buzzer) siguen funcionando.
- El sketch usa la API `JsonDocument` de ArduinoJson 7.
