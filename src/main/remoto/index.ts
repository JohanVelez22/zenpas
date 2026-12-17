/**
 * Control de Zenpas desde el celular.
 *  - En casa: servidor HTTPS en la red local (web móvil instalable, emparejada con QR o código).
 *  - Fuera de casa: bot de Telegram del propio usuario.
 * Las acciones peligrosas siguen confirmándose en la pantalla del PC (lo hace el sistema de herramientas).
 */
import { networkInterfaces } from 'node:os'
import QRCode from 'qrcode'
import type { BrainEvent, PairingInfo, RemoteDevice, RemoteStatus } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { crearAlmacen, crearGestorEmparejamiento } from './almacen'
import { obtenerCertificado } from './certificado'
import { ipsLocales } from './red'
import { crearServidorRemoto, type EventoCelular, type ServidorRemoto } from './servidor'
import { crearBotTelegram } from './telegram'

export { ipsLocales, esIpPrivada, nombreDesdeAgente } from './red'
export { dividirMensaje, usuarioAutorizado, SECRETO_TELEGRAM } from './telegram'
export { hashToken } from './almacen'

type Nivel = 'info' | 'warn' | 'error'

export interface RemoteControlDeps {
  settings: SettingsStore
  dataDir: string
  brain: { send(conversationId: string | null, text: string): Promise<{ conversationId: string }> }
  /** transcribe audio (webm/ogg/mp4…) a texto; si falta, la voz del celular sugiere el dictado del teclado */
  transcribir?(audio: Buffer, mime: string): Promise<string>
  /** si la transcripción está disponible ahora (p. ej. hay clave de OpenAI o Groq); por defecto, si existe transcribir */
  vozDisponible?(): boolean
  /** ejecuta una rutina si el texto coincide con una («buenos días»); null si no */
  ejecutarRutina?(texto: string): Promise<{ conversationId: string } | null>
  log?(level: Nivel, msg: string): void
  /** para pruebas */
  _interfaces?: () => ReturnType<typeof networkInterfaces>
  _fetch?: typeof fetch
  _host?: string
}

export interface RemoteControl {
  start(): void
  /** para el servidor y el bot; resuelve cuando el puerto quedó libre */
  stop(): Promise<void>
  /** resuelve cuando terminan los arranques/paradas en curso (útil en pruebas) */
  esperar(): Promise<void>
  status(): RemoteStatus
  pair(): Promise<PairingInfo>
  revoke(id: string): void
  onBrainEvent(e: BrainEvent): void
  onStatus(cb: (s: RemoteStatus) => void): () => void
}

const MAX_RECIENTES = 400
const VIDA_RECIENTES_MS = 60_000

