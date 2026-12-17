/**
 * Scripts que se inyectan en la página (mundo aislado de Electron: comparte el DOM pero no las variables
 * ni los prototipos de la página, así una web no puede manipularlos).
 *
 * Regla de seguridad: los parámetros (texto del modelo, selectores…) SOLO entran en el script a través de
 * JSON.stringify; nunca se concatena texto sin escapar.
 */
import { PATRON_AUTOCOMPLETE_SENSIBLE, PATRON_SENSIBLE } from './helpers'
import type { Direccion, ObjetivoNormalizado } from './tipos'

/** Mundo aislado propio (0 es la página y 999 el de contextIsolation de Electron). */
export const MUNDO_AISLADO = 4711

export const ATRIBUTO_ID = 'data-zenpas-id'
export const MAX_ELEMENTOS = 150
export const MAX_TEXTO = 10_000

/** Biblioteca común que se antepone a cada acción. JavaScript plano (ES2020), sin backticks. */
const NUCLEO = `
'use strict';
var ATTR = ${JSON.stringify(ATRIBUTO_ID)};
var RE_SENSIBLE = new RegExp(${JSON.stringify(PATRON_SENSIBLE)}, 'i');
var RE_AUTOCOMPLETE = new RegExp(${JSON.stringify(PATRON_AUTOCOMPLETE_SENSIBLE)}, 'i');
var SEL_INTERACTIVO = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=combobox],[role=textbox],[role=searchbox],[contenteditable=""],[contenteditable=true],[onclick]';
function limpiar(t) { return String(t == null ? '' : t).replace(/\\s+/g, ' ').trim(); }
function recortar(t, n) { t = limpiar(t); return t.length > n ? t.slice(0, n - 1) + '\\u2026' : t; }
function normalizar(t) { return limpiar(t).toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, ''); }
function visible(el) {
  if (!el || !el.isConnected || !el.getBoundingClientRect) return false;
  var r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  if (el.checkVisibility) return el.checkVisibility({ visibilityProperty: true, opacityProperty: false });
  var cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none';
}
function enVista(el) {
  var r = el.getBoundingClientRect();
  return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}
function etiqueta(el) {
  var t = el.getAttribute('aria-label');
  if (!t) {
    var lb = el.getAttribute('aria-labelledby');
    if (lb) t = lb.split(/\\s+/).map(function (id) { var x = document.getElementById(id); return x ? x.textContent : ''; }).join(' ');
  }
  var tag = el.tagName.toLowerCase();
  if (!limpiar(t) && el.labels && el.labels.length) t = Array.prototype.map.call(el.labels, function (l) { return l.innerText || l.textContent; }).join(' ');
  if (!limpiar(t) && (tag === 'input' || tag === 'textarea')) t = el.getAttribute('placeholder');
  if (!limpiar(t) && tag === 'input' && /^(submit|button|reset)$/i.test(el.type)) t = el.value;
  if (!limpiar(t) && tag === 'select') { var op = el.options[el.selectedIndex]; t = op ? op.text : ''; }
  if (!limpiar(t) && tag !== 'input' && tag !== 'textarea' && tag !== 'select') t = (el.innerText || el.textContent || '').slice(0, 400);
  if (!limpiar(t)) { var img = el.querySelector && el.querySelector('img[alt]'); if (img) t = img.getAttribute('alt'); }
  if (!limpiar(t)) t = el.getAttribute('title') || el.getAttribute('name') || el.getAttribute('placeholder') || '';
  return recortar(t, 100);
}
function tipoDe(el) {
  var tag = el.tagName.toLowerCase();
  var role = (el.getAttribute('role') || '').toLowerCase();
  if (tag === 'a') return 'enlace';
  if (tag === 'button' || role === 'button') return 'botón';
  if (tag === 'select') return 'lista desplegable';
  if (tag === 'textarea') return 'área de texto';
  if (tag === 'input') {
    var ty = (el.getAttribute('type') || 'text').toLowerCase();
    if (ty === 'checkbox') return 'casilla';
    if (ty === 'radio') return 'opción';
    if (/^(submit|button|reset|image)$/.test(ty)) return 'botón';
    return 'campo ' + ty;
  }
  if (el.isContentEditable || role === 'textbox' || role === 'searchbox') return 'campo editable';
  if (tag === 'summary') return 'desplegable';
  if (role === 'link') return 'enlace';
  if (role === 'checkbox' || role === 'switch') return 'casilla';
  if (role) return role;
  return 'elemento clicable';
}
function esEditable(el) {
  var tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') return !/^(checkbox|radio|submit|button|reset|image|file|range|color|hidden)$/i.test(el.getAttribute('type') || 'text');
  return !!el.isContentEditable;
}
function sensible(el) {
  var tag = el.tagName.toLowerCase();
  if (tag !== 'input' && tag !== 'textarea' && !el.isContentEditable) return false;
  if ((el.getAttribute('type') || '').toLowerCase() === 'password') return true;
  if (tag === 'input' && el.type === 'password') return true;
  if (RE_AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '')) return true;
  var datos = [el.getAttribute('name'), el.id, el.getAttribute('placeholder'), etiqueta(el)];
  for (var i = 0; i < datos.length; i++) if (datos[i] && RE_SENSIBLE.test(datos[i])) return true;
  return false;
}
var siguiente = null;
function nuevoId() {
  var raiz = document.documentElement;
  if (siguiente === null) {
    siguiente = Number(raiz.getAttribute('data-zenpas-siguiente')) || 1;
    var marcados = document.querySelectorAll('[' + ATTR + ']');
    for (var i = 0; i < marcados.length; i++) { var v = Number(marcados[i].getAttribute(ATTR)); if (v >= siguiente) siguiente = v + 1; }
  }
  var n = siguiente++;
  raiz.setAttribute('data-zenpas-siguiente', String(siguiente));
  return n;
}
function idDe(el, vistos) {
  var v = el.getAttribute(ATTR);
  var n = v && /^\\d+$/.test(v) ? Number(v) : 0;
  if (!n || (vistos && vistos.has(n))) { n = nuevoId(); el.setAttribute(ATTR, String(n)); }
  if (vistos) vistos.add(n);
  return n;
}
function interactivos() {
  var lista = document.querySelectorAll(SEL_INTERACTIVO);
  var out = [];
  for (var i = 0; i < lista.length; i++) {
    var el = lista[i];
    if (!visible(el)) continue;
    if (el.closest('[aria-hidden="true"]')) continue;
    var padre = el.parentElement && el.parentElement.closest('a[href],button,[role=button],[role=link]');
    if (padre && padre !== el && visible(padre) && !esEditable(el)) continue;
    out.push(el);
  }
  return out;
}
function primeroVisible(lista) {
  for (var i = 0; i < lista.length; i++) if (visible(lista[i])) return lista[i];
  return lista.length ? lista[0] : null;
}
function resolver(obj) {
  if (obj.indice != null) {
    var porId = document.querySelectorAll('[' + ATTR + '="' + Number(obj.indice) + '"]');
    if (!porId.length) return { error: 'No encuentro el elemento [' + Number(obj.indice) + ']. La página pudo cambiar: vuelve a leerla con navegador_leer.' };
    return { el: primeroVisible(porId) };
  }
  if (obj.selector != null) {
    try { var s = document.querySelectorAll(obj.selector); if (!s.length) return { error: 'Ningún elemento coincide con el selector CSS indicado.' }; return { el: primeroVisible(s) }; }
    catch (e) { return { error: 'El selector CSS no es válido.' }; }
  }
  var q = normalizar(obj.texto);
  if (!q) return { error: 'Texto vacío.' };
  var cands = interactivos();
  var exactos = [], empiezan = [], contienen = [];
  for (var i = 0; i < cands.length; i++) {
    var c = cands[i];
    var et = normalizar(etiqueta(c));
    var extra = normalizar([c.getAttribute('placeholder'), c.getAttribute('name'), c.getAttribute('title'), c.getAttribute('aria-label')].join(' '));
    if (et === q) exactos.push(c);
    else if (et.indexOf(q) === 0) empiezan.push(c);
    else if (et.indexOf(q) >= 0 || extra.indexOf(q) >= 0) contienen.push(c);
  }
  var elegido = exactos[0] || empiezan[0] || contienen[0];
  if (elegido) return { el: elegido, ambiguo: (exactos.length || empiezan.length || contienen.length) > 1 };
  // texto en un elemento no interactivo (p. ej. un div con manejador de clic): el más pequeño que lo contenga
  var todos = document.body ? document.body.getElementsByTagName('*') : [];
  var mejor = null, mejorLargo = Infinity;
  for (var j = 0; j < todos.length && j < 8000; j++) {
    var t = todos[j];
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HTML|BODY|HEAD)$/.test(t.tagName)) continue;
    var txt = t.innerText;
    if (!txt || txt.length > 300) continue;
    var nt = normalizar(txt);
    if ((nt === q || nt.indexOf(q) >= 0) && nt.length < mejorLargo && visible(t)) { mejor = t; mejorLargo = nt.length; }
  }
  if (mejor) return { el: mejor };
  try { var s2 = document.querySelectorAll(obj.texto); if (s2.length) return { el: primeroVisible(s2) }; } catch (e) { /* no era un selector */ }
  return { error: 'No encuentro ningún elemento con el texto «' + recortar(obj.texto, 80) + '». Usa navegador_leer para ver la lista numerada.' };
}
function describir(el) {
  return { id: idDe(el, null), tipo: tipoDe(el), etiqueta: etiqueta(el) };
}
`

