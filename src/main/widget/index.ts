/**
 * Orbe flotante: ventana pequeña, transparente y siempre encima con solo el orbe.
 *
 * - Carga el mismo renderer con «?widget=1» y el mismo preload (sandbox + contextIsolation).
 * - Se coloca en la esquina elegida del área de trabajo o donde el usuario la soltó
 *   (x/y se guardan en settings.widget con un pequeño retardo tras moverla).
 * - Se crea/destruye según settings.widget.enabled. Se suscribe a settings.onChange y a los
 *   cambios de pantallas, así que basta con crearlo una vez; `aplicar` es idempotente.
 * - Canales propios (los atiende este módulo):
 *     'widget:activar'  widget → main: mostrar la principal y empezar a escuchar
 *     'widget:mostrar'  widget → main: mostrar la principal
 *     'widget:estado'   principal → main → widget (como IPC.orbState): estado calculado del orbe
 */
import { BrowserWindow, ipcMain, screen, type IpcMainEvent } from 'electron'
import { IPC, type OrbState, type Settings } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { calcularPosicionWidget, tamanoWidget, type Rect } from './posicion'

export const CANALES_WIDGET = {
  activar: 'widget:activar',
  mostrar: 'widget:mostrar',
  estado: 'widget:estado',
  arrastre: 'widget:arrastre'
} as const

const ESTADOS: readonly OrbState[] = ['reposo', 'escuchando', 'pensando', 'hablando', 'ejecutando', 'error']

export interface OpcionesWidget {
  /** ruta absoluta del preload (la misma que la ventana principal) */
  preload: string
  /** carga el renderer en la ventana con la consulta dada (sin «?»), p. ej. «widget=1» */
  cargar(win: BrowserWindow, query: string): void
  settings: SettingsStore
  /** muestra y enfoca la ventana principal */
  mostrarPrincipal(): void
  /** empieza a escuchar en la ventana principal (p. ej. enviarle IPC.voicePushToTalk = true) */
  activarEscucha?(): void
}

export interface ControlWidget {
  /** aplica los ajustes: crea, mueve, redimensiona u oculta el widget */
  aplicar(s: Settings): void
  /** reenvía un evento al widget (IPC.orbState, IPC.brainEvent…) si está abierto */
  enviar(canal: string, payload: unknown): void
  /** muestra el orbe aunque esté desactivado en los ajustes (mientras Zenpas trabaja en segundo plano) */
  temporal(activo: boolean): void
  /** excluye el orbe de las capturas de pantalla (mientras Zenpas mira la pantalla) */
  ocultarDeCapturas(activo: boolean): void
  /** cierra el widget y quita todos los oyentes */
  destruir(): void
}

const iguales = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

