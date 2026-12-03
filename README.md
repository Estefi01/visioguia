# VisioGuía

Prototipo académico de un sistema portátil de asistencia para personas con discapacidad visual en Facatativá (Colombia). Detecta obstáculos con sensores ultrasónicos, avisa con vibración y sonido, y se complementa con una app web accesible.

Proyecto de grado, Ingeniería de Sistemas, UNAD.
Autora: Erica Estefania Argumero Chacón.

## Problema

Las personas con discapacidad visual enfrentan obstáculos a distintas alturas (muros, ramas, avisos, vehículos) que el bastón blanco no siempre detecta, especialmente los elevados. VisioGuía propone un dispositivo complementario que mide la distancia a nivel bajo y alto, clasifica el riesgo en zonas y avisa de forma háptica y auditiva, además de informar la ubicación desde el teléfono.

## Arquitectura

```mermaid
flowchart LR
  subgraph Dispositivo [ESP32 en Wokwi]
    S1[HC-SR04 bajo] --> F[Firmware]
    S2[HC-SR04 alto] --> F
    IMU[MPU6050] --> F
    B[Botón] --> F
    F --> L[LED vibración baja y alta]
    F --> Z[Buzzer]
  end
  F <-->|WiFi + MQTT| MQ[(broker.hivemq.com)]
  MQ <-->|WebSocket seguro| APP[App web PWA]
  APP --> V[Voz y vibración del teléfono]
  APP --> G[GPS, mapa y dirección]
```

En simulación la comunicación usa WiFi y MQTT en lugar de Bluetooth, porque Wokwi no emula BLE.

## Estructura de carpetas

```
visioguia/
  firmware/   sketch.ino, diagram.json, libraries.txt, README.md  (Wokwi)
  docs/       App web PWA estática (se publica con GitHub Pages)
  tests/      Pruebas unitarias de la lógica (node:test)
  package.json, README.md, LICENSE, .gitignore
```

## Firmware en Wokwi

1. Entra a wokwi.com y crea un proyecto nuevo con la placa ESP32 (Arduino).
2. Pega el contenido de `firmware/sketch.ino`, `firmware/diagram.json` y `firmware/libraries.txt` en las pestañas correspondientes.
3. Pulsa Iniciar la simulación.
4. Cambia la distancia de cada HC-SR04 para ver los LED y el buzzer. El monitor serie muestra un registro legible.

Detalles de pines y comportamiento en `firmware/README.md`.

## Temas MQTT

Broker `broker.hivemq.com` (puerto 1883 para el dispositivo, `wss://broker.hivemq.com:8884/mqtt` para la app). El ID por defecto es `vg-001`.

| Tema | Sentido | Contenido |
|---|---|---|
| `visioguia/<id>/telemetria` | dispositivo a app | `{seq, ts, d_bajo, d_alto, zona_bajo, zona_alto, alerta, rumbo, movimiento, rssi, uptime}` cada ~300 ms |
| `visioguia/<id>/evento` | dispositivo a app | `{"evento":"donde_estoy"}` al pulsar el botón |
| `visioguia/<id>/config` | app a dispositivo | `{"precaucion":150,"peligro":80}` |
| `visioguia/<id>/cmd` | app a dispositivo | `{"cmd":"ping","n":5}` |
| `visioguia/<id>/pong` | dispositivo a app | `{"n":5,"ts":...}` |

## App web

- En línea: https://estefi01.github.io/visioguia/ (GitHub Pages, carpeta `/docs` de la rama `main`).
- Local: desde la carpeta `docs`, ejecuta `python -m http.server 8080` y abre http://localhost:8080.

Funciones: panel en vivo accesible (alto contraste, teclado, lectores de pantalla), voz en español, vibración, ubicación con mapa, configuración de umbrales, registro de pruebas con exportación a CSV, modo demostración y PWA instalable.

La fuente de ubicación por defecto es "Ubicación de prueba (Facatativá)", con coordenadas fijas del Parque Principal, para no mostrar la ubicación real de quien prueba. Para usar el GPS del teléfono, cambia el selector a "GPS del teléfono".

## Pruebas

```
npm test
```

Ejecuta las pruebas unitarias de `docs/logic.js` (zonas, mensajes de voz, vibración, antirrebote, errores de medida, latencia, tasa de entrega, CSV). Requiere Node.js 20 o superior.

## Requerimientos cubiertos

| Código | Requerimiento | Cobertura |
|---|---|---|
| RF01 | Medir distancia a obstáculos | Dos HC-SR04 con mediana de 5 muestras |
| RF02 | Dos zonas configurables | Precaución y peligro, configurables desde la app |
| RF03 | Alerta de vibración | LED como motores de vibración, patrones por zona y nivel |
| RF04 | Envío de lecturas a la app | MQTT por WiFi en simulación (Bluetooth no está disponible en Wokwi) |
| RF05 | Ubicación GPS del teléfono | Geolocalización, mapa y dirección aproximada |
| RF06 | Alertas de audio | Buzzer en el dispositivo y voz en la app |
| RF07 | Registro de pruebas | Latencia, distancia, zonas y comunicación, con CSV |
| RNF01 | Autonomía del dispositivo | Alertas locales sin red |
| RNF02 | Accesibilidad | Contraste alto, teclado, aria-live, botones grandes |
| RNF03 | Portabilidad | PWA instalable, sin compilación |
| RNF04 | Baja latencia y fiabilidad | Telemetría cada ~300 ms, pruebas de latencia y entrega |

## Nivel de madurez

TRL 5: validación de los componentes integrados en un entorno simulado relevante.

## Limitaciones

- Es un prototipo académico simulado; no se ha validado con usuarios reales.
- No reemplaza el bastón blanco ni otras ayudas de movilidad.
- El broker MQTT público es compartido y sin autenticación; no envíes datos personales.
- El sensor ultrasónico puede fallar con superficies blandas, inclinadas o muy delgadas.
- La dirección aproximada depende del servicio Nominatim y puede no estar disponible.

## Licencia

MIT. Consulta el archivo `LICENSE`.