/** Envuelve una acción: (function(){ NUCLEO; return (cuerpo)(params) })() con los parámetros en JSON. */
function construir(cuerpo: string, params: unknown): string {
  return `(function () {${NUCLEO}\nvar P = ${JSON.stringify(params ?? null)};\ntry { return (${cuerpo})(P); } catch (e) { return { error: 'Error en la página: ' + (e && e.message ? e.message : String(e)) }; }\n})()`
}

/* ───────────────────────── Leer ───────────────────────── */

const CUERPO_LEER = `function (P) {
  var OMITIR = /^(script|style|noscript|template|svg|canvas|iframe|object|embed|nav|footer|aside|button|select|textarea|input|dialog|menu)$/;
  var INLINE = /^(a|span|strong|em|b|i|u|code|small|label|time|abbr|cite|mark|sub|sup|q|s|br|img|font|bdi|bdo|data|kbd|var|wbr)$/;
  var partes = [], total = 0, vistos = new Set();
  function agregar(t) {
    t = limpiar(t);
    if (!t || !/[\\p{L}\\p{N}]/u.test(t) || vistos.has(t)) return;
    vistos.add(t); partes.push(t); total += t.length + 1;
  }
  var candidatos = document.querySelectorAll('main,article,[role=main],#content,#main');
  var raiz = document.body, mejor = 0;
  for (var i = 0; i < candidatos.length; i++) {
    var l = (candidatos[i].innerText || '').length;
    if (l > mejor && visible(candidatos[i])) { mejor = l; raiz = candidatos[i]; }
  }
  if (mejor < 300) raiz = document.body;
  function recorrer(el, esRaiz) {
    if (total > P.max) return;
    var tag = el.tagName.toLowerCase();
    if (!esRaiz && (OMITIR.test(tag) || (tag === 'header' && raiz === document.body))) return;
    if (el.getAttribute('aria-hidden') === 'true' || el.hidden) return;
    if (el.checkVisibility && !el.checkVisibility()) return;
    if (/^h[1-6]$/.test(tag)) { agregar('#'.repeat(Number(tag.charAt(1))) + ' ' + limpiar(el.innerText)); return; }
    if (/^(p|blockquote|pre|figcaption|dt|dd|caption|address)$/.test(tag)) { agregar(el.innerText); return; }
    if (tag === 'li' && !el.querySelector('ul,ol,table,p,div')) { agregar('- ' + limpiar(el.innerText)); return; }
    if (tag === 'table') {
      var filas = el.rows || [];
      for (var f = 0; f < filas.length && f < 60 && total <= P.max; f++) {
        var celdas = [];
        for (var c = 0; c < filas[f].cells.length; c++) celdas.push(recortar(filas[f].cells[c].innerText, 120));
        agregar('| ' + celdas.join(' | ') + ' |');
      }
      if (filas.length > 60) agregar('(tabla de ' + filas.length + ' filas, recortada)');
      return;
    }
    var buffer = '';
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (total > P.max) break;
      if (n.nodeType === 3) buffer += n.nodeValue;
      else if (n.nodeType === 1) {
        var t2 = n.tagName.toLowerCase();
        if (INLINE.test(t2)) {
          if (t2 === 'br') buffer += ' ';
          else if (!(n.checkVisibility && !n.checkVisibility())) buffer += ' ' + (t2 === 'img' ? '' : (n.innerText || '')) + ' ';
        } else {
          if (limpiar(buffer)) { agregar(buffer); buffer = ''; }
          recorrer(n, false);
        }
      }
    }
    if (limpiar(buffer)) agregar(buffer);
  }
  if (raiz) recorrer(raiz, true);
  var texto = partes.join('\\n');
  if (texto.length < 200 && document.body) texto = limpiar(document.body.innerText);
  var truncado = texto.length > P.max;
  if (truncado) texto = texto.slice(0, P.max);

  var lista = interactivos();
  var marcadoVista = lista.map(enVista);
  var elegidos = lista;
  if (lista.length > P.maxElementos) {
    var dentro = [], fuera = [];
    lista.forEach(function (el, k) { (marcadoVista[k] ? dentro : fuera).push(k); });
    var indices = dentro.slice(0, P.maxElementos).concat(fuera.slice(0, Math.max(0, P.maxElementos - dentro.length)));
    indices.sort(function (a, b) { return a - b; });
    elegidos = indices.map(function (k) { return lista[k]; });
  }
  var ids = new Set();
  var elementos = elegidos.map(function (el) {
    var tag = el.tagName.toLowerCase();
    var e = { id: idDe(el, ids), tipo: tipoDe(el), etiqueta: etiqueta(el), enVista: enVista(el) };
    var sens = sensible(el);
    if (sens) e.sensible = true;
    if ((tag === 'input' || tag === 'textarea') && !sens && esEditable(el) && el.value) e.valor = recortar(el.value, 80);
    if (tag === 'select' && el.selectedIndex >= 0 && el.options[el.selectedIndex]) e.valor = recortar(el.options[el.selectedIndex].text, 80);
    if (tag === 'input' && /^(checkbox|radio)$/i.test(el.type)) e.marcado = !!el.checked;
    else if (el.getAttribute('aria-checked')) e.marcado = el.getAttribute('aria-checked') === 'true';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') e.deshabilitado = true;
    if (tag === 'a') { var h = el.getAttribute('href') || ''; if (h && !/^javascript:/i.test(h) && h !== '#') e.href = recortar(el.href, 120); }
    return e;
  });
  var se = document.scrollingElement || document.documentElement;
  return {
    titulo: limpiar(document.title), url: location.href, texto: texto, truncado: truncado,
    elementos: elementos, totalElementos: lista.length,
    desplazamiento: { y: Math.round(se.scrollTop), alto: Math.round(se.scrollHeight), vista: innerHeight }
  };
}`

