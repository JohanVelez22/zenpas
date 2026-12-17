/**
 * Página de la web del celular. Sin scripts ni estilos en línea: la CSP solo permite 'self'.
 */
const ICONO_ALTAVOZ =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path class="ondas" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>'
const ICONO_NUEVO =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
const ICONO_INFO =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>'
const ICONO_ENVIAR =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12 20 4.5 15.5 20l-3-6.5z"/><path d="m12.5 13.5 7.5-9"/></svg>'
const ICONO_MICRO =
  '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>'

export const PAGINA_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#02060b">
<meta name="color-scheme" content="dark">
<meta name="referrer" content="no-referrer">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Zenpas">
<title>Zenpas</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" href="/icono-192.png">
<link rel="apple-touch-icon" href="/icono-180.png">
<link rel="stylesheet" href="/estilo.css">
<script src="/app.js" defer></script>
</head>
<body>
<div class="fondo-rejilla" aria-hidden="true"></div>

<div id="app" class="app" data-estado="reposo" hidden>
  <header class="barra">
    <div class="marca"><span class="punto" id="conexion" title="Conectando…"></span><span>ZENPAS</span><small id="conexion-texto">conectando</small></div>
    <div class="acciones">
      <button type="button" id="btn-leer" class="icono" aria-pressed="false" aria-label="Leer las respuestas en voz alta">${ICONO_ALTAVOZ}</button>
      <button type="button" id="btn-nueva" class="icono" aria-label="Nueva conversación">${ICONO_NUEVO}</button>
      <button type="button" id="btn-info" class="icono" aria-label="Información y seguridad">${ICONO_INFO}</button>
    </div>
  </header>

  <section class="escena" aria-hidden="true">
    <canvas id="orbe" width="300" height="300"></canvas>
  </section>
  <p class="estado-texto" id="estado-texto" aria-live="polite">En espera</p>

  <main class="chat" id="chat" aria-live="polite" aria-label="Conversación">
    <div class="vacio" id="vacio">
      <p class="vacio-titulo">Hola. ¿Qué hacemos?</p>
      <p>Escribe, mantén pulsado el micrófono para hablar o toca una acción rápida.</p>
    </div>
  </main>

  <nav class="rapidas" id="rapidas" aria-label="Acciones rápidas">
    <button type="button" data-texto="Buenos días">Buenos días</button>
    <button type="button" data-texto="Modo trabajo">Modo trabajo</button>
    <button type="button" data-texto="Pausa la música">Pausar música</button>
    <button type="button" data-texto="Siguiente canción">Siguiente canción</button>
    <button type="button" data-texto="¿Qué tengo hoy en el calendario?">Mi día</button>
    <button type="button" data-texto="Bloquea el PC">Bloquear PC</button>
  </nav>

  <footer class="pie">
    <form id="form" class="compositor" autocomplete="off">
      <input id="texto" type="text" maxlength="4000" placeholder="Escribe a Zenpas…" enterkeyhint="send" aria-label="Mensaje para Zenpas">
      <button type="submit" id="enviar" class="enviar" aria-label="Enviar">${ICONO_ENVIAR}</button>
    </form>
    <button type="button" id="hablar" class="hablar" aria-label="Mantén pulsado para hablar">
      <span class="hablar-anillo" aria-hidden="true"></span>${ICONO_MICRO}<span id="hablar-texto">Mantén pulsado para hablar</span>
    </button>
  </footer>
</div>

<div id="emparejar" class="emparejar" hidden>
  <canvas id="orbe-emparejar" width="220" height="220" aria-hidden="true"></canvas>
  <h1>Vincular con Zenpas</h1>
  <p id="emparejar-texto">En el PC abre <b>Ajustes › Celular › Emparejar celular</b> y escanea el código QR, o escribe aquí el código de 6 dígitos.</p>
  <form id="form-codigo" class="form-codigo" autocomplete="off">
    <input id="codigo" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="000000" aria-label="Código de 6 dígitos" autocomplete="one-time-code">
    <button type="submit" class="primario">Vincular</button>
  </form>
  <p class="tenue pequeno">La conexión es solo dentro de tu Wi-Fi. Este celular guardará una llave propia; puedes quitarla cuando quieras desde el PC.</p>
</div>

<div id="hoja" class="hoja" hidden role="dialog" aria-modal="true" aria-labelledby="hoja-titulo">
  <div class="hoja-panel">
    <h2 id="hoja-titulo">Zenpas en tu celular</h2>
    <p class="dispositivo" id="hoja-dispositivo"></p>
    <div class="nota-seguridad">
      <b>Las acciones delicadas se aprueban en el PC.</b>
      Enviar mensajes o correos, borrar archivos, ejecutar comandos y otras acciones peligrosas siempre piden confirmación en la pantalla del PC. Desde el celular no se pueden aprobar.
    </div>
    <ul class="consejos">
      <li><b>Hablar:</b> mantén pulsado el botón del micrófono y suéltalo al terminar.</li>
      <li><b>Leer en voz alta:</b> el altavoz de arriba hace que el celular lea cada respuesta.</li>
      <li><b>Instalar:</b> en el menú del navegador elige «Añadir a pantalla de inicio».</li>
    </ul>
    <div class="hoja-botones">
      <button type="button" id="btn-salir" class="peligro">Desvincular este celular</button>
      <button type="button" id="btn-cerrar-hoja" class="primario">Listo</button>
    </div>
  </div>
</div>

<div id="aviso" class="aviso" role="status" hidden></div>
<noscript><p class="sin-js">Zenpas necesita JavaScript.</p></noscript>
</body>
</html>
`

export const MANIFEST = JSON.stringify({
  name: 'Zenpas',
  short_name: 'Zenpas',
  description: 'Controla tu asistente Zenpas desde el celular',
  lang: 'es',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'portrait',
  background_color: '#02060b',
  theme_color: '#02060b',
  icons: [
    { src: '/icono-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icono-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icono-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
})
