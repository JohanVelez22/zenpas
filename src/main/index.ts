import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, shell, Tray, screen } from 'electron'
import { anadirDeBiblioteca, buscarBiblioteca, muestra as muestraVoz, vocesCuenta } from './voz/elevenlabs'
import { vramWindows } from './sistema/vram'
import { ejecutorReal } from './herramientas/powershell'
import { crearEstadoOrbe } from './estadoOrbe'
import { randomUUID } from 'node:crypto'
import { cpus, freemem, totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { IPC, type ConfirmationRequest, type ImapAccountInput, type LogFilter, type LogLevel, type OrbState, type Settings, type SystemInfo, type UpdateStatus } from '@shared/types'
import { mkdir, statfs } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createSettingsStore } from './ajustes/store'
import { createBrain } from './cerebro'
import { createToolSystem } from './herramientas'
import { createConversationStore, createMemoryStore } from './memoria'
import { createCloudVoice } from './voz/nube'
import { crearEntornoReal } from './herramientas/entorno'
import { crearAtenuador } from './voz/atenuarMedios'
import { establecerAtenuador } from './voz/atenuadorActual'
import { createVisionService, crearHerramientasVision, crearPuenteCamara } from './vision'
import { createContactStore, crearHerramientasMensajeria } from './mensajeria'
import { crearHerramientasMusica } from './musica'
import { crearNavegador, crearHerramientasNavegador } from './navegador'
import { createRoutineEngine, crearHerramientasRutinas, interceptarRutina, type RoutineEngine } from './rutinas'
import { crearWidget } from './widget'
import { recogerAlEmpezar } from './widget/segundoPlano'
import { crearActualizador } from './actualizaciones'
import { createRegistro, entradaDeConsolaRenderer, instalarCapturaGlobal, instrumentarHerramientas, mensajeDeError, registrarEventoCerebro } from './registro'
import { createAccountManager, crearHerramientasCuentas } from './cuentas'
import { createRemoteControl, type RemoteControl } from './remoto'

const isDev = !app.isPackaged
let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

// Las teclas multimedia («pausa», «siguiente») que Zenpas envía son para Spotify, YouTube…:
// si Chromium las manejara aquí (sesión de medios de la voz) se quedarían en Zenpas.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling')
// memoria compartida para que el reconocimiento de voz (onnxruntime en WASM) use varios hilos
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer')

// Una sola instancia: si se abre de nuevo, mostramos la ventana existente.
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => showWindow())
app.setAppUserModelId('com.zenpas.asistente')

function sendToRenderer(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/** Zenpas se recogió en el orbe flotante mientras hace algo (ver widget/segundoPlano.ts) */
let enSegundoPlano = false
let quitarOrbeTemporal: (() => void) | null = null

function showWindow(): void {
  if (!win) return
  enSegundoPlano = false
  quitarOrbeTemporal?.()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function iconPath(): string {
  return join(app.getAppPath(), 'resources', 'icon.png')
}

function createWindow(settings: Settings): void {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 380,
    minHeight: 420,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#05070d',
    title: 'Zenpas',
    icon: iconPath(),
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  win.once('ready-to-show', () => {
    if (!settings.startMinimized || process.argv.includes('--show')) win?.show()
  })
  // Cerrar = minimizar a la bandeja (el asistente sigue escuchando).
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win?.hide()
    }
  })
  // Nunca abrir ventanas nuevas dentro de la app: los enlaces van al navegador.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost') && !url.startsWith('file://')) e.preventDefault()
  })
  // Permitir solo el micrófono.
  win.webContents.session.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media' || permission === 'clipboard-sanitized-write')
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

function createTray(): void {
  const bandeja = join(app.getAppPath(), 'resources', 'icon-bandeja.png')
  const img = nativeImage.createFromPath(existsSync(bandeja) ? bandeja : iconPath())
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }))
  tray.setToolTip('Zenpas')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Mostrar Zenpas', click: () => showWindow() },
      { type: 'separator' },
      {
        label: 'Salir',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('click', () => (win?.isVisible() ? win.hide() : showWindow()))
}

/** espacio del disco del sistema (C: en Windows, / en el resto) */
async function discoSistema(): Promise<SystemInfo['disco']> {
  const unidad = process.platform === 'win32' ? (process.env.SystemDrive ?? 'C:') : '/'
  try {
    const f = await statfs(process.platform === 'win32' ? `${unidad}\\` : unidad)
    const gb = (n: number): number => +((n * f.bsize) / 1024 ** 3).toFixed(1)
    return { unidad, totalGB: gb(Number(f.blocks)), libreGB: gb(Number(f.bavail)) }
  } catch {
    return undefined
  }
}

