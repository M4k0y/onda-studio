# Onda Studio

Un estudio local de audio con estética minimalista para Mac. Pega un enlace de YouTube o carga un archivo, crea un WAV y separa **voz, batería, bajo y otros instrumentos** con Demucs.

## Abrir en Mac

1. Descomprime la carpeta completa y guárdala donde quieras conservar tus proyectos.
2. Haz doble clic en **Abrir_Onda.command**. Se abre el estudio en tu navegador, en `http://127.0.0.1:3099`.
3. Abre **Ajustes**, arriba a la derecha. Pulsa **Preparar** junto a **Separación en stems**: incluye el motor de WAV. La primera instalación requiere internet y varios GB libres. Puede tardar varios minutos.
4. Pega un enlace o selecciona **Archivo local**. Elige **WAV + stems**, calidad **Estudio** y pulsa **Crear proyecto**.
5. Escucha cada pista con **S** (Solo), **M** (Mute) o reproduce la mezcla. Descarga WAV individuales o **Exportar proyecto** para obtener un ZIP con el mix, los cuatro stems y sus datos.

La app necesita **Node.js 22 o posterior** y **Python 3.9–3.12** (se recomienda **3.11**). En este Mac ya se detectan Node 22 y Python 3.11. Si faltan, están disponibles en [nodejs.org](https://nodejs.org/) y [python.org](https://www.python.org/downloads/). No necesitas instalar paquetes npm.

Si macOS no abre el lanzador, desde Terminal, dentro de la carpeta: `zsh Abrir_Onda.command`. Mantén abierta esa terminal mientras uses Onda. Al cerrarla se detienen el servidor y el proceso en curso; los proyectos terminados se conservan.

## Calidad de audio

- **WAV original:** PCM de 24 bits, conserva frecuencia y canales de la fuente. No aplica ecualización, normalización ni cambios de frecuencia artificiales.
- **YouTube:** se selecciona `bestaudio/best`. La fuente ya tiene compresión con pérdida. Convertirla a WAV no recupera la calidad de un máster.
- **Stems:** PCM WAV de 24 bits a 44.100 Hz, la frecuencia nativa del modelo. Se generan desde la misma señal y quedan alineados para importarlos desde el inicio en FL Studio, Ableton u otro DAW.
- **Equilibrio:** no se normaliza cada stem por separado. Si hace falta evitar clipping al exportar, se reduce toda la separación con una misma ganancia, anotada en `Proyecto.json`.
- **Ninguna IA separa todas las canciones perfectamente.** Pueden quedar filtraciones y artefactos, especialmente con reverberación o instrumentos muy solapados. Para el mejor resultado utiliza un WAV/FLAC original. Onda no inventa calidad ni promete recrear las pistas del estudio.

| Modo | Modelo | Pasadas | Solapamiento | Uso |
| --- | --- | --- | --- | --- |
| Rápida | htdemucs | 1 | 25 % | Bocetos y pruebas |
| Estudio | htdemucs_ft | 2 | 50 % | Ajuste recomendado para producir |
| Máxima | htdemucs_ft | 5 | 75 % | Más cálculo, sin garantía de mejora en cada canción |

El modelo afinado usa varios modelos especializados. Se ejecuta en CPU para evitar operaciones de Transformer incompatibles con MPS y mantener un consumo previsible. En el MacBook Air de 8 GB empieza con Rápida o Estudio. Máxima puede tardar mucho. La separación admite canciones de hasta 30 minutos; la carga de archivos está limitada a 1 GB.

## Proyectos y privacidad

Los resultados se guardan en **Descargas/** dentro de la carpeta de Onda. **Carpeta** abre la ubicación del proyecto en Finder. El historial persiste entre sesiones. Los WAV terminados permanecen aunque falle la separación posterior.

Los archivos locales se procesan en este ordenador. Solo la instalación de herramientas/modelos y la descarga de YouTube requieren internet. Una vez preparado el motor, la separación de archivos locales funciona sin conexión. El servidor escucha únicamente en `127.0.0.1`; no publica tu biblioteca en internet.

El volumen, Mute y Solo del mezclador afectan a la **escucha**, no a los WAV exportados. Los stems se descargan sin esos ajustes para mezclarlos en tu DAW. El ZIP incluye `Mix.wav`, cuatro WAV y `Proyecto.json`.

## Problemas habituales

- **YouTube rechaza el enlace:** algunos vídeos, redes o regiones bloquean la descarga o requieren autenticación. Prueba otro enlace o utiliza tu archivo local. La app no extrae cookies ni accede a tus cuentas.
- **Instalación interrumpida:** vuelve a Ajustes y pulsa Preparar/Reparar. Se comprueba el entorno antes de marcarlo como disponible.
- **Una separación termina con error:** si la descarga se completó, el mix WAV sigue disponible. Reintenta con un archivo más corto o calidad Rápida.
- **Puerto ocupado:** si otra instancia de Onda está abierta, el lanzador abre la ya existente. Para usar otro puerto: `ONDA_PORT=3100 node server.mjs --open`.
- **No se oye con volumen muy bajo:** revisa Solo/Mute y las salidas de audio del Mac. La separación no aplica normalización independiente.

## Desarrollo y verificación

`npm test` ejecuta las pruebas de validación, cola, persistencia, exportación, archivos por rangos, cancelación y acceso a la API. `python3.11 -m unittest discover -s tests -p 'test_*.py'` comprueba el contrato de exportación de audio.

`node server.mjs` inicia el servidor sin abrir el navegador. El motor de audio se instala en `.engine/`, las cachés/modelos e historial en `.data/`. Se pueden cambiar con `ONDA_ENGINE_DIR`, `ONDA_DATA_DIR` y `ONDA_OUTPUT_DIR`. `ONDA_PYTHON` permite elegir un intérprete compatible.

La vista previa HTML es únicamente una comprobación visual; no procesa audio.

**Estado de esta entrega:** el código y las pruebas locales sin red se pueden comprobar en el entorno de desarrollo. El entorno restringe conexiones de red y la apertura de puertos; la instalación de los paquetes, descarga de YouTube y ejecución real de Demucs deben validarse al abrir el lanzador en el Mac. No se ha evaluado auditivamente una separación real en este entorno.

Tecnología y documentación: [yt-dlp](https://github.com/yt-dlp/yt-dlp), [Demucs](https://github.com/facebookresearch/demucs), [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg). Cada dependencia conserva su licencia. Trabaja con música propia o con permiso.