export function scriptLeer(max = MAX_TEXTO, maxElementos = MAX_ELEMENTOS): string {
  return construir(CUERPO_LEER, { max, maxElementos })
}

/* ───────────────────────── Clic ───────────────────────── */

const CUERPO_PREPARAR_CLIC = `function (P) {
  var r = resolver(P.objetivo);
  if (r.error) return { error: r.error };
  var el = r.el;
  if (el.disabled) return { error: 'El elemento «' + etiqueta(el) + '» está deshabilitado.' };
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  var rect = el.getBoundingClientRect();
  var x = rect.left + Math.min(rect.width / 2, Math.max(1, rect.width - 2));
  var y = rect.top + Math.min(rect.height / 2, Math.max(1, rect.height - 2));
  var golpe = document.elementFromPoint(x, y);
  var libre = !!golpe && (golpe === el || el.contains(golpe) || (golpe.tagName === 'LABEL' && golpe.control === el));
  var d = describir(el);
  return { ok: true, id: d.id, tipo: d.tipo, etiqueta: d.etiqueta, ambiguo: !!r.ambiguo, x: x, y: y, libre: libre && visible(el) && x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight };
}`

export function scriptPrepararClic(objetivo: ObjetivoNormalizado): string {
  return construir(CUERPO_PREPARAR_CLIC, { objetivo })
}

