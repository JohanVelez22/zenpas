/** crearNavegador con un Electron simulado (vi.mock): configuración de seguridad y flujo de acciones. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Manejador = (...a: any[]) => unknown

const estado = vi.hoisted(() => ({
  ventanas: [] as any[],
  sesion: null as any,
  /** respuestas de executeJavaScriptInIsolatedWorld, en orden */
  respuestas: [] as unknown[]
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class WebContentsFalso extends EventEmitter {
    url = ''
    titulo = ''
    abrirVentana: Manejador | null = null
    insertText = vi.fn(async () => undefined)
    sendInputEvent = vi.fn()
    executeJavaScriptInIsolatedWorld = vi.fn(async () => estado.respuestas.shift())
    loadURL = vi.fn(async (u: string) => {
      this.url = u
      this.titulo = 'Título'
    })
    navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() }
    setWindowOpenHandler(fn: Manejador): void {
      this.abrirVentana = fn
    }
    getURL(): string {
      return this.url
    }
    getTitle(): string {
      return this.titulo
    }
    isLoading(): boolean {
      return false
    }
    getZoomFactor(): number {
      return 1
    }
    closeDevTools(): void {}
    capturePage = vi.fn(async () => ({ toPNG: () => Buffer.from('\x89PNG falso') }))
  }
  class BrowserWindowFalso extends EventEmitter {
    webContents = new WebContentsFalso()
    destruida = false
    visible = false
    constructor(public opciones: any) {
      super()
      estado.ventanas.push(this)
    }
    isDestroyed(): boolean {
      return this.destruida
    }
    destroy(): void {
      this.destruida = true
      this.emit('closed')
    }
    isVisible(): boolean {
      return this.visible
    }
    showInactive(): void {
      this.visible = true
    }
    show(): void {
      this.visible = true
    }
    focus(): void {}
    isMinimized(): boolean {
      return false
    }
    restore(): void {}
    setMenuBarVisibility(): void {}
    setTitle(): void {}
  }
  const sesion = Object.assign(new EventEmitter(), {
    setUserAgent: vi.fn(),
    getUserAgent: () => 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) zenpas/0.1.0 Chrome/140.0.1.2 Electron/45.6.1 Safari/537.36',
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn()
  })
  estado.sesion = sesion
  return {
    app: { userAgentFallback: '', getPath: () => '/tmp/descargas' },
    BrowserWindow: BrowserWindowFalso,
    session: { fromPartition: vi.fn(() => sesion) }
  }
})

const { crearNavegador, ErrorNavegador, PARTICION } = await import('../../../src/main/navegador')
const electron = await import('electron')

beforeEach(() => {
  estado.ventanas.length = 0
  estado.respuestas.length = 0
})

