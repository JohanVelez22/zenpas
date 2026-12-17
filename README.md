# Zenpas

Asistente de voz con IA para Windows, al estilo JARVIS. Escucha cuando dices «Zenpas», responde en voz alta, actúa sobre tu equipo y recuerda lo que le pides. Puedes usar IA en la nube (OpenRouter, OmniRoute, OpenAI, Claude, Gemini, Groq) o IA local sin instalar nada aparte.

![Orbe de Zenpas](docs/capturas/orbe-pensando.png)

## Qué hace

- **Orbe animado** (WebGL con alternativa en canvas) que cambia de color y movimiento según el estado: en espera, escuchando, pensando, hablando, ejecutando o error. Reacciona al nivel de tu voz y de la suya. Tres estilos y color de acento configurable.
- **Cerebro intercambiable**:
  - *Zenpas Local*: motor llama.cpp incluido en el instalador (CUDA, Vulkan o CPU, se elige solo). Descargas modelos GGUF desde los ajustes con un clic; recomienda el adecuado según tu RAM.
  - *Ollama* y *LM Studio*: los detecta solos. Si Ollama está instalado pero apagado (también dentro de otros programas, como WolfCore Dev), lo encuentra y lo arranca.
  - *Nube*: OpenRouter (marca los modelos gratis), OmniRoute, OpenAI, Anthropic Claude, Google Gemini, Groq o cualquier endpoint compatible con OpenAI.
  - Si el proveedor principal falla, cambia a otro disponible y te avisa.
- **Oído**: Whisper local (WebGPU o WASM), palabra de activación con coincidencia difusa («Zenpas, abre Spotify» funciona en una sola frase), detector de voz propio, atajo para hablar (Ctrl+Alt+Espacio). Transcripción en la nube opcional (OpenAI o Groq). La palabra de activación siempre se detecta en local: el audio ambiente no sale de tu equipo.
- **Voz**: voces de Windows (incluidas las «Natural»), OpenAI TTS o ElevenLabs.
- **Herramientas de Windows** (más de 30): abrir aplicaciones, webs y carpetas, buscar archivos, volumen, multimedia, brillo, información del sistema, procesos, portapapeles, capturas, escribir texto, recordatorios y temporizadores, clima, notas, calculadora, bloquear, suspender, apagar y reiniciar.
- **Visión**: «¿qué ves en mi pantalla?», «mira por la cámara», lee el texto de la pantalla (OCR de Windows) y describe imágenes. Usa el proveedor que elijas o un modelo de visión de Ollama.
- **Lectura de documentos**: PDF, Word (.docx), Excel (.xlsx), texto, CSV y Markdown.
- **WhatsApp y Telegram**: envía mensajes, imágenes y archivos desde las apps de escritorio, siempre con una vista previa que confirmas antes de enviar. Agenda de contactos con alias («mamá», «mi jefe»).
- **Música**: «pon Bohemian Rhapsody» la busca y la reproduce en YouTube, YouTube Music o Spotify.
- **Navegador de Zenpas**: un navegador que el asistente controla delante de ti (abre, lee, hace clic, rellena formularios, mira la página). Nunca escribe contraseñas ni tarjetas.
- **Voz neural local** (Piper): voz natural en español que funciona sin internet tras descargarla una vez, con un procesado suave tipo JARVIS.
- **Rutinas**: «buenos días», «modo trabajo», «modo cine», «buenas noches» y las tuyas, por voz o a una hora fija.
- **Correo y calendario**: Gmail y Google Calendar, Outlook / Microsoft 365, o cualquier correo IMAP/SMTP con CalDAV. Enviar o borrar siempre se confirma.
- **Control desde el celular**: en casa, escanea un QR y usa el celular como control con micrófono; fuera, háblale a tu propio bot de Telegram.
- **Reconocer tu voz**: huella de voz local (WavLM) para que solo te obedezca a ti.
- **Orbe a tu gusto**: colores por estado, temas (JARVIS, Ultrón, Viernes, Matrix) y un orbe flotante siempre visible.
- **Registro de eventos** con filtros y «Copiar informe» para saber exactamente qué falló.
- **Actualizaciones automáticas** desde GitHub Releases (sube una etiqueta `vX.Y.Z` y la CI publica el instalador).
- **Memoria** a largo plazo («recuerda que…») y conversaciones guardadas.
- **Ecosistema**: plugins sencillos en JSON (HTTP, PowerShell o script aislado) y servidores **MCP** (stdio o HTTP). Vienen tres plugins de ejemplo: cripto, Wikipedia y chistes. Guía en [resources/plugins/README.md](resources/plugins/README.md).
- **Seguridad**: claves cifradas con la protección de datos de Windows (DPAPI) que nunca llegan a la interfaz; confirmación antes de acciones con riesgo (las peligrosas siempre preguntan); comandos sin shell y con argumentos escapados; registro de auditoría; ventana aislada (contextIsolation, sandbox, CSP).