function registerShortcuts(settings: Settings): void {
  globalShortcut.unregisterAll()
  const toggle = (): void => (win?.isVisible() && win.isFocused() ? win.hide() : showWindow())
  try {
    if (settings.globalHotkey && !globalShortcut.register(settings.globalHotkey, toggle)) console.warn(`[zenpas] el atajo ${settings.globalHotkey} ya lo usa otra aplicación`)
  } catch (e) {
    console.warn('[zenpas] atajo global inválido', e)
  }
  try {
    if (settings.voice.pushToTalkHotkey)
      if (
        !globalShortcut.register(settings.voice.pushToTalkHotkey, () => {
          showWindow()
          sendToRenderer(IPC.voicePushToTalk, true)
        })
      )
        console.warn(`[zenpas] el atajo de hablar ${settings.voice.pushToTalkHotkey} ya lo usa otra aplicación`)
  } catch (e) {
    console.warn('[zenpas] atajo de hablar inválido', e)
  }
}

async function main(): Promise<void> {
  await app.whenReady()
  Menu.setApplicationMenu(null)

  const settings = createSettingsStore()
  const proveedorActivo = (): { proveedor: string; modelo: string } | null => {
    const s = settings.get()
    const p = s.providers.find((x) => x.id === s.activeProviderId)
    return p ? { proveedor: p.name, modelo: p.model } : null
  }
  const registro = createRegistro(settings.dataDir, { appVersion: app.getVersion(), infoProveedor: proveedorActivo })
  instalarCapturaGlobal(registro)
  // consola de las ventanas: errores y avisos siempre; información solo la propia de Zenpas ([zenpas/…])
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (ev) => {
      const entrada = entradaDeConsolaRenderer(ev.level, ev.message, ev.sourceId, ev.lineNumber)
      if (entrada) registro.log(entrada.level, entrada.source, entrada.message, entrada.detail)
    })
  })
  registro.onEntry((e) => sendToRenderer(IPC.logsEntry, e))
  registro.info('sistema', `Zenpas ${app.getVersion()} iniciado`)
  app.on('render-process-gone', (_e, wc, d) => registro.error('interfaz', `El proceso de la interfaz terminó: ${d.reason}`, `exitCode ${d.exitCode} · ${wc.getURL()}`))
  app.on('child-process-gone', (_e, d) => registro.aviso('sistema', `Proceso ${d.type} terminado: ${d.reason}`, d))
  const memory = createMemoryStore(settings.dataDir)
  const conversations = createConversationStore(settings.dataDir)
  // el widget flotante se crea después de la ventana principal; hasta entonces es null
  let widget: ReturnType<typeof crearWidget> | null = null
  const setOrb = crearEstadoOrbe((s: OrbState): void => {
    sendToRenderer(IPC.orbState, s)
    widget?.enviar(IPC.orbState, s)
  })

  // Confirmaciones de acciones: el main pregunta, la interfaz responde.
  const pending = new Map<string, { resolve: (ok: boolean) => void; tool: string; risk: string }>()
  const remembered = new Set<string>()
  const confirm = (req: Omit<ConfirmationRequest, 'id'>, signal?: AbortSignal): Promise<boolean> => {
    if (req.risk !== 'peligroso' && remembered.has(req.tool)) return Promise.resolve(true)
    if (signal?.aborted) return Promise.resolve(false)
    const id = randomUUID()
    const volverAlOrbe = enSegundoPlano
    showWindow()
    sendToRenderer(IPC.toolsConfirm, { ...req, id })
    return new Promise((resolve) => {
      // sin respuesta en 2 minutos, o si se cancela el turno, se rechaza y se cierra el diálogo
      const cerrar = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cerrar)
        if (!pending.delete(id)) return
        sendToRenderer(IPC.toolsConfirmClosed, id)
        resolve(false)
      }
      const timer = setTimeout(cerrar, 120_000)
      signal?.addEventListener('abort', cerrar, { once: true })
      pending.set(id, {
        resolve: (ok) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', cerrar)
          // si se aprobó una acción visible, se vuelve al orbe para que se vea cómo la hace
          if (ok && volverAlOrbe) recogerEnOrbe()
          resolve(ok)
        },
        tool: req.tool,
        risk: req.risk
      })
    })
  }

  // Fase 2: visión, mensajería, música y navegador
  const entorno = crearEntornoReal()
  // bajar la música mientras Zenpas escucha una orden (y devolverla después, o al arrancar si quedó baja)
  const atenuador = crearAtenuador({
    ejecutor: entorno.ejecutor,
    dataDir: settings.dataDir,
    plataforma: process.platform,
    log: (t) => registro.info('voz', t)
  })
  establecerAtenuador(atenuador)
  // al mirar la pantalla, Zenpas se recoge en el orbe y el orbe no sale en la captura: así ve lo que
  // hay detrás (antes se capturaba a sí mismo y el modelo describía la ventana de Zenpas)
  const capturarSinZenpas = entorno.electron.capturarPantalla
  entorno.electron.capturarPantalla = async () => {
    if (win && win.isVisible() && !win.isMinimized()) recogerEnOrbe()
    widget?.ocultarDeCapturas(true)
    // el compositor de Windows tarda unos fotogramas en quitar la ventana (y su animación)
    await new Promise((r) => setTimeout(r, 350))
    try {
      return await capturarSinZenpas()
    } finally {
      widget?.ocultarDeCapturas(false)
    }
  }
  // recogido en el orbe, se enseña lo que hizo: el archivo abierto, señalado o su carpeta
  entorno.electron.mostrarTrabajo = (ruta, como) => {
    if (!enSegundoPlano) return
    if (como === 'señalar') shell.showItemInFolder(ruta)
    else void shell.openPath(como === 'carpeta' ? dirname(ruta) : ruta)
  }
  const puenteCamara = crearPuenteCamara((id) => sendToRenderer(IPC.cameraRequest, { id }))
  const vision = createVisionService({
    settings,
    capturarCamara: () => puenteCamara.capturar(),
    capturarPantalla: () => entorno.electron.capturarPantalla(),
    antesDeVisionLocal: () => brain.liberarGpuParaVision()
  })
  const contactos = createContactStore(settings.dataDir)
  const navegador = crearNavegador({
    dataDir: settings.dataDir,
    icono: iconPath(),
    describirImagen: (png, pregunta) => vision.describir(png, pregunta)
  })
  const cuentas = createAccountManager({ settings, dataDir: settings.dataDir, abrirExterno: (url) => entorno.electron.abrirExterno(url) })
  let remoto: RemoteControl | null = null
  const extra = [
    ...crearHerramientasCuentas(cuentas),
    ...crearHerramientasVision({ vision, entorno, settings }),
    ...crearHerramientasMensajeria({ entorno, settings, contactos }),
    ...crearHerramientasMusica({ entorno, settings }),
    ...crearHerramientasNavegador(navegador),
    ...crearHerramientasRutinas(() => rutinas)
  ]
  let rutinas: RoutineEngine | null = null
  const tools = createToolSystem({ settings, memory, setOrb, confirm }, { entorno, extra })
  instrumentarHerramientas(tools, registro)
  const brain = createBrain({
    settings,
    tools,
    memory,
    conversations,
    setOrb,
    emit: (e) => {
      // los efectos (autodestrucción, Iron Man) se ven en la ventana principal aunque se pidieran desde el widget
      if (e.type === 'efecto') showWindow()
      // al crear, editar, borrar o abrir algo, la ventana se recoge en el orbe para que se vea lo que hace
      if (e.type === 'tool-start' && win && recogerAlEmpezar(e.call.name, settings.get(), win.isVisible() && !win.isMinimized())) recogerEnOrbe()
      sendToRenderer(IPC.brainEvent, e)
      widget?.enviar(IPC.brainEvent, e)
      remoto?.onBrainEvent(e)
      registrarEventoCerebro(registro, e, () => {
        const p = proveedorActivo()
        return p ? `Proveedor: ${p.proveedor} · modelo ${p.modelo}` : undefined
      })
    },
    emitProgress: (p) => sendToRenderer(IPC.localProgress, p)
  })
  // el modelo del cerebro se carga poco después de arrancar (sin estorbar el arranque de la ventana)
  setTimeout(() => void brain.precalentar(), 6_000).unref?.()
  const cloudVoice = createCloudVoice(settings)
  function recogerEnOrbe(): void {
    if (!win || !widget) return
    enSegundoPlano = true
    if (!settings.get().widget.enabled) {
      widget.temporal(true)
      quitarOrbeTemporal = () => {
        quitarOrbeTemporal = null
        widget?.temporal(false)
      }
    }
    win.hide()
  }

  /* ───── IPC ───── */
  const handle = (ch: string, fn: (...args: any[]) => unknown): void => {
    ipcMain.handle(ch, async (_e, ...args) => fn(...args))
  }
  handle(IPC.settingsGet, () => settings.get())
  handle(IPC.settingsUpdate, (patch: Partial<Settings>) => {
    const s = settings.update(patch)
    registerShortcuts(s)
    win?.setAlwaysOnTop(s.alwaysOnTop)
    app.setLoginItemSettings({ openAtLogin: s.startWithWindows, args: ['--hidden'] })
    return s
  })
  handle(IPC.settingsSetApiKey, (id: string, key: string) => settings.setApiKey(id, key))
  handle(IPC.settingsClearApiKey, (id: string) => settings.clearApiKey(id))
  handle(IPC.settingsSetSecret, (n: string, v: string) => settings.setSecret(n, v))
  handle(IPC.settingsHasSecret, (n: string) => Boolean(settings.getSecret(n)))

  rutinas = createRoutineEngine({ dataDir: settings.dataDir, brain, tools, settings, notify: (t, c) => entorno.electron.notificar(t, c) })
  const motorRutinas = rutinas
  // una frase corta que coincide con una rutina («buenos días») la ejecuta en vez de ir al cerebro
  handle(IPC.brainSend, (c: string | null, t: string) => {
    const r = interceptarRutina(motorRutinas, t)
    return r ? motorRutinas.run(r.id, { conversationId: c }) : brain.send(c, t)
  })
  handle(IPC.routinesList, () => motorRutinas.list())
  handle(IPC.routinesSave, (r: Parameters<RoutineEngine['save']>[0]) => motorRutinas.save(r))
  handle(IPC.routinesRemove, (id: string) => motorRutinas.remove(id))
  handle(IPC.routinesRun, (id: string) => motorRutinas.run(id))

  // aviso de Windows (una vez por versión) cuando hay una versión nueva y cuando ya está lista para instalar
  const avisadas = new Set<string>()
  const avisarActualizacion = (st: UpdateStatus): void => {
    if ((st.state !== 'disponible' && st.state !== 'lista') || !st.version || !Notification.isSupported()) return
    const clave = `${st.state}:${st.version}`
    if (avisadas.has(clave)) return
    avisadas.add(clave)
    const lista = st.state === 'lista'
    const n = new Notification({
      title: lista ? `Zenpas ${st.version} está lista` : `Nueva versión de Zenpas: ${st.version}`,
      body: lista ? 'Pulsa aquí para reiniciar y actualizar ahora, o se instalará al cerrar Zenpas.' : 'La estoy descargando en segundo plano; te aviso cuando esté lista.',
      icon: iconPath()
    })
    n.on('click', () => (lista ? actualizador.instalar() : showWindow()))
    n.show()
  }
  const actualizador = crearActualizador(
    (st) => {
      sendToRenderer(IPC.updEvent, st)
      avisarActualizacion(st)
    },
    (nivel, msg) => registro.log(nivel, 'actualizaciones', msg)
  )
  handle(IPC.logsList, (f?: LogFilter) => registro.list(f))
  handle(IPC.logsClear, () => registro.clear())
  handle(IPC.logsReport, (f?: LogFilter) => registro.report(f))
  handle(IPC.logsOpenFolder, async () => {
    await mkdir(registro.folder, { recursive: true })
    await registro.flush()
    await shell.openPath(registro.folder)
  })
  ipcMain.on(IPC.logsAdd, (_e, level: LogLevel, source: unknown, message: unknown, detail?: unknown) =>
    registro.log(level, typeof source === 'string' ? source : 'interfaz', String(message ?? ''), typeof detail === 'string' ? detail : undefined)
  )
  handle(IPC.accountsList, () => cuentas.list())
  handle(IPC.accountsOAuth, (p: 'google' | 'microsoft') => cuentas.connectOAuth(p))
  handle(IPC.accountsImap, (i: ImapAccountInput) => cuentas.connectImap(i))
  handle(IPC.accountsRemove, (id: string) => cuentas.remove(id))

  remoto = createRemoteControl({
    settings,
    dataDir: settings.dataDir,
    brain,
    transcribir: (audio, mime) => cloudVoice.transcribe(audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength) as ArrayBuffer, mime),
    vozDisponible: () => Boolean(settings.getApiKey('openai') || settings.getApiKey('groq')),
    ejecutarRutina: async (t) => {
      const r = interceptarRutina(motorRutinas, t)
      return r ? motorRutinas.run(r.id) : null
    },
    log: (n, m) => registro.log(n === 'error' ? 'error' : 'info', 'remoto', m)
  })
  const rc = remoto
  handle(IPC.remoteStatus, () => rc.status())
  handle(IPC.remotePair, () => rc.pair())
  handle(IPC.remoteRevoke, (id: string) => rc.revoke(id))
  rc.onStatus((st) => sendToRenderer(IPC.remoteEvent, st))

  handle(IPC.updStatus, () => actualizador.estado())
  handle(IPC.updCheck, () => actualizador.buscar())
  handle(IPC.updInstall, () => actualizador.instalar())
  handle(IPC.brainStop, (c: string) => brain.stop(c))
  handle(IPC.brainListModels, (p: string) => brain.listModels(p))
  handle(IPC.brainPrecalentar, () => brain.precalentar())
  handle(IPC.brainPullModel, (p: string, m: string) => brain.pullModel(String(p), String(m)))
  handle(IPC.brainTest, (p: string) => brain.testProvider(p))

  handle(IPC.localCatalog, () => brain.local.catalog())
  handle(IPC.localInstalled, () => brain.local.installed())
  handle(IPC.localDownload, (id: string) => brain.local.download(id))
  handle(IPC.localCancel, (id: string) => brain.local.cancelDownload(id))
  handle(IPC.localRemove, (id: string) => brain.local.remove(id))

  handle(IPC.convList, () => conversations.list())
  handle(IPC.convGet, (id: string) => conversations.get(id))
  handle(IPC.convRemove, (id: string) => conversations.remove(id))

  handle(IPC.memList, () => memory.list())
  handle(IPC.memAdd, (t: string, tags?: string[]) => memory.add(t, tags))
  handle(IPC.memRemove, (id: string) => memory.remove(id))
  handle(IPC.memClear, () => memory.clear())

  handle(IPC.toolsList, () => tools.all())
  handle(IPC.toolsSetEnabled, (n: string, e: boolean) => tools.setEnabled(n, e))
  handle(IPC.toolsRespond, (id: string, ok: boolean, remember?: boolean) => {
    const r = pending.get(id)
    pending.delete(id)
    // "recordar" nunca aplica a acciones peligrosas
    if (r && ok && remember && r.risk !== 'peligroso') remembered.add(r.tool)
    r?.resolve(ok)
  })

  handle(IPC.pluginsList, () => tools.plugins.list())
  handle(IPC.pluginsSetEnabled, (id: string, e: boolean) => tools.plugins.setEnabled(id, e))
  handle(IPC.pluginsOpenFolder, () => shell.openPath(tools.plugins.folder))
  handle(IPC.pluginsReload, () => tools.plugins.reload())
  handle(IPC.pluginsCatalog, () => tools.plugins.catalogo())
  handle(IPC.pluginsInstall, (id: string) => tools.plugins.instalar(String(id)))
  handle(IPC.pluginsUninstall, (id: string) => tools.plugins.quitar(String(id)))
  handle(IPC.pluginsInstallFolder, async () => {
    const r = await dialog.showOpenDialog({ title: 'Elige la carpeta del plugin', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return { ok: false, mensaje: '' }
    return tools.plugins.instalarDesdeCarpeta(r.filePaths[0])
  })
  handle(IPC.mcpStatus, () => tools.mcp.status())
  handle(IPC.mcpReconnect, (id: string) => tools.mcp.reconnect(id))

  handle(IPC.voiceTranscribe, (a: ArrayBuffer, m: string) => cloudVoice.transcribe(a, m))
  handle(IPC.voiceSynthesize, (t: string) => cloudVoice.synthesize(t))
  const claveEleven = (): string => {
    const c = settings.getSecret('elevenlabs')
    if (!c) throw new Error('Primero guarda tu clave de ElevenLabs.')
    return c
  }
  handle(IPC.voiceElevenVoices, () => vocesCuenta(claveEleven()))
  handle(IPC.voiceElevenSearch, (op: { idioma?: string; busqueda?: string; genero?: string }) => buscarBiblioteca(claveEleven(), op ?? {}))
  handle(IPC.voiceElevenAdd, (p: string, id: string, n: string) => anadirDeBiblioteca(claveEleven(), String(p), String(id), String(n ?? '')))
  handle(IPC.voicePreview, (u: string) => muestraVoz(String(u)))

  // la detección de Ollama/LM Studio hace peticiones de red: se cachea 30 s
  let serversCache: { at: number; v: { ollama: boolean; lmstudio: boolean } } | null = null
  handle(IPC.contactsList, () => contactos.list())
  handle(IPC.contactsSave, (c: Parameters<typeof contactos.save>[0]) => contactos.save(c, settings.get().defaultCountryCode))
  handle(IPC.contactsRemove, (id: string) => contactos.remove(id))
  handle(IPC.cameraRespond, (id: string, png: ArrayBuffer | null, error?: string) => puenteCamara.responder(id, png, error))
  handle(IPC.browserStatus, () => navegador.status())
  handle(IPC.browserShow, () => navegador.show())
  handle(IPC.browserClose, () => navegador.close())

  let vramWindowsCache: Promise<number | undefined> | undefined
  handle(IPC.sysInfo, async (): Promise<SystemInfo> => {
    if (!serversCache || Date.now() - serversCache.at > 30_000) serversCache = { at: Date.now(), v: await brain.detectServers() }
    const servers = serversCache.v
    return {
      platform: process.platform,
      totalRamGB: +(totalmem() / 1024 ** 3).toFixed(1),
      freeRamGB: +(freemem() / 1024 ** 3).toFixed(1),
      cpu: cpus()[0]?.model ?? 'desconocido',
      cores: cpus().length,
      vramGB: await brain
        .vramGB()
        .catch(() => undefined)
        // el motor local no siempre la da (sin GPU en su build, aún sin cargar): se lee de Windows
        .then(async (v) => v ?? (vramWindowsCache ??= vramWindows(ejecutorReal)))
        .then((v) => (v ? +v.toFixed(1) : undefined))
        .catch(() => undefined),
      disco: await discoSistema(),
      appVersion: app.getVersion(),
      ollamaDetected: servers.ollama,
      lmstudioDetected: servers.lmstudio
    }
  })
  handle(IPC.sysOpenExternal, (url: string) => {
    if (/^https?:\/\//.test(url)) return shell.openExternal(url)
    return undefined
  })
  ipcMain.on(IPC.orbSet, (_e, s: OrbState) => setOrb(s))
  ipcMain.on(IPC.sysAtenuar, (_e, activo: unknown) => {
    void (activo === true ? atenuador.atenuar() : atenuador.restaurar())
  })
  ipcMain.on(IPC.winMinimize, () => win?.minimize())
  handle(IPC.winCapturar, async () => {
    if (!win || !win.isVisible()) return null
    const png = (await win.webContents.capturePage()).toPNG()
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)
  })
  ipcMain.on(IPC.winToggleMax, () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()))
  ipcMain.on(IPC.winHide, () => win?.hide())
  ipcMain.on(IPC.winCompact, (_e, compact: boolean) => {
    if (!win) return
    if (compact) {
      const { workArea } = screen.getPrimaryDisplay()
      win.setBounds({ width: 380, height: 460, x: workArea.x + workArea.width - 400, y: workArea.y + workArea.height - 480 })
      win.setAlwaysOnTop(true)
    } else {
      win.setBounds({ width: 1180, height: 760 })
      win.center()
      win.setAlwaysOnTop(settings.get().alwaysOnTop)
    }
  })

  createWindow(settings.get())
  widget = crearWidget({
    preload: join(__dirname, '../preload/index.cjs'),
    settings,
    cargar: (w, q) => {
      if (isDev && process.env['ELECTRON_RENDERER_URL']) void w.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?${q}`)
      else void w.loadFile(join(__dirname, '../renderer/index.html'), { search: q })
    },
    mostrarPrincipal: () => showWindow(),
    activarEscucha: () => {
      showWindow()
      sendToRenderer(IPC.voicePushToTalk, true)
    }
  })
  widget.aplicar(settings.get())
  motorRutinas.start()
  rc.start()
  actualizador.iniciar(settings.get().autoUpdate)
  createTray()
  registerShortcuts(settings.get())
  void tools.init().catch((e) => registro.error('herramientas', `No se pudieron iniciar: ${mensajeDeError(e)}`, e))

  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => {
    void atenuador.restaurar(true)
    globalShortcut.unregisterAll()
    void brain.dispose()
    void tools.dispose()
    puenteCamara.cancelarTodas('Zenpas se está cerrando.')
    navegador.dispose()
    motorRutinas.stop()
    widget?.destruir()
    void remoto?.stop()
    registro.volcarSincrono()
  })
  app.on('window-all-closed', () => {
    /* sigue en la bandeja */
  })
}

void main()
