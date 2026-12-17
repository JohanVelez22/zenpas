/**
 * Navegador de Zenpas: una ventana de Chromium propia, visible para el usuario, que el asistente controla
 * (abrir, leer, clic, escribir, teclas, desplazar, captura) como los agentes de navegador comerciales.
 *
 * Seguridad:
 *  - sesión persistente separada (persist:zenpas-navegador), sandbox, contextIsolation, sin Node ni preload
 *  - solo se navega a http/https; nada de file:, javascript:, data:, chrome:…
 *  - la página no puede abrir ventanas nuevas (se abren en la misma)
 *  - permisos denegados salvo pantalla completa y escribir en el portapapeles
 *  - los scripts se ejecutan en un mundo aislado y reciben los parámetros solo vía JSON
 *  - Zenpas nunca escribe en campos de contraseña ni de tarjeta
 */
import { app, BrowserWindow, session as sesiones, type Session, type WebContents } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { BrowserStatus } from '@shared/types'
import { esUrlNavegable, interpretarObjetivo, limpiarUserAgent, nombreDescargaSeguro, normalizarDestino, normalizarTecla, recortar } from './helpers'
import {
  MUNDO_AISLADO,
  scriptClicDirecto,
  scriptDesplazar,
  scriptFijarValor,
  scriptFocoSensible,
  scriptLeer,
  scriptPrepararClic,
  scriptPrepararEscritura,
  scriptValor
} from './scripts'
import { ErrorNavegador, type Descarga, type Direccion, type Navegador, type Objetivo, type ObjetivoNormalizado, type OpcionesNavegador, type ResultadoLectura } from './tipos'

export const PARTICION = 'persist:zenpas-navegador'
const PERMISOS_PERMITIDOS = new Set(['fullscreen', 'clipboard-sanitized-write'])
const TIEMPO_SCRIPT = 15_000
const TIEMPO_CARGA = 30_000
const MAX_DESCARGAS = 10
const TECLAS_NAVEGACION = new Set(['Enter', 'Tab', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown'])

export const MENSAJE_CAMPO_SENSIBLE =
  'Ese campo es una contraseña o un dato de tarjeta. Por seguridad Zenpas nunca escribe contraseñas ni números de tarjeta: ' +
  'pide al usuario que lo escriba él mismo en la ventana del Navegador de Zenpas y que te avise cuando termine.'

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function conTiempo<T>(p: Promise<T>, ms: number, mensaje: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<never>((_, rej) => {
      t = setTimeout(() => rej(new ErrorNavegador(mensaje, 'tiempo')), ms)
    })
  ])
}

/** Configura la sesión una sola vez por proceso (permisos, descargas, user agent). */
const sesionesConfiguradas = new WeakSet<Session>()