export function createRemoteControl(deps: RemoteControlDeps): RemoteControl {
  const log = (n: Nivel, m: string): void => deps.log?.(n, m)
  const almacen = crearAlmacen(deps.dataDir)
  const emparejamiento = crearGestorEmparejamiento()
  const oyentes = new Set<(s: RemoteStatus) => void>()
  const interfaces = deps._interfaces ?? networkInterfaces
  const hayVoz = (): boolean => Boolean(deps.transcribir) && (deps.vozDisponible ? deps.vozDisponible() : true)
  const transcribir = deps.transcribir ? (a: Buffer, m: string): Promise<string> => deps.transcribir!(a, m) : undefined

  /** conversación → dispositivo dueño (para el SSE) */
  const duenos = new Map<string, string>()
  /** dispositivo → conversación en curso */
  const actuales = new Map<string, string>()
  /** últimos eventos, para entregar los que llegan antes de conocer el id de la conversación */
  let recientes: { at: number; e: BrainEvent }[] = []

  let servidor: ServidorRemoto | null = null
  let lanError: string | undefined
  let lanPuerto: number | null = null
  let arrancando: Promise<void> | null = null
  let iniciado = false
  let quitarAjustes: (() => void) | null = null

  const urls = (): string[] => (servidor && lanPuerto ? ipsLocales(interfaces()).map((ip) => `https://${ip}:${lanPuerto}/`) : [])

  const status = (): RemoteStatus => ({
    lan: { running: Boolean(servidor), urls: urls(), devices: almacen.dispositivos(), ...(lanError ? { error: lanError } : {}) },
    telegram: bot.estado()
  })
  const avisar = (): void => {
    const s = status()
    for (const cb of oyentes) {
      try {
        cb(s)
      } catch {
        /* oyente roto */
      }
    }
  }

  const bot = crearBotTelegram({
    settings: deps.settings,
    almacen,
    emparejamiento,
    brain: deps.brain,
    transcribir,
    hayVoz,
    ejecutarRutina: deps.ejecutarRutina,
    recientes: (id) => recientes.filter((r) => r.e.conversationId === id).map((r) => r.e),
    alCambiar: avisar,
    log,
    fetch: deps._fetch
  })

  const traducir = (e: BrainEvent): EventoCelular | null => {
    switch (e.type) {
      case 'start':
        return { type: 'start' }
      case 'token':
        return { type: 'token', text: e.text }
      case 'tool-start':
        return { type: 'tool-start', id: e.call.id, name: e.call.name }
      case 'tool-end':
        return { type: 'tool-end', id: e.callId, ok: e.ok }
      case 'end':
        return { type: 'end', text: e.message.content }
      case 'error':
        return { type: 'error', error: e.error }
      default:
        return null
    }
  }

  /** marca la conversación como del dispositivo y le reenvía lo que ya se hubiera emitido */
  const adoptar = (deviceId: string, conversationId: string): void => {
    const anterior = actuales.get(deviceId)
    if (anterior && anterior !== conversationId && duenos.get(anterior) === deviceId) duenos.delete(anterior)
    actuales.set(deviceId, conversationId)
    if (duenos.get(conversationId) === deviceId) return
    duenos.set(conversationId, deviceId)
    for (const r of recientes) {
      if (r.e.conversationId !== conversationId) continue
      const ev = traducir(r.e)
      if (ev) servidor?.emitir(deviceId, ev)
    }
  }

  const enviarTexto = async (d: RemoteDevice, texto: string): Promise<{ conversationId: string }> => {
    const previa = actuales.get(d.id) ?? null
    if (previa) duenos.set(previa, d.id)
    let r: { conversationId: string } | null = null
    if (deps.ejecutarRutina) r = await deps.ejecutarRutina(texto)
    if (!r) r = await deps.brain.send(previa, texto)
    // si la conversación es la misma, los eventos ya fluyeron; si es nueva, se entregan los recientes
    if (r.conversationId !== previa) adoptar(d.id, r.conversationId)
    else actuales.set(d.id, r.conversationId)
    return r
  }

  const arrancarLan = async (): Promise<void> => {
    const { port } = deps.settings.get().remote
    const ips = ipsLocales(interfaces())
    try {
      const tls = await obtenerCertificado(deps.settings, deps.dataDir, ips)
      const s = crearServidorRemoto({
        tls,
        almacen,
        emparejamiento,
        log,
        manejador: {
          mensaje: enviarTexto,
          nueva: (d) => {
            const c = actuales.get(d.id)
            if (c) duenos.delete(c)
            actuales.delete(d.id)
          },
          hayVoz,
          async voz(d, audio, mime) {
            if (!deps.transcribir || !hayVoz()) return null
            const texto = (await deps.transcribir(audio, mime)).trim()
            if (!texto) return { texto: '' }
            const r = await enviarTexto(d, texto)
            return { texto, conversationId: r.conversationId }
          },
          salir: (d) => revocar(d.id),
          emparejado: () => avisar()
        }
      })
      lanPuerto = await s.escuchar(port, deps._host ?? '0.0.0.0')
      servidor = s
      lanError = undefined
      log('info', `Control desde el celular escuchando en el puerto ${lanPuerto}`)
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      lanError =
        err.code === 'EADDRINUSE'
          ? `El puerto ${port} está ocupado por otro programa. Cambia el puerto.`
          : err.code === 'EACCES'
            ? `Windows no permite usar el puerto ${port}. Prueba con otro mayor de 1024.`
            : `No se pudo iniciar el servidor: ${err.message ?? err}`
      log('error', lanError)
    }
    avisar()
  }

  const pararLan = async (): Promise<void> => {
    const s = servidor
    servidor = null
    lanPuerto = null
    if (s) await s.cerrar()
  }

  /** aplica los ajustes actuales (encender/apagar/cambiar puerto) */
  let puertoAplicado: number | null = null
  const reconciliar = (): void => {
    if (!iniciado) return
    const tarea = async (): Promise<void> => {
      if (arrancando) await arrancando
      if (!iniciado) return
      const r = deps.settings.get().remote
      const quiereLan = r.lanEnabled
      if (!quiereLan && (servidor || lanError)) {
        await pararLan()
        lanError = undefined
        avisar()
      } else if (quiereLan && (!servidor || puertoAplicado !== r.port)) {
        await pararLan()
        puertoAplicado = r.port
        await arrancarLan()
      }
      // sin token el bot se queda esperando y lo indica en el estado («Falta el token del bot»)
      if (r.telegramEnabled) bot.start()
      else bot.stop()
    }
    const cadena: Promise<void> = tarea()
      .then(async () => {
        // si se paró mientras arrancaba, no se deja nada escuchando
        if (!iniciado) await pararLan()
      })
      .catch((e: Error) => log('error', `Control remoto: ${e.message}`))
      .finally(() => {
        if (arrancando === cadena) arrancando = null
      })
    arrancando = cadena
  }

  const revocar = (id: string): void => {
    if (almacen.quitar(id)) log('info', 'Celular desvinculado')
    servidor?.desconectar(id)
    const c = actuales.get(id)
    if (c) duenos.delete(c)
    actuales.delete(id)
    avisar()
  }

  return {
    start() {
      if (iniciado) return
      iniciado = true
      quitarAjustes = deps.settings.onChange(() => reconciliar())
      reconciliar()
    },
    stop() {
      iniciado = false
      quitarAjustes?.()
      quitarAjustes = null
      bot.stop()
      puertoAplicado = null
      emparejamiento.anular()
      almacen.guardar()
      const previa = arrancando ?? Promise.resolve()
      return previa.then(pararLan).then(() => {
        lanError = undefined
        avisar()
      })
    },
    async esperar() {
      while (arrancando) await arrancando
    },
    status,
    async pair() {
      const p = emparejamiento.nuevo()
      const ips = ipsLocales(interfaces())
      const puerto = lanPuerto ?? deps.settings.get().remote.port
      const url = `https://${ips[0] ?? 'localhost'}:${puerto}/?p=${p.token}`
      const qr = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 2, width: 360, color: { dark: '#02060bff', light: '#ffffffff' } })
      log('info', 'Emparejamiento de celular iniciado (válido 5 minutos)')
      return { url, qr, code: p.codigo, expiresAt: p.expira }
    },
    revoke: revocar,
    onBrainEvent(e) {
      const ahora = Date.now()
      recientes.push({ at: ahora, e })
      if (recientes.length > MAX_RECIENTES || (recientes[0] && ahora - recientes[0].at > VIDA_RECIENTES_MS)) {
        recientes = recientes.filter((r) => ahora - r.at < VIDA_RECIENTES_MS).slice(-MAX_RECIENTES)
      }
      const dueno = duenos.get(e.conversationId)
      if (dueno && servidor) {
        const ev = traducir(e)
        if (ev) servidor.emitir(dueno, ev)
      }
      bot.onBrainEvent(e)
    },
    onStatus(cb) {
      oyentes.add(cb)
      return () => oyentes.delete(cb)
    }
  }
}
