/**
 * JavaScript de la web del celular (ES2017, sin dependencias). Se sirve tal cual desde /app.js.
 * Nota: se escribe sin plantillas de JS (comillas invertidas) para poder incrustarlo en String.raw.
 */
export const CLIENTE_JS = String.raw`(function () {
  'use strict';
  var CLAVE = 'zenpas-dispositivo';
  var CLAVE_LEER = 'zenpas-leer';
  var $ = function (id) { return document.getElementById(id); };

  var token = null;
  try { token = localStorage.getItem(CLAVE); } catch (e) { token = null; }
  var estadoServidor = { voz: false, dispositivo: '' };
  var estado = 'reposo';
  var actual = null; // burbuja de Zenpas en curso
  var leer = false;
  try { leer = localStorage.getItem(CLAVE_LEER) === '1'; } catch (e) { leer = false; }

  /* ───────── utilidades ───────── */
  function aviso(texto, error) {
    var a = $('aviso');
    a.textContent = texto;
    a.className = 'aviso' + (error ? ' error' : '');
    a.hidden = false;
    clearTimeout(aviso.t);
    aviso.t = setTimeout(function () { a.hidden = true; }, error ? 6000 : 3500);
  }
  function api(ruta, opciones) {
    opciones = opciones || {};
    var cab = opciones.headers || {};
    if (token) cab['Authorization'] = 'Bearer ' + token;
    if (opciones.json !== undefined) {
      cab['Content-Type'] = 'application/json';
      opciones.body = JSON.stringify(opciones.json);
    }
    return fetch(ruta, { method: opciones.method || 'GET', headers: cab, body: opciones.body, cache: 'no-store', credentials: 'omit' }).then(function (r) {
      if (r.status === 401 && ruta !== '/api/emparejar') { olvidar(); throw new Error('Este celular ya no está vinculado.'); }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || ('Error ' + r.status)); e.codigo = j.codigo; e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function olvidar() {
    token = null;
    try { localStorage.removeItem(CLAVE); } catch (e) { /* nada */ }
    mostrarEmparejar();
  }
  var TEXTOS = { reposo: 'En espera', escuchando: 'Escuchando', pensando: 'Pensando', hablando: 'Respondiendo', ejecutando: 'Ejecutando', error: 'Error', transcribiendo: 'Transcribiendo' };
  function ponerEstado(e) {
    estado = e;
    $('app').setAttribute('data-estado', e === 'transcribiendo' ? 'pensando' : e);
    $('estado-texto').textContent = TEXTOS[e] || '';
    if (e === 'error') setTimeout(function () { if (estado === 'error') ponerEstado('reposo'); }, 3500);
  }

  /* ───────── orbe (canvas) ───────── */
  var COLORES = { reposo: [56, 225, 255], escuchando: [61, 255, 168], pensando: [154, 123, 255], hablando: [56, 225, 255], ejecutando: [255, 191, 94], error: [255, 77, 94], transcribiendo: [154, 123, 255] };
  function orbe(canvas, fijo) {
    var ctx = canvas.getContext('2d');
    var color = [56, 225, 255];
    var energia = 0.3;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    function medir() {
      var r = canvas.getBoundingClientRect();
      var w = Math.max(60, Math.round((r.width || 200) * dpr));
      if (canvas.width !== w) { canvas.width = w; canvas.height = w; }
    }
    function dibujar(t) {
      medir();
      var e = fijo || estado;
      var obj = COLORES[e] || COLORES.reposo;
      for (var i = 0; i < 3; i++) color[i] += (obj[i] - color[i]) * 0.08;
      var objE = e === 'reposo' ? 0.3 : e === 'hablando' ? 0.75 + 0.25 * Math.sin(t / 90) * Math.sin(t / 37) : e === 'escuchando' ? 0.85 : 0.6;
      energia += (objE - energia) * 0.1;
      var W = canvas.width, c = W / 2, R = W * 0.3;
      var rgb = Math.round(color[0]) + ',' + Math.round(color[1]) + ',' + Math.round(color[2]);
      ctx.clearRect(0, 0, W, W);
      // halo
      var g = ctx.createRadialGradient(c, c, R * 0.1, c, c, R * 1.65);
      g.addColorStop(0, 'rgba(' + rgb + ',' + (0.42 * energia + 0.12) + ')');
      g.addColorStop(0.55, 'rgba(' + rgb + ',' + (0.12 * energia) + ')');
      g.addColorStop(1, 'rgba(' + rgb + ',0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(c, c, R * 1.65, 0, Math.PI * 2); ctx.fill();
      // núcleo con superficie ondulada
      ctx.beginPath();
      var n = 96;
      for (var k = 0; k <= n; k++) {
        var a = (k / n) * Math.PI * 2;
        var onda = Math.sin(a * 3 + t / 700) * 0.012 + Math.sin(a * 5 - t / 420) * 0.012 * energia + Math.sin(a * 8 + t / 240) * 0.008 * energia;
        var r = R * (0.78 + onda);
        var x = c + Math.cos(a) * r, y = c + Math.sin(a) * r;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      var g2 = ctx.createRadialGradient(c - R * 0.12, c - R * 0.16, R * 0.04, c, c, R * 0.82);
      g2.addColorStop(0, 'rgba(235,252,255,0.95)');
      g2.addColorStop(0.22 + 0.1 * energia, 'rgba(' + rgb + ',0.92)');
      g2.addColorStop(0.75, 'rgba(' + rgb + ',0.32)');
      g2.addColorStop(1, 'rgba(' + rgb + ',0.06)');
      ctx.fillStyle = g2;
      ctx.fill();
      // anillos HUD
      ctx.lineWidth = Math.max(1, W / 260);
      for (var j = 0; j < 3; j++) {
        var rr = R * (1.08 + j * 0.17);
        var giro = (t / (2600 + j * 900)) * (j % 2 ? -1 : 1) * (1 + energia);
        ctx.strokeStyle = 'rgba(' + rgb + ',' + (0.5 - j * 0.13) + ')';
        ctx.setLineDash(j === 1 ? [W / 90, W / 60] : j === 2 ? [W / 300, W / 40] : []);
        ctx.beginPath(); ctx.arc(c, c, rr, giro, giro + Math.PI * (j === 0 ? 1.4 : 2)); ctx.stroke();
      }
      ctx.setLineDash([]);
      // marcas cardinales
      ctx.strokeStyle = 'rgba(' + rgb + ',0.55)';
      for (var m = 0; m < 4; m++) {
        var am = m * Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(am) * R * 1.52, c + Math.sin(am) * R * 1.52);
        ctx.lineTo(c + Math.cos(am) * R * 1.62, c + Math.sin(am) * R * 1.62);
        ctx.stroke();
      }
      requestAnimationFrame(dibujar);
    }
    requestAnimationFrame(dibujar);
  }

  /* ───────── chat ───────── */
  function alFondo() { var ch = $('chat'); ch.scrollTop = ch.scrollHeight; }
  function burbuja(clase, texto, autor) {
    var v = $('vacio'); if (v) v.remove();
    $('app').classList.add('con-chat');
    var d = document.createElement('div');
    d.className = 'msg ' + clase;
    if (autor) { var s = document.createElement('span'); s.className = 'autor'; s.textContent = autor; d.appendChild(s); }
    var t = document.createElement('span'); t.className = 'cuerpo'; t.textContent = texto || '';
    d.appendChild(t);
    $('chat').appendChild(d);
    alFondo();
    return d;
  }
  function chipHerramienta(nombre) {
    var d = document.createElement('div');
    d.className = 'herramienta';
    d.textContent = nombre;
    // si la respuesta aún no tiene texto, la herramienta va antes que ella
    if (actual && !actual.querySelector('.cuerpo').textContent) $('chat').insertBefore(d, actual);
    else $('chat').appendChild(d);
    alFondo();
    return d;
  }
  var chips = {};
  function limpiarMarkdown(s) {
    return String(s || '').replace(/[*_#>~]+/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/<[^>]+>/g, '');
  }
  function hablar(texto) {
    if (!leer || !('speechSynthesis' in window)) return;
    try {
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(limpiarMarkdown(texto).slice(0, 3000));
      u.lang = 'es-ES';
      var voces = speechSynthesis.getVoices().filter(function (v) { return /^es/i.test(v.lang); });
      if (voces.length) u.voice = voces[0];
      u.onstart = function () { ponerEstado('hablando'); };
      u.onend = function () { if (estado === 'hablando') ponerEstado('reposo'); };
      speechSynthesis.speak(u);
    } catch (e) { /* sin síntesis */ }
  }
  function alEvento(ev) {
    if (ev.type === 'start') {
      actual = burbuja('zenpas escribiendo', '', 'Zenpas');
      ponerEstado('pensando');
    } else if (ev.type === 'token') {
      if (!actual) actual = burbuja('zenpas escribiendo', '', 'Zenpas');
      actual.querySelector('.cuerpo').textContent += ev.text;
      ponerEstado('hablando');
      alFondo();
    } else if (ev.type === 'tool-start') {
      chips[ev.id] = chipHerramienta(ev.name);
      ponerEstado('ejecutando');
    } else if (ev.type === 'tool-end') {
      var c = chips[ev.id];
      if (c) { c.classList.add(ev.ok ? 'ok' : 'fallo'); delete chips[ev.id]; }
      ponerEstado('pensando');
    } else if (ev.type === 'end') {
      if (!actual) actual = burbuja('zenpas', '', 'Zenpas');
      actual.querySelector('.cuerpo').textContent = ev.text;
      actual.classList.remove('escribiendo');
      actual = null;
      alFondo();
      ponerEstado('reposo');
      hablar(ev.text);
    } else if (ev.type === 'error') {
      if (actual) { actual.classList.remove('escribiendo'); actual = null; }
      burbuja('error', ev.error);
      ponerEstado('error');
    }
  }

  /* ───────── eventos (SSE leído con fetch para poder mandar Authorization) ───────── */
  var espera = 1000;
  var conexion = null;
  function marcarConexion(ok, texto) {
    $('conexion').className = 'punto ' + (ok === true ? 'ok' : ok === false ? 'mal' : '');
    $('conexion-texto').textContent = texto;
  }
  function conectar() {
    if (!token) return;
    if (conexion) { try { conexion.abort(); } catch (e) { /* nada */ } }
    var ctl = new AbortController();
    conexion = ctl;
    marcarConexion(null, 'conectando');
    fetch('/api/eventos', { headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' }, cache: 'no-store', signal: ctl.signal })
      .then(function (r) {
        if (r.status === 401) { olvidar(); throw new Error('sin-vincular'); }
        if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
        marcarConexion(true, 'conectado');
        espera = 1000;
        var lector = r.body.getReader();
        var dec = new TextDecoder();
        var resto = '';
        function leerTrozo() {
          return lector.read().then(function (p) {
            if (p.done) throw new Error('cerrado');
            resto += dec.decode(p.value, { stream: true });
            var partes = resto.split('\n\n');
            resto = partes.pop();
            partes.forEach(function (bloque) {
              var datos = bloque.split('\n').filter(function (l) { return l.indexOf('data:') === 0; }).map(function (l) { return l.slice(5).trim(); }).join('\n');
              if (!datos) return;
              try { alEvento(JSON.parse(datos)); } catch (e) { /* bloque inválido */ }
            });
            return leerTrozo();
          });
        }
        return leerTrozo();
      })
      .catch(function (e) {
        if (ctl.signal.aborted || !token) return;
        marcarConexion(false, 'sin conexión');
        setTimeout(conectar, espera);
        espera = Math.min(espera * 2, 15000);
      });
  }

  /* ───────── enviar ───────── */
  function enviar(texto) {
    texto = String(texto || '').trim();
    if (!texto) return;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    burbuja('usuario', texto, 'Tú');
    ponerEstado('pensando');
    api('/api/mensaje', { method: 'POST', json: { texto: texto } }).catch(function (e) {
      burbuja('error', e.message);
      ponerEstado('error');
    });
  }
  function actualizarEnviar() { $('enviar').disabled = !$('texto').value.trim(); }

  /* ───────── voz: mantener para hablar ───────── */
  var grabador = null, trozos = [], inicioGrabacion = 0, flujo = null, limite = null;
  function sinVoz() {
    aviso('La transcripción no está configurada en el PC. Usa el micrófono del teclado del celular (dictado) para escribir con la voz.', true);
    $('texto').focus();
  }
  function empezar(ev) {
    ev.preventDefault();
    if (grabador || $('hablar').classList.contains('ocupado')) return;
    if (!estadoServidor.voz) return sinVoz();
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      aviso('Este navegador no permite grabar aquí. Acepta el certificado de Zenpas o usa el dictado del teclado.', true);
      return;
    }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    try { $('hablar').setPointerCapture(ev.pointerId); } catch (e) { /* nada */ }
    $('hablar').classList.add('grabando');
    $('hablar-texto').textContent = 'Suelta para enviar';
    ponerEstado('escuchando');
    var pedido = Date.now();
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (s) {
      flujo = s;
      if (!$('hablar').classList.contains('grabando')) { parar(true); return; }
      var tipo = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].filter(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t); })[0];
      grabador = tipo ? new MediaRecorder(s, { mimeType: tipo }) : new MediaRecorder(s);
      trozos = [];
      inicioGrabacion = Date.now();
      grabador.ondataavailable = function (e) { if (e.data && e.data.size) trozos.push(e.data); };
      grabador.onstop = subir;
      grabador.start();
      limite = setTimeout(function () { terminar(); }, 60000);
      if (Date.now() - pedido > 1500) aviso('Micrófono listo. Mantén pulsado mientras hablas.');
    }).catch(function () {
      parar(true);
      aviso('No se pudo usar el micrófono. Revisa el permiso del navegador.', true);
    });
  }
  function parar(descartar) {
    clearTimeout(limite);
    $('hablar').classList.remove('grabando');
    $('hablar-texto').textContent = 'Mantén pulsado para hablar';
    if (flujo) { flujo.getTracks().forEach(function (t) { t.stop(); }); flujo = null; }
    if (descartar) { grabador = null; if (estado === 'escuchando') ponerEstado('reposo'); }
  }
  function terminar() {
    if (!grabador) { parar(true); return; }
    var g = grabador;
    if (Date.now() - inicioGrabacion < 400) { g.onstop = null; try { g.stop(); } catch (e) { /* nada */ } parar(true); aviso('Mantén pulsado mientras hablas.'); return; }
    try { g.stop(); } catch (e) { parar(true); }
    parar(false);
  }
  function subir() {
    var g = grabador; grabador = null;
    var blob = new Blob(trozos, { type: (g && g.mimeType) || 'audio/webm' });
    trozos = [];
    if (!blob.size) { ponerEstado('reposo'); return; }
    ponerEstado('transcribiendo');
    $('hablar').classList.add('ocupado');
    $('hablar-texto').textContent = 'Transcribiendo…';
    api('/api/voz', { method: 'POST', body: blob, headers: { 'Content-Type': blob.type.split(';')[0] || 'audio/webm' } })
      .then(function (j) {
        if (j.texto) { burbuja('usuario', j.texto, 'Tú (voz)'); ponerEstado('pensando'); }
        else { aviso('No te entendí. Inténtalo de nuevo.'); ponerEstado('reposo'); }
      })
      .catch(function (e) {
        if (e.codigo === 'sin-transcripcion') { estadoServidor.voz = false; sinVoz(); ponerEstado('reposo'); }
        else { aviso(e.message, true); ponerEstado('error'); }
      })
      .then(function () {
        $('hablar').classList.remove('ocupado');
        $('hablar-texto').textContent = 'Mantén pulsado para hablar';
      });
  }

  /* ───────── pantallas ───────── */
  var orbeEmparejarListo = false, orbePrincipalListo = false;
  function mostrarEmparejar(texto) {
    $('app').hidden = true;
    $('hoja').hidden = true;
    $('emparejar').hidden = false;
    if (texto) $('emparejar-texto').textContent = texto;
    if (!orbeEmparejarListo) { orbeEmparejarListo = true; orbe($('orbe-emparejar'), 'reposo'); }
    if (conexion) { try { conexion.abort(); } catch (e) { /* nada */ } }
  }
  function mostrarPrincipal() {
    $('emparejar').hidden = true;
    $('app').hidden = false;
    if (!orbePrincipalListo) { orbePrincipalListo = true; orbe($('orbe')); }
    api('/api/estado').then(function (j) {
      estadoServidor = j;
      $('hoja-dispositivo').textContent = 'Este celular: ' + (j.dispositivo || '');
    }).catch(function () { /* sin conexión: se reintenta con los eventos */ });
    conectar();
  }
  function canjear(cuerpo) {
    return api('/api/emparejar', { method: 'POST', json: cuerpo }).then(function (j) {
      token = j.token;
      try { localStorage.setItem(CLAVE, token); } catch (e) { /* sin almacenamiento */ }
      mostrarPrincipal();
      aviso('Listo: este celular quedó vinculado con Zenpas.');
    });
  }

  /* ───────── arranque ───────── */
  document.addEventListener('DOMContentLoaded', function () {
    var p = null;
    try { p = new URL(location.href).searchParams.get('p'); } catch (e) { p = null; }
    // el token de emparejamiento no debe quedarse en el historial ni en la barra
    if (p || location.search) history.replaceState(null, '', '/');

    $('btn-leer').setAttribute('aria-pressed', leer ? 'true' : 'false');
    $('btn-leer').addEventListener('click', function () {
      leer = !leer;
      try { localStorage.setItem(CLAVE_LEER, leer ? '1' : '0'); } catch (e) { /* nada */ }
      $('btn-leer').setAttribute('aria-pressed', leer ? 'true' : 'false');
      if (!leer && 'speechSynthesis' in window) speechSynthesis.cancel();
      aviso(leer ? 'El celular leerá las respuestas en voz alta.' : 'Lectura en voz alta desactivada.');
    });
    $('btn-nueva').addEventListener('click', function () {
      api('/api/nueva', { method: 'POST', json: {} }).then(function () {
        $('chat').replaceChildren();
        $('app').classList.remove('con-chat');
        aviso('Nueva conversación.');
      }).catch(function (e) { aviso(e.message, true); });
    });
    $('btn-info').addEventListener('click', function () { $('hoja').hidden = false; });
    $('btn-cerrar-hoja').addEventListener('click', function () { $('hoja').hidden = true; });
    $('hoja').addEventListener('click', function (e) { if (e.target === $('hoja')) $('hoja').hidden = true; });
    $('btn-salir').addEventListener('click', function () {
      if (!confirm('¿Desvincular este celular de Zenpas?')) return;
      api('/api/salir', { method: 'POST', json: {} }).catch(function () { /* igual se olvida */ }).then(function () { olvidar(); });
    });
    $('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var t = $('texto').value;
      $('texto').value = '';
      actualizarEnviar();
      enviar(t);
    });
    $('texto').addEventListener('input', actualizarEnviar);
    actualizarEnviar();
    Array.prototype.forEach.call(document.querySelectorAll('#rapidas button'), function (b) {
      b.addEventListener('click', function () { enviar(b.getAttribute('data-texto')); });
    });
    var h = $('hablar');
    h.addEventListener('pointerdown', empezar);
    h.addEventListener('pointerup', terminar);
    h.addEventListener('pointercancel', terminar);
    h.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    $('form-codigo').addEventListener('submit', function (e) {
      e.preventDefault();
      var c = $('codigo').value.replace(/\D/g, '');
      if (c.length !== 6) { aviso('El código tiene 6 dígitos.', true); return; }
      canjear({ codigo: c }).catch(function (err) { aviso(err.message, true); });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && token && $('conexion').className.indexOf('ok') < 0) conectar(); });

    if (p) {
      canjear({ token: p }).catch(function (err) {
        if (token) { mostrarPrincipal(); aviso(err.message, true); }
        else mostrarEmparejar(err.message + ' Genera otro código en el PC o escribe aquí el de 6 dígitos.');
      });
    } else if (token) {
      mostrarPrincipal();
    } else {
      mostrarEmparejar();
    }
  });
})();
`