describe('crearNavegador (Electron simulado)', () => {
  it('no crea ventana para URLs bloqueadas y está cerrado al inicio', async () => {
    const nav = crearNavegador({ dataDir: '/tmp' })
    expect(nav.status()).toEqual({ open: false, url: '', title: '' })
    await expect(nav.abrir('file:///etc/passwd')).rejects.toBeInstanceOf(ErrorNavegador)
    await expect(nav.leer()).rejects.toMatchObject({ codigo: 'cerrado' })
    expect(estado.ventanas).toHaveLength(0)
  })

  it('crea una ventana segura con sesión persistente propia', async () => {
    const nav = crearNavegador({ dataDir: '/tmp', icono: '/icono.png' })
    const r = await nav.abrir('ejemplo.com')
    expect(r).toMatchObject({ url: 'https://ejemplo.com/', busqueda: false })
    const w = estado.ventanas[0]
    expect(w.opciones).toMatchObject({ width: 1200, height: 800, title: 'Navegador de Zenpas', icon: '/icono.png' })
    expect(w.opciones.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false })
    expect(w.opciones.webPreferences.preload).toBeUndefined()
    expect(electron.session.fromPartition).toHaveBeenCalledWith(PARTICION)
    expect(PARTICION).toBe('persist:zenpas-navegador')
    expect(w.visible).toBe(true)
    expect(nav.status()).toEqual({ open: true, url: 'https://ejemplo.com/', title: 'Título' })

    // user agent sin Electron
    expect(estado.sesion.setUserAgent).toHaveBeenCalledWith(
      'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
    )
    // permisos: solo pantalla completa y escribir en el portapapeles
    const permiso = estado.sesion.setPermissionRequestHandler.mock.calls[0][0] as Manejador
    const respuesta = (p: string): boolean => {
      let v = true
      permiso(null, p, (x: boolean) => (v = x))
      return v
    }
    expect(respuesta('media')).toBe(false)
    expect(respuesta('geolocation')).toBe(false)
    expect(respuesta('notifications')).toBe(false)
    expect(respuesta('fullscreen')).toBe(true)
  })

  it('bloquea navegaciones peligrosas y abre las ventanas nuevas en la misma', async () => {
    const nav = crearNavegador({ dataDir: '/tmp' })
    await nav.abrir('https://ejemplo.com/')
    const wc = estado.ventanas[0].webContents
    const evento = (url: string, extra = {}): { url: string; preventDefault: ReturnType<typeof vi.fn> } => ({ url, preventDefault: vi.fn(), ...extra })
    for (const u of ['file:///C:/Windows', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,x']) {
      const e = evento(u)
      wc.emit('will-navigate', e)
      expect(e.preventDefault, u).toHaveBeenCalled()
    }
    const bueno = evento('https://otro.com/')
    wc.emit('will-navigate', bueno)
    expect(bueno.preventDefault).not.toHaveBeenCalled()
    const redir = evento('file:///x', { isMainFrame: true })
    wc.emit('will-redirect', redir)
    expect(redir.preventDefault).toHaveBeenCalled()

    expect(wc.abrirVentana({ url: 'https://popup.com/' })).toEqual({ action: 'deny' })
    expect(wc.abrirVentana({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' })
    await new Promise((r) => setImmediate(r))
    expect(wc.loadURL).toHaveBeenLastCalledWith('https://popup.com/')
    expect(estado.ventanas).toHaveLength(1)
  })

  it('nunca escribe en un campo sensible', async () => {
    const nav = crearNavegador({ dataDir: '/tmp' })
    await nav.abrir('https://ejemplo.com/')
    const wc = estado.ventanas[0].webContents
    estado.respuestas.push({ ok: false, sensible: true, id: 3, etiqueta: 'Contraseña' })
    await expect(nav.escribir(3, 'secreto')).rejects.toMatchObject({ codigo: 'campo_sensible' })
    expect(wc.insertText).not.toHaveBeenCalled()
    // el parámetro viaja en JSON dentro del script
    const codigo = wc.executeJavaScriptInIsolatedWorld.mock.calls[0][1][0].code as string
    expect(codigo).toContain('"texto":"secreto"')
  })

  it('escribe con insertText y pulsa Intro si se pide', async () => {
    const nav = crearNavegador({ dataDir: '/tmp' })
    await nav.abrir('https://ejemplo.com/')
    const wc = estado.ventanas[0].webContents
    estado.respuestas.push({ ok: true, id: 2, tipo: 'campo text', etiqueta: 'Buscar' }, { ok: true, sensible: false }, { ok: true, valor: 'hola mundo' })
    const m = await nav.escribir('Buscar', 'hola mundo', true)
    expect(wc.insertText).toHaveBeenCalledWith('hola mundo')
    expect(wc.sendInputEvent).toHaveBeenCalledWith({ type: 'keyDown', keyCode: 'Enter', modifiers: [] })
    expect(wc.sendInputEvent).toHaveBeenCalledWith({ type: 'char', keyCode: '\r', modifiers: [] })
    expect(m).toContain('[2] campo text «Buscar»')
    expect(m).toContain('pulsé Intro')
  })

  it('clic con eventos de ratón reales cuando el elemento está libre', async () => {
    const nav = crearNavegador({ dataDir: '/tmp' })
    await nav.abrir('https://ejemplo.com/')
    const wc = estado.ventanas[0].webContents
    estado.respuestas.push({ ok: true, id: 5, tipo: 'botón', etiqueta: 'Aceptar', x: 100.4, y: 50.6, libre: true, ambiguo: false })
    const m = await nav.clic(5)
    expect(wc.sendInputEvent).toHaveBeenCalledWith({ type: 'mouseDown', x: 100, y: 51, button: 'left', clickCount: 1 })
    expect(m).toContain('Hice clic en [5] botón «Aceptar»')
  })

  it('se cierra, avisa del cambio y se recrea bajo demanda', async () => {
    const nav = crearNavegador({ dataDir: '/tmp' })
    const cambios: boolean[] = []
    nav.alCambiar((s) => cambios.push(s.open))
    await nav.abrir('https://ejemplo.com/')
    nav.close()
    expect(nav.status().open).toBe(false)
    expect(estado.ventanas[0].destruida).toBe(true)
    await nav.abrir('https://ejemplo.com/2')
    expect(estado.ventanas).toHaveLength(2)
    expect(cambios).toContain(false)
    expect(cambios[cambios.length - 1]).toBe(true)
    nav.dispose()
  })

  it('ver sin visión configurada indica usar navegador_leer', async () => {
    const nav = crearNavegador({ dataDir: '/tmp/zenpas-prueba-nav' })
    await nav.abrir('https://ejemplo.com/')
    await expect(nav.ver('¿qué hay?')).rejects.toMatchObject({ codigo: 'vision' })
    const conVision = crearNavegador({ dataDir: '/tmp/zenpas-prueba-nav', describirImagen: async (_png, p) => `vi: ${p}` })
    await conVision.abrir('https://ejemplo.com/')
    expect(await conVision.ver('¿qué hay?')).toBe('vi: ¿qué hay?')
  })
})