/** Clic programático (cuando otro elemento tapa el objetivo o no hay coordenadas válidas). */
const CUERPO_CLIC_DIRECTO = `function (P) {
  var r = resolver(P.objetivo);
  if (r.error) return { error: r.error };
  if (r.el.focus) try { r.el.focus({ preventScroll: true }); } catch (e) { /* no enfocable */ }
  r.el.click();
  return { ok: true };
}`

export function scriptClicDirecto(objetivo: ObjetivoNormalizado): string {
  return construir(CUERPO_CLIC_DIRECTO, { objetivo })
}

/* ───────────────────────── Escribir ───────────────────────── */

/**
 * Prepara la escritura: localiza el campo, comprueba que no es sensible, lo enfoca y selecciona su
 * contenido (para reemplazarlo). Las listas <select> se resuelven aquí mismo eligiendo la opción.
 */
const CUERPO_PREPARAR_ESCRITURA = `function (P) {
  var r = resolver(P.objetivo);
  if (r.error) return { error: r.error };
  var el = r.el;
  var tag = el.tagName.toLowerCase();
  if (tag === 'label' && el.control) { el = el.control; tag = el.tagName.toLowerCase(); }
  if (!esEditable(el) && tag !== 'select') {
    var interno = el.querySelector && el.querySelector('input:not([type=hidden]),textarea,[contenteditable=""],[contenteditable=true]');
    if (interno && esEditable(interno)) { el = interno; tag = el.tagName.toLowerCase(); }
  }
  var d = describir(el);
  if (sensible(el)) return { ok: false, sensible: true, id: d.id, etiqueta: d.etiqueta };
  if (el.disabled || el.readOnly) return { error: 'El campo «' + d.etiqueta + '» está deshabilitado o es de solo lectura.' };
  if (tag === 'select') {
    var q = normalizar(P.texto), elegido = -1;
    for (var i = 0; i < el.options.length && elegido < 0; i++) if (normalizar(el.options[i].text) === q || normalizar(el.options[i].value) === q) elegido = i;
    for (var j = 0; j < el.options.length && elegido < 0; j++) if (normalizar(el.options[j].text).indexOf(q) >= 0) elegido = j;
    if (elegido < 0) return { error: 'La lista «' + d.etiqueta + '» no tiene la opción «' + recortar(P.texto, 60) + '». Opciones: ' + Array.prototype.slice.call(el.options, 0, 30).map(function (o) { return limpiar(o.text); }).join(', ') };
    el.selectedIndex = elegido;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, hecho: true, id: d.id, tipo: d.tipo, etiqueta: d.etiqueta, valor: el.options[elegido].text };
  }
  if (!esEditable(el)) return { error: 'El elemento «' + d.etiqueta + '» (' + d.tipo + ') no admite texto. Usa navegador_clic para pulsarlo.' };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  el.focus({ preventScroll: true });
  if (el.isContentEditable) {
    var rango = document.createRange(); rango.selectNodeContents(el);
    var sel = getSelection(); sel.removeAllRanges(); sel.addRange(rango);
  } else {
    try { el.select(); } catch (e) { /* tipos sin selección */ }
    try { if (el.value && el.selectionStart === el.selectionEnd) el.setSelectionRange(0, el.value.length); } catch (e) { /* email/number */ }
  }
  return { ok: true, id: d.id, tipo: d.tipo, etiqueta: d.etiqueta, enfocado: document.activeElement === el };
}`