## Usarlo

Descarga el instalador `Zenpas-Setup-x.y.z.exe` de la pestaña *Actions* (artefacto «Zenpas-instalador-windows») o de *Releases*. Al abrirlo por primera vez, un asistente de 4 pasos te ayuda a elegir el cerebro y probar el micrófono.

Atajos: **Alt+Espacio** muestra u oculta Zenpas, **Ctrl+Alt+Espacio** habla sin decir la palabra. Al cerrar la ventana sigue en la bandeja del sistema.

## Desarrollo

Requisitos: Node 22.

```bash
npm install
npm run dev          # app con recarga en caliente
npm test             # pruebas (vitest)
npm run typecheck    # tipos
npm run dist:win     # instalador NSIS (ejecutar en Windows)
npm run capturas     # capturas de la interfaz con datos simulados
```

El instalador de Windows se construye en Windows (lo hace la CI en `windows-latest`), porque el motor local incluye binarios nativos de cada plataforma.

### Estructura

```
src/
  shared/        contrato IPC y ajustes por defecto
  preload/       puente seguro window.zenpas
  main/
    ajustes/     ajustes y secretos cifrados
    cerebro/     proveedores de IA, motor local, Ollama, orquestador con herramientas
    herramientas/ herramientas de Windows, plugins, MCP, política de confirmación
    memoria/     recuerdos y conversaciones
    voz/         transcripción y síntesis en la nube
  renderer/src/
    orbe/        el orbe (WebGL + HUD)
    voz/         micrófono, VAD, Whisper, palabra de activación, TTS
    vistas/      inicio, conversaciones, ajustes, onboarding, modo compacto
```

## Inspiración

Revisé proyectos como [OpenJarvis](https://openjarvis.stanford.edu/) (local primero, motores intercambiables, MCP), los asistentes Jarvis de código abierto, OpenWhispr y Open-LLM-VTuber. Zenpas junta lo mejor de ellos en una app de escritorio para Windows que no exige instalar nada más.

## Licencia

Zenpas es software libre con licencia [MIT](LICENSE).

## Política de firma de código

Zenpas está solicitando un certificado de firma de código gratuito para proyectos de código abierto. Mientras llega, los instaladores de [Releases](https://github.com/JohanVelez22/zenpas-releases/releases) van sin firmar y Windows puede avisar de «editor desconocido». Cuando haya certificado, se aplicará esta política:

- **Qué se firma:** solo lo que la CI de este repositorio compila a partir del código de la rama `main`. Nunca se firman compilaciones hechas a mano ni binarios de terceros añadidos fuera de las dependencias declaradas.
- **Quién aprueba:** cada firma la aprueba el autor y mantenedor, Johan Velez ([@JohanVelez22](https://github.com/JohanVelez22)), que también es quien revisa y fusiona los cambios.
- **Privacidad:** Zenpas no envía datos a ningún servidor propio. Solo se conecta a los servicios que el usuario configura (proveedores de IA, voces en la nube, correo, Telegram) y a GitHub para buscar actualizaciones. Las claves se guardan cifradas en el equipo.