export function crearWidget(opts: OpcionesWidget): ControlWidget {
  let win: BrowserWindow | null = null
  let destruido = false
  /** visible solo mientras Zenpas trabaja en segundo plano */
  let forzado = false
  /** última posición puesta por código: sus eventos «move» no se guardan como arrastre */
  let programada: Rect | null = null
  let temporizadorGuardar: ReturnType<typeof setTimeout> | null = null
  let temporizadorReinicio: ReturnType<typeof setTimeout> | null = null

  const vivo = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null)

  const areas = (): Rect[] => {
    const principal = screen.getPrimaryDisplay()
    return [principal.workArea, ...screen.getAllDisplays().filter((d) => d.id !== principal.id).map((d) => d.workArea)]
  }

  const colocar = (w: BrowserWindow, s: Settings): void => {
    const r = calcularPosicionWidget(s.widget, areas())
    const actual = w.getBounds()
    if (iguales(actual, r)) return
    programada = r
    const cambiaTam = actual.width !== r.width || actual.height !== r.height
    // en Windows una ventana no redimensionable puede ignorar el cambio de tamaño
    if (cambiaTam) w.setResizable(true)
    w.setBounds(r)
    if (cambiaTam) w.setResizable(false)
  }

  /** guarda la posición tras un arrastre del usuario */
  const guardarPosicion = (): void => {
    const w = vivo()
    if (!w) return
    const b = w.getBounds()
    if (programada && b.x === programada.x && b.y === programada.y) return
    const actual = opts.settings.get().widget
    if (actual.x === b.x && actual.y === b.y) return
    programada = null
    opts.settings.update({ widget: { ...actual, x: b.x, y: b.y } })
  }

  const crear = (s: Settings): void => {
    const r = calcularPosicionWidget(s.widget, areas())
    programada = r
    const w = new BrowserWindow({
      ...r,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      // no roba el foco a la aplicación en la que estás trabajando
      focusable: false,
      title: 'Zenpas · orbe flotante',
      webPreferences: {
        preload: opts.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    })
    win = w
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setMenu(null)

    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.once('ready-to-show', () => {
      if (vivo() === w && (opts.settings.get().widget.enabled || forzado)) w.showInactive()
    })
    w.on('move', () => {
      // durante el arrastre no se guarda (se guarda al soltar): guardar a mitad de camino reaplicaba
      // los ajustes y el orbe saltaba hacia atrás
      if (arrastre) return
      if (temporizadorGuardar) clearTimeout(temporizadorGuardar)
      temporizadorGuardar = setTimeout(guardarPosicion, 450)
    })
    w.on('closed', () => {
      if (win === w) win = null
    })
    // si el proceso del widget cae, se vuelve a crear
    w.webContents.on('render-process-gone', (_e, d) => {
      console.warn('[widget] el renderer terminó:', d.reason)
      if (d.reason === 'clean-exit') return
      cerrar()
      if (temporizadorReinicio) clearTimeout(temporizadorReinicio)
      temporizadorReinicio = setTimeout(() => {
        if (!destruido) aplicar(opts.settings.get())
      }, 1500)
    })

    opts.cargar(w, 'widget=1')
  }

  const cerrar = (): void => {
    if (temporizadorGuardar) clearTimeout(temporizadorGuardar)
    temporizadorGuardar = null
    const w = vivo()
    win = null
    programada = null
    w?.destroy()
  }

  function aplicar(s: Settings): void {
    if (destruido) return
    if (!s.widget.enabled && !forzado) return cerrar()
    const w = vivo()
    if (!w) return crear(s)
    colocar(w, s)
    if (!w.isVisible() && !w.webContents.isLoading()) w.showInactive()
  }

  /* ───── oyentes ───── */
  const delWidget = (e: IpcMainEvent): boolean => !!vivo() && e.sender === win!.webContents
  const alActivar = (e: IpcMainEvent): void => {
    if (!delWidget(e)) return
    opts.mostrarPrincipal()
    opts.activarEscucha?.()
  }
  const alMostrar = (e: IpcMainEvent): void => {
    if (delWidget(e)) opts.mostrarPrincipal()
  }
  const alEstado = (e: IpcMainEvent, s: unknown): void => {
    // la ventana principal publica su estado calculado (voz incluida); el widget no se lo reenvía a sí mismo
    if (delWidget(e) || !ESTADOS.includes(s as OrbState)) return
    enviar(IPC.orbState, s)
  }
  // arrastre desde cualquier punto del orbe (no solo el borde): se sigue al cursor del sistema, que es
  // fiable aunque la ventana se mueva bajo el puntero
  let arrastre: { cx: number; cy: number; wx: number; wy: number; lado: number } | null = null
  const alArrastre = (e: IpcMainEvent, fase: unknown): void => {
    const w = vivo()
    if (!w || !delWidget(e)) return
    const c = screen.getCursorScreenPoint()
    if (fase === 'inicio') {
      if (temporizadorGuardar) clearTimeout(temporizadorGuardar)
      const b = w.getBounds()
      // tamaño fijo durante todo el arrastre: con la pantalla al 125 % Windows hace crecer la ventana
      // un píxel en cada setPosition (el orbe «se deformaba» y daba saltos al soltar)
      arrastre = { cx: c.x, cy: c.y, wx: b.x, wy: b.y, lado: tamanoWidget(opts.settings.get().widget.size) }
    } else if (fase === 'mover' && arrastre) {
      w.setBounds({ x: Math.round(arrastre.wx + c.x - arrastre.cx), y: Math.round(arrastre.wy + c.y - arrastre.cy), width: arrastre.lado, height: arrastre.lado })
    } else if (fase === 'fin' && arrastre) {
      const lado = arrastre.lado
      arrastre = null
      // que no quede fuera de la pantalla: se ajusta al área de trabajo más cercana
      const b = w.getBounds()
      const area = screen.getDisplayNearestPoint({ x: b.x + lado / 2, y: b.y + lado / 2 }).workArea
      const x = Math.min(Math.max(b.x, area.x), area.x + area.width - lado)
      const y = Math.min(Math.max(b.y, area.y), area.y + area.height - lado)
      w.setBounds({ x, y, width: lado, height: lado })
      guardarPosicion()
    }
  }
  ipcMain.on(CANALES_WIDGET.arrastre, alArrastre)
  ipcMain.on(CANALES_WIDGET.activar, alActivar)
  ipcMain.on(CANALES_WIDGET.mostrar, alMostrar)
  ipcMain.on(CANALES_WIDGET.estado, alEstado)

  const offAjustes = opts.settings.onChange((s) => aplicar(s))
  const alCambiarPantallas = (): void => {
    const w = vivo()
    if (w) colocar(w, opts.settings.get())
  }
  screen.on('display-added', alCambiarPantallas)
  screen.on('display-removed', alCambiarPantallas)
  screen.on('display-metrics-changed', alCambiarPantallas)

  function enviar(canal: string, payload: unknown): void {
    const w = vivo()
    if (w && !w.webContents.isDestroyed()) w.webContents.send(canal, payload)
  }

  aplicar(opts.settings.get())

  return {
    aplicar,
    enviar,
    temporal(activo: boolean): void {
      if (forzado === activo) return
      forzado = activo
      aplicar(opts.settings.get())
    },
    ocultarDeCapturas(activo: boolean): void {
      try {
        vivo()?.setContentProtection(activo)
      } catch {
        /* no admitido en este sistema */
      }
    },
    destruir(): void {
      destruido = true
      if (temporizadorReinicio) clearTimeout(temporizadorReinicio)
      offAjustes()
      ipcMain.removeListener(CANALES_WIDGET.arrastre, alArrastre)
      ipcMain.removeListener(CANALES_WIDGET.activar, alActivar)
      ipcMain.removeListener(CANALES_WIDGET.mostrar, alMostrar)
      ipcMain.removeListener(CANALES_WIDGET.estado, alEstado)
      screen.removeListener('display-added', alCambiarPantallas)
      screen.removeListener('display-removed', alCambiarPantallas)
      screen.removeListener('display-metrics-changed', alCambiarPantallas)
      cerrar()
    }
  }
}

export { calcularPosicionWidget, posicionEnEsquina, tamanoWidget } from './posicion'