export function scriptPrepararEscritura(objetivo: ObjetivoNormalizado, texto: string): string {
  return construir(CUERPO_PREPARAR_ESCRITURA, { objetivo, texto })
}

/** Lee el valor actual del campo (para verificar la escritura). Nunca devuelve el de un campo sensible. */
const CUERPO_VALOR = `function (P) {
  var r = resolver(P.objetivo);
  if (r.error) return { error: r.error };
  var el = r.el;
  if (sensible(el)) return { ok: true, sensible: true };
  var v = el.isContentEditable ? (el.innerText || '') : String(el.value == null ? '' : el.value);
  return { ok: true, valor: v, enfocado: document.activeElement === el };
}`

export function scriptValor(objetivo: ObjetivoNormalizado): string {
  return construir(CUERPO_VALOR, { objetivo })
}

/**
 * Alternativa si insertText no surtió efecto: asigna el valor con el setter nativo (el mundo aislado no ve
 * los envoltorios de React, así su «value tracker» detecta el cambio) y dispara input/change.
 */
const CUERPO_FIJAR_VALOR = `function (P) {
  var r = resolver(P.objetivo);
  if (r.error) return { error: r.error };
  var el = r.el;
  if (sensible(el)) return { ok: false, sensible: true };
  if (el.isContentEditable) {
    el.focus();
    el.textContent = P.texto;
  } else {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, P.texto); else el.value = P.texto;
  }
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: P.texto }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true };
}`

export function scriptFijarValor(objetivo: ObjetivoNormalizado, texto: string): string {
  return construir(CUERPO_FIJAR_VALOR, { objetivo, texto })
}

/** ¿El elemento con foco es sensible? (se comprueba justo antes de pulsar teclas o insertar texto). */
const CUERPO_FOCO_SENSIBLE = `function () {
  var el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  return { ok: true, sensible: !!el && el !== document.body && sensible(el) };
}`

export function scriptFocoSensible(): string {
  return construir(CUERPO_FOCO_SENSIBLE, null)
}

/* ───────────────────────── Desplazar ───────────────────────── */

const CUERPO_DESPLAZAR = `function (P) {
  var se = document.scrollingElement || document.documentElement;
  var paso = Math.round(innerHeight * 0.85);
  if (P.direccion === 'abajo') scrollBy({ top: paso, behavior: 'instant' });
  else if (P.direccion === 'arriba') scrollBy({ top: -paso, behavior: 'instant' });
  else if (P.direccion === 'inicio') scrollTo({ top: 0, behavior: 'instant' });
  else if (P.direccion === 'fin') scrollTo({ top: se.scrollHeight, behavior: 'instant' });
  return { ok: true, y: Math.round(se.scrollTop), alto: Math.round(se.scrollHeight), vista: innerHeight };
}`

export function scriptDesplazar(direccion: Direccion): string {
  return construir(CUERPO_DESPLAZAR, { direccion })
}