export function crearNavegador(opts: OpcionesNavegador): Navegador {
  const buscador = opts.buscador ?? 'google'
  let win: BrowserWindow | null = null
  type ErrorCarga = { url: string; descripcion: string; codigo: number }
  let ultimoErrorCarga: ErrorCarga | null = null
  const oyentes = new Set<(s: BrowserStatus) => void>()
  const listaDescargas: Descarga[] = []

  const status = (): BrowserStatus => {
    if (!win || win.isDestroyed()) return { open: false, url: '', title: '' }
    const wc = win.webContents
    return { open: true, url: wc.getURL(), title: wc.getTitle() }
  }
  const emitir = (): void => {
    const s = status()
    for (const cb of oyentes) {
      try {
        cb(s)
      } catch (e) {
        console.warn('[zenpas] navegador: oyente de estado', e)
      }
    }
  }

  function registrarDescarga(d: Descarga): Descarga {
    listaDescargas.unshift(d)
    if (listaDescargas.length > MAX_DESCARGAS) listaDescargas.length = MAX_DESCARGAS
    return d
  }

  function configurarSesion(ses: Session): void {
    if (sesionesConfiguradas.has(ses)) return
    sesionesConfiguradas.add(ses)
    ses.setUserAgent(limpiarUserAgent(ses.getUserAgent() || app.userAgentFallback))
    ses.setPermissionRequestHandler((_wc, permiso, cb) => cb(PERMISOS_PERMITIDOS.has(permiso)))
    ses.setPermissionCheckHandler((_wc, permiso) => PERMISOS_PERMITIDOS.has(permiso))
    ses.setDevicePermissionHandler(() => false)
    ses.on('will-download', (_e, item) => {
      let carpeta: string
      try {
        carpeta = app.getPath('downloads')
      } catch {
        carpeta = join(app.getPath('home'), 'Downloads')
      }
      const nombre = nombreDescargaSeguro(item.getFilename())
      const ext = extname(nombre)
      const base = ext ? nombre.slice(0, -ext.length) : nombre
      let ruta = join(carpeta, nombre)
      for (let i = 1; existsSync(ruta) && i < 1000; i++) ruta = join(carpeta, `${base} (${i})${ext}`)
      item.setSavePath(ruta)
      const d = registrarDescarga({ nombre: nombre, ruta, estado: 'en curso' })
      item.once('done', (_ev, estado) => {
        d.estado = estado === 'completed' ? 'completada' : estado === 'cancelled' ? 'cancelada' : 'interrumpida'
      })
    })
  }

  function crearVentana(): BrowserWindow {
    const ses = sesiones.fromPartition(PARTICION)
    configurarSesion(ses)
    const w = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 480,
      minHeight: 360,
      show: false,
      title: 'Navegador de Zenpas',
      backgroundColor: '#ffffff',
      autoHideMenuBar: true,
      ...(opts.icono ? { icon: opts.icono } : {}),
      webPreferences: {
        session: ses,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        navigateOnDragDrop: false,
        spellcheck: false,
        // alert()/confirm() bloquearían los scripts del asistente: se desactivan
        disableDialogs: true,
        safeDialogs: true
      }
    })
    w.setMenuBarVisibility(false)
    const wc = w.webContents
    // Mantener el título «Navegador de Zenpas — <página>»
    w.on('page-title-updated', (e, titulo) => {
      e.preventDefault()
      w.setTitle(titulo ? `${recortar(titulo, 120)} — Navegador de Zenpas` : 'Navegador de Zenpas')
      emitir()
    })
    // La página nunca abre ventanas nuevas: el destino se carga en la misma ventana.
    wc.setWindowOpenHandler(({ url }) => {
      if (esUrlNavegable(url) && url !== 'about:blank') setImmediate(() => void navegarA(url).catch(() => undefined))
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e) => {
      if (!esUrlNavegable(e.url)) e.preventDefault()
    })
    wc.on('will-redirect', (e) => {
      if (e.isMainFrame && !esUrlNavegable(e.url)) e.preventDefault()
    })
    // beforeunload no debe bloquear al asistente ni al cierre
    wc.on('will-prevent-unload', (e) => e.preventDefault())
    wc.on('did-fail-load', (_e, codigo, descripcion, url, principal) => {
      if (principal && codigo !== -3) ultimoErrorCarga = { url, descripcion, codigo }
    })
    wc.on('did-navigate', emitir)
    wc.on('did-navigate-in-page', emitir)
    // Sin DevTools ni recargas por teclas raras: solo lo que el usuario hace a mano en la página.
    wc.on('devtools-opened', () => wc.closeDevTools())
    w.once('ready-to-show', () => {
      if (!w.isDestroyed() && !w.isVisible()) w.showInactive()
    })
    w.on('closed', () => {
      if (win === w) win = null
      emitir()
    })
    return w
  }

  function ventana(crear: boolean): BrowserWindow {
    if (win && !win.isDestroyed()) return win
    if (!crear) throw new ErrorNavegador('El navegador no está abierto. Usa primero navegador_abrir con una dirección o una búsqueda.', 'cerrado')
    win = crearVentana()
    emitir()
    return win
  }

  async function ejecutar<T>(wc: WebContents, codigo: string): Promise<T> {
    let r: (T & { error?: string }) | null
    try {
      r = (await conTiempo(
        wc.executeJavaScriptInIsolatedWorld(MUNDO_AISLADO, [{ code: codigo }], true),
        TIEMPO_SCRIPT,
        'La página no respondió a tiempo.'
      )) as (T & { error?: string }) | null
    } catch (e) {
      if (e instanceof ErrorNavegador) throw e
      throw new ErrorNavegador(`No se pudo actuar sobre la página: ${(e as Error)?.message ?? String(e)}`, 'script')
    }
    if (!r || typeof r !== 'object') throw new ErrorNavegador('La página no devolvió ningún resultado (¿está cargando?).', 'script')
    if (r.error) throw new ErrorNavegador(r.error, 'objetivo')
    return r
  }

  async function esperarCarga(timeoutMs = 15_000): Promise<boolean> {
    if (!win || win.isDestroyed()) return false
    const wc = win.webContents
    if (!wc.isLoading()) return true
    const w = win
    return new Promise<boolean>((resolve) => {
      let hecho = false
      const fin = (v: boolean): void => {
        if (hecho) return
        hecho = true
        clearTimeout(t)
        wc.removeListener('did-stop-loading', alParar)
        w.removeListener('closed', alCerrar)
        resolve(v)
      }
      const alParar = (): void => fin(true)
      const alCerrar = (): void => fin(false)
      const t = setTimeout(() => fin(false), Math.max(100, timeoutMs))
      wc.once('did-stop-loading', alParar)
      w.once('closed', alCerrar)
    })
  }

  /** Tras una acción que puede navegar: deja un margen para que empiece la carga y espera a que acabe. */
  async function asentar(): Promise<void> {
    await esperar(350)
    await esperarCarga(10_000)
  }

  async function navegarA(url: string): Promise<{ aviso?: string }> {
    if (!esUrlNavegable(url)) throw new ErrorNavegador('Por seguridad, el navegador de Zenpas solo abre direcciones http y https.', 'url')
    const w = ventana(true)
    ultimoErrorCarga = null
    let aviso: string | undefined
    try {
      await conTiempo(w.webContents.loadURL(url), TIEMPO_CARGA, 'tiempo')
    } catch (e) {
      const err = e as Error & { code?: string; errno?: number }
      if (err instanceof ErrorNavegador) aviso = 'La página tarda en cargar; puede que aún no esté completa.'
      else if (err?.errno === -3 || err?.code === 'ERR_ABORTED') {
        /* redirección, descarga o navegación sustituida: no es un fallo */
      } else {
        const desc = (ultimoErrorCarga as ErrorCarga | null)?.descripcion ?? err?.code ?? err?.message ?? 'error desconocido'
        throw new ErrorNavegador(`No se pudo cargar ${recortar(url, 200)} (${desc}). Comprueba la dirección o la conexión.`, 'carga')
      }
    }
    if (!w.isDestroyed() && !w.isVisible()) w.showInactive()
    emitir()
    return aviso ? { aviso } : {}
  }

  async function clicEnCoordenadas(wc: WebContents, x: number, y: number): Promise<void> {
    const z = wc.getZoomFactor() || 1
    const px = Math.round(x * z)
    const py = Math.round(y * z)
    wc.sendInputEvent({ type: 'mouseMove', x: px, y: py })
    wc.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount: 1 })
    await esperar(30)
    wc.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount: 1 })
  }

  function pulsar(wc: WebContents, keyCode: string, modifiers: ('control' | 'shift' | 'alt' | 'meta')[] = [], char?: string): void {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    if (char !== undefined) wc.sendInputEvent({ type: 'char', keyCode: char, modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }

  const nav: Navegador = {
    status,
    show() {
      const w = ventana(true)
      if (w.webContents.getURL() === '' && !w.webContents.isLoading()) void w.loadURL('about:blank').catch(() => undefined)
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
    },
    close() {
      const w = win
      win = null
      if (w && !w.isDestroyed()) w.destroy()
      emitir()
    },

    async abrir(destino) {
      const d = normalizarDestino(destino, buscador)
      if (!d.ok) throw new ErrorNavegador(d.error, 'url')
      const { aviso } = await navegarA(d.url)
      const s = status()
      return { url: s.url || d.url, titulo: s.title, busqueda: d.busqueda, ...(aviso ? { aviso } : {}) }
    },

    async leer(): Promise<ResultadoLectura> {
      const w = ventana(false)
      await esperarCarga(10_000)
      const r = await ejecutar<ResultadoLectura>(w.webContents, scriptLeer())
      return r
    },

    async clic(objetivo: Objetivo) {
      const w = ventana(false)
      const wc = w.webContents
      const o = normalizar(objetivo)
      const prep = await ejecutar<{ id: number; tipo: string; etiqueta: string; x: number; y: number; libre: boolean; ambiguo: boolean }>(wc, scriptPrepararClic(o))
      const urlAntes = wc.getURL()
      if (prep.libre) await clicEnCoordenadas(wc, prep.x, prep.y)
      else await ejecutar(wc, scriptClicDirecto({ indice: prep.id }))
      await asentar()
      const despues = status()
      let msg = `Hice clic en [${prep.id}] ${prep.tipo}${prep.etiqueta ? ` «${prep.etiqueta}»` : ''}.`
      if (prep.ambiguo) msg += ' (Había varios elementos parecidos; elegí el primero.)'
      if (despues.url && despues.url !== urlAntes) msg += ` Ahora estás en: ${recortar(despues.title || despues.url, 120)} (${recortar(despues.url, 200)}).`
      return `${msg} Usa navegador_leer para ver el resultado.`
    },

    async escribir(objetivo: Objetivo, texto: string, enviar = false) {
      if (typeof texto !== 'string') throw new ErrorNavegador('Falta el texto a escribir.', 'objetivo')
      if (texto.length > 20_000) throw new ErrorNavegador('El texto es demasiado largo (máximo 20.000 caracteres).', 'objetivo')
      const w = ventana(false)
      const wc = w.webContents
      const o = normalizar(objetivo)
      const prep = await ejecutar<{ ok: boolean; sensible?: boolean; hecho?: boolean; id: number; tipo: string; etiqueta: string; valor?: string }>(
        wc,
        scriptPrepararEscritura(o, texto)
      )
      if (prep.sensible) throw new ErrorNavegador(MENSAJE_CAMPO_SENSIBLE, 'campo_sensible')
      const nombre = `[${prep.id}] ${prep.tipo}${prep.etiqueta ? ` «${prep.etiqueta}»` : ''}`
      if (prep.hecho) {
        if (enviar) await asentar()
        return `Elegí «${prep.valor ?? texto}» en ${nombre}.`
      }
      const porId: ObjetivoNormalizado = { indice: prep.id }
      // comprobación justo antes de insertar: el foco debe seguir en un campo no sensible
      const foco = await ejecutar<{ sensible: boolean }>(wc, scriptFocoSensible())
      if (foco.sensible) throw new ErrorNavegador(MENSAJE_CAMPO_SENSIBLE, 'campo_sensible')
      if (texto) await wc.insertText(texto)
      else await ejecutar(wc, scriptFijarValor(porId, ''))
      // verificación: si la página no recibió el texto, se fija el valor con el setter nativo
      const v = await ejecutar<{ valor?: string; sensible?: boolean }>(wc, scriptValor(porId))
      const normal = (s: string): string => s.replace(/\s+/g, ' ').trim()
      if (!v.sensible && texto && !normal(v.valor ?? '').includes(normal(texto))) {
        await ejecutar(wc, scriptFijarValor(porId, texto))
      }
      if (enviar) {
        pulsar(wc, 'Enter', [], '\r')
        await asentar()
      }
      const s = status()
      return `Escribí ${texto.length} caracteres en ${nombre}${enviar ? ' y pulsé Intro' : ''}.${enviar && s.url ? ` Página actual: ${recortar(s.title || s.url, 120)}.` : ''}`
    },

    async teclas(tecla: string) {
      const t = normalizarTecla(tecla)
      if (!t) throw new ErrorNavegador(`No reconozco la tecla «${recortar(String(tecla), 40)}». Ejemplos: Intro, Tab, Escape, flecha abajo, Ctrl+A, F5.`, 'tecla')
      const w = ventana(false)
      const wc = w.webContents
      // En un campo sensible solo se permiten teclas de navegación (Intro, Tab, flechas…): nada que escriba o pegue.
      const soloNavegacion = TECLAS_NAVEGACION.has(t.keyCode) && t.modifiers.every((m) => m === 'shift')
      if (!soloNavegacion) {
        const foco = await ejecutar<{ sensible: boolean }>(wc, scriptFocoSensible())
        if (foco.sensible) throw new ErrorNavegador(MENSAJE_CAMPO_SENSIBLE, 'campo_sensible')
      }
      pulsar(wc, t.keyCode, t.modifiers, t.char)
      await asentar()
      return `Pulsé ${t.nombre}.`
    },

    async desplazar(direccion: Direccion) {
      if (!['arriba', 'abajo', 'inicio', 'fin'].includes(direccion)) throw new ErrorNavegador('Dirección no válida: usa arriba, abajo, inicio o fin.', 'objetivo')
      const w = ventana(false)
      const r = await ejecutar<{ y: number; alto: number; vista: number }>(w.webContents, scriptDesplazar(direccion))
      const pct = r.alto > 0 ? Math.min(100, Math.round(((r.y + r.vista) / r.alto) * 100)) : 100
      return `Desplacé la página hacia ${direccion}. Ahora se ve hasta el ${pct} % de la página.`
    },

    async atras() {
      const w = ventana(false)
      const h = w.webContents.navigationHistory
      if (!h.canGoBack()) return 'No hay ninguna página anterior.'
      h.goBack()
      await asentar()
      const s = status()
      return `Volví a la página anterior: ${recortar(s.title || s.url, 120)} (${recortar(s.url, 200)}).`
    },

    async adelante() {
      const w = ventana(false)
      const h = w.webContents.navigationHistory
      if (!h.canGoForward()) return 'No hay ninguna página siguiente.'
      h.goForward()
      await asentar()
      const s = status()
      return `Avancé a: ${recortar(s.title || s.url, 120)} (${recortar(s.url, 200)}).`
    },

    async captura() {
      const w = ventana(false)
      await esperarCarga(10_000)
      const img = await conTiempo(w.webContents.capturePage(), TIEMPO_SCRIPT, 'No se pudo hacer la captura a tiempo.')
      const png = img.toPNG()
      if (!png.length) throw new ErrorNavegador('La captura salió vacía (¿la ventana está minimizada?).', 'script')
      return png
    },

    async ver(pregunta: string) {
      const png = await nav.captura()
      try {
        const dir = join(opts.dataDir, 'navegador')
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'ultima-captura.png'), png)
      } catch (e) {
        console.warn('[zenpas] navegador: no se pudo guardar la captura', e)
      }
      if (!opts.describirImagen) {
        throw new ErrorNavegador('No hay un modelo de visión configurado para mirar la página. Usa navegador_leer para obtener su texto y elementos.', 'vision')
      }
      const p = (typeof pregunta === 'string' && pregunta.trim()) || 'Describe lo que se ve en la página.'
      try {
        return await opts.describirImagen(png, p)
      } catch (e) {
        throw new ErrorNavegador(`El modelo de visión falló: ${(e as Error)?.message ?? String(e)}`, 'vision')
      }
    },

    esperarCarga,
    descargas: () => listaDescargas.map((d) => ({ ...d })),
    alCambiar(cb) {
      oyentes.add(cb)
      return () => oyentes.delete(cb)
    },
    dispose() {
      oyentes.clear()
      nav.close()
    }
  }

  function normalizar(objetivo: Objetivo): ObjetivoNormalizado {
    try {
      return interpretarObjetivo(objetivo)
    } catch (e) {
      throw new ErrorNavegador((e as Error).message, 'objetivo')
    }
  }

  return nav
}

