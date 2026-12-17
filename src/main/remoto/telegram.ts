/**
 * Bot de Telegram propio del usuario para usar Zenpas fuera de casa.
 *  - Long polling (getUpdates) con offset persistido; reintentos con espera exponencial ante cortes de red.
 *  - Solo atiende a los usuarios de settings.remote.telegramAllowedUsers (id numérico o @usuario).
 *    Al resto le responde «No autorizado» y registra el intento.
 *  - /vincular <código> autoriza al remitente con un código de 6 dígitos generado en Ajustes › Celular.
 *  - Texto → cerebro (una conversación por chat) → responde con el texto final (dividido en trozos de 4096).
 *  - Notas de voz → getFile → transcribir → cerebro.
 */
import type { BrainEvent } from '@shared/types'
import type { SettingsStore } from '../contratos'
import type { Almacen, GestorEmparejamiento } from './almacen'

export const SECRETO_TELEGRAM = 'telegram-bot'
export const MAX_TELEGRAM = 4096
const MAX_VOZ_BYTES = 10 * 1024 * 1024
const ESPERA_RESPUESTA_MS = 10 * 60_000
const AVISO_LENTO_MS = 90_000

type Nivel = 'info' | 'warn' | 'error'

interface UsuarioTg {
  id: number
  username?: string
  first_name?: string
}
interface MensajeTg {
  message_id: number
  chat: { id: number; type: string }
  from?: UsuarioTg
  text?: string
  voice?: { file_id: string; mime_type?: string; file_size?: number; duration?: number }
  audio?: { file_id: string; mime_type?: string; file_size?: number }
}
interface UpdateTg {
  update_id: number
  message?: MensajeTg
}

/** Divide un texto en trozos de como mucho `max` caracteres, cortando por párrafo, línea o espacio si se puede. */
export function dividirMensaje(texto: string, max = MAX_TELEGRAM): string[] {
  const partes: string[] = []
  let resto = texto.trim()
  while (resto.length > max) {
    const ventana = resto.slice(0, max)
    let corte = ventana.lastIndexOf('\n\n')
    if (corte < max * 0.5) corte = ventana.lastIndexOf('\n')
    if (corte < max * 0.5) corte = ventana.lastIndexOf(' ')
    if (corte < max * 0.5) corte = max
    // no partir un par sustituto (emoji)
    const code = resto.charCodeAt(corte - 1)
    if (corte === max && code >= 0xd800 && code <= 0xdbff) corte--
    partes.push(resto.slice(0, corte).trimEnd())
    resto = resto.slice(corte).trimStart()
  }
  if (resto) partes.push(resto)
  return partes.length ? partes : ['']
}

/** ¿Está el remitente en la lista? Admite ids numéricos y @usuario (sin distinguir mayúsculas). */
export function usuarioAutorizado(lista: string[], u: UsuarioTg | undefined): boolean {
  if (!u) return false
  const id = String(u.id)
  const nombre = u.username ? `@${u.username.toLowerCase()}` : null
  return lista.some((x) => {
    const v = String(x).trim().toLowerCase()
    if (!v) return false
    if (/^-?\d+$/.test(v)) return v === id
    const conArroba = v.startsWith('@') ? v : `@${v}`
    return nombre !== null && conArroba === nombre
  })
}

export interface BotTelegram {
  start(): void
  stop(): void
  onBrainEvent(e: BrainEvent): void
  estado(): { running: boolean; botName?: string; error?: string }
}

export interface DepsTelegram {
  settings: SettingsStore
  almacen: Almacen
  emparejamiento: GestorEmparejamiento
  brain: { send(conversationId: string | null, text: string): Promise<{ conversationId: string }> }
  transcribir?(audio: Buffer, mime: string): Promise<string>
  hayVoz?(): boolean
  ejecutarRutina?(texto: string): Promise<{ conversationId: string } | null>
  /** eventos recientes ya emitidos de una conversación (por si llegaron antes de saber su id) */
  recientes(conversationId: string): BrainEvent[]
  alCambiar(): void
  log(nivel: Nivel, msg: string): void
  fetch?: typeof fetch
  /** espera entre reintentos (inyectable para pruebas) */
  dormir?(ms: number, señal: AbortSignal): Promise<void>
  pollTimeoutSeg?: number
}

class ErrorTg extends Error {
  constructor(
    public codigo: number,
    mensaje: string
  ) {
    super(mensaje)
  }
}

const dormirReal = (ms: number, s: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (s.aborted) return resolve()
    const t = setTimeout(resolve, ms)
    s.addEventListener('abort', () => {
      clearTimeout(t)
      resolve()
    })
  })

const AYUDA = [
  'Hola, soy Zenpas. Escríbeme o mándame una nota de voz y lo hago en tu PC.',
  '',
  'Comandos:',
  '/nueva — empezar una conversación nueva',
  '/vincular <código> — autorizar esta cuenta con el código de Ajustes › Celular',
  '/ayuda — ver este mensaje',
  '',
  'Por seguridad, las acciones delicadas (enviar mensajes o correos, borrar archivos, comandos…) se aprueban en la pantalla del PC; desde aquí no se pueden aprobar.'
].join('\n')

export function crearBotTelegram(deps: DepsTelegram): BotTelegram {
  const f = deps.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a))
  const dormir = deps.dormir ?? dormirReal
  const pollSeg = deps.pollTimeoutSeg ?? 25
  let control: AbortController | null = null
  let activo = false
  let botName: string | undefined
  let error: string | undefined
  let tokenEnUso: string | null = null
  /** respuestas pendientes por conversación */
  const esperas = new Map<string, { resolver(t: { ok: boolean; texto: string }): void; herramientas: boolean }>()
  const colas = new Map<number, Promise<void>>()

  const cambiar = (e: string | undefined, nombre = botName): void => {
    if (e === error && nombre === botName) return
    error = e
    botName = nombre
    deps.alCambiar()
  }

  async function llamar<T>(token: string, metodo: string, cuerpo: Record<string, unknown>, señal?: AbortSignal, timeoutMs = 30_000): Promise<T> {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    const abortar = (): void => ctl.abort()
    señal?.addEventListener('abort', abortar)
    try {
      const r = await f(`https://api.telegram.org/bot${token}/${metodo}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: ctl.signal
      })
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; error_code?: number }
      if (!r.ok || !j.ok) throw new ErrorTg(j.error_code ?? r.status, j.description ?? `HTTP ${r.status}`)
      return j.result as T
    } finally {
      clearTimeout(t)
      señal?.removeEventListener('abort', abortar)
    }
  }

  const enviar = async (token: string, chatId: number, texto: string): Promise<void> => {
    for (const parte of dividirMensaje(texto || '(sin respuesta)')) {
      await llamar(token, 'sendMessage', { chat_id: chatId, text: parte, disable_web_page_preview: true }).catch((e: Error) =>
        deps.log('warn', `Telegram: no se pudo enviar un mensaje (${e.message})`)
      )
    }
  }

  /** espera el evento 'end' (o 'error') de una conversación */
  const esperarRespuesta = (conversationId: string, token: string, chatId: number): Promise<{ ok: boolean; texto: string }> =>
    new Promise((resolve) => {
      let terminado = false
      const fin = (r: { ok: boolean; texto: string }): void => {
        if (terminado) return
        terminado = true
        clearInterval(escribiendo)
        clearTimeout(lento)
        clearTimeout(limite)
        esperas.delete(conversationId)
        resolve(r)
      }
      const escribiendo = setInterval(() => void llamar(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => undefined), 4500)
      const lento = setTimeout(() => {
        const e = esperas.get(conversationId)
        void enviar(token, chatId, e?.herramientas ? 'Sigo trabajando… Si la acción necesita permiso, apruébala en la pantalla del PC.' : 'Sigo pensando…')
      }, AVISO_LENTO_MS)
      const limite = setTimeout(() => fin({ ok: false, texto: 'La respuesta tardó demasiado. Revisa Zenpas en el PC.' }), ESPERA_RESPUESTA_MS)
      esperas.set(conversationId, { resolver: fin, herramientas: false })
      // por si el final llegó antes de conocer el id de la conversación
      for (const e of deps.recientes(conversationId)) aplicar(e)
    })

  function aplicar(e: BrainEvent): void {
    const w = esperas.get(e.conversationId)
    if (!w) return
    if (e.type === 'tool-start') w.herramientas = true
    else if (e.type === 'end') w.resolver({ ok: true, texto: e.message.content })
    else if (e.type === 'error') w.resolver({ ok: false, texto: `Error: ${e.error}` })
  }

  const conversar = async (token: string, chatId: number, texto: string): Promise<void> => {
    void llamar(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => undefined)
    const clave = String(chatId)
    try {
      let r: { conversationId: string } | null = null
      if (deps.ejecutarRutina) r = await deps.ejecutarRutina(texto)
      if (!r) r = await deps.brain.send(deps.almacen.datos().telegramChats[clave] ?? null, texto)
      if (deps.almacen.datos().telegramChats[clave] !== r.conversationId) deps.almacen.setChat(clave, r.conversationId)
      const respuesta = await esperarRespuesta(r.conversationId, token, chatId)
      await enviar(token, chatId, respuesta.texto)
    } catch (e) {
      await enviar(token, chatId, `No pude procesarlo: ${(e as Error)?.message ?? e}`)
    }
  }

  const descargarVoz = async (token: string, fileId: string): Promise<Buffer> => {
    const archivo = await llamar<{ file_path?: string; file_size?: number }>(token, 'getFile', { file_id: fileId })
    if (!archivo.file_path) throw new Error('Telegram no devolvió el archivo.')
    if ((archivo.file_size ?? 0) > MAX_VOZ_BYTES) throw new Error('La nota de voz es demasiado larga.')
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 60_000)
    try {
      const r = await f(`https://api.telegram.org/file/bot${token}/${archivo.file_path}`, { signal: ctl.signal })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length > MAX_VOZ_BYTES) throw new Error('La nota de voz es demasiado larga.')
      return buf
    } finally {
      clearTimeout(t)
    }
  }

  const procesar = async (token: string, m: MensajeTg): Promise<void> => {
    const chatId = m.chat.id
    const texto = (m.text ?? '').trim()
    const comando = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(texto)
    const ajustes = deps.settings.get()
    const autorizado = usuarioAutorizado(ajustes.remote.telegramAllowedUsers, m.from)
    const quien = m.from ? `${m.from.id}${m.from.username ? ` (@${m.from.username})` : ''}` : 'desconocido'

    if (comando?.[1]?.toLowerCase() === 'vincular') {
      if (m.chat.type !== 'private') return enviar(token, chatId, 'Por seguridad, vincula tu cuenta en un chat privado con el bot.')
      if (autorizado) return enviar(token, chatId, 'Tu cuenta ya está autorizada.')
      const r = deps.emparejamiento.canjearCodigo((comando[2] ?? '').trim())
      if (!r.ok || !m.from) {
        deps.log('warn', `Telegram: /vincular fallido de ${quien} (${r.ok ? 'sin remitente' : r.motivo})`)
        return enviar(token, chatId, r.ok ? 'No autorizado.' : r.motivo === 'caducado' ? 'El código caducó. Genera otro en Ajustes › Celular.' : 'Código incorrecto o caducado.')
      }
      const lista = [...new Set([...deps.settings.get().remote.telegramAllowedUsers, String(m.from.id)])]
      deps.settings.update({ remote: { ...deps.settings.get().remote, telegramAllowedUsers: lista } })
      deps.log('info', `Telegram: cuenta ${quien} autorizada con código`)
      deps.alCambiar()
      return enviar(token, chatId, `Listo, ${m.from.first_name ?? 'tu cuenta'} quedó autorizada. Ya puedes hablarme.\n\n${AYUDA}`)
    }

    if (!autorizado) {
      deps.log('warn', `Telegram: mensaje rechazado de ${quien}: no está en la lista de autorizados`)
      return enviar(token, chatId, 'No autorizado.')
    }

    if (comando) {
      const c = comando[1]!.toLowerCase()
      if (c === 'start' || c === 'ayuda' || c === 'help') return enviar(token, chatId, AYUDA)
      if (c === 'nueva') {
        deps.almacen.setChat(String(chatId), null)
        return enviar(token, chatId, 'Empezamos una conversación nueva.')
      }
      return enviar(token, chatId, 'No conozco ese comando. Escribe /ayuda.')
    }

    const voz = m.voice ?? m.audio
    if (voz) {
      if (!deps.transcribir || (deps.hayVoz && !deps.hayVoz())) return enviar(token, chatId, 'La transcripción de voz no está configurada en el PC. Escríbeme el mensaje o usa el dictado del teclado.')
      if ((voz.file_size ?? 0) > MAX_VOZ_BYTES) return enviar(token, chatId, 'La nota de voz es demasiado larga.')
      try {
        void llamar(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => undefined)
        const audio = await descargarVoz(token, voz.file_id)
        const dicho = (await deps.transcribir(audio, voz.mime_type ?? 'audio/ogg')).trim()
        if (!dicho) return enviar(token, chatId, 'No entendí la nota de voz.')
        await enviar(token, chatId, `🎙 «${dicho.slice(0, 500)}»`)
        return conversar(token, chatId, dicho)
      } catch (e) {
        return enviar(token, chatId, `No pude transcribir la nota de voz: ${(e as Error)?.message ?? e}`)
      }
    }
    if (!texto) return enviar(token, chatId, 'Por ahora entiendo texto y notas de voz.')
    return conversar(token, chatId, texto.slice(0, 4000))
  }

  /** encola por chat para responder en orden sin bloquear el sondeo */
  const encolar = (token: string, m: MensajeTg): void => {
    const previa = colas.get(m.chat.id) ?? Promise.resolve()
    const sig = previa
      .then(() => procesar(token, m))
      .catch((e: Error) => deps.log('error', `Telegram: ${e.message}`))
      .finally(() => {
        if (colas.get(m.chat.id) === sig) colas.delete(m.chat.id)
      })
    colas.set(m.chat.id, sig)
  }

  async function bucle(señal: AbortSignal): Promise<void> {
    let espera = 1000
    while (!señal.aborted) {
      const token = deps.settings.getSecret(SECRETO_TELEGRAM)?.trim() || null
      if (!token) {
        cambiar('Falta el token del bot.', undefined)
        await dormir(5000, señal)
        continue
      }
      try {
        if (token !== tokenEnUso || !botName) {
          const yo = await llamar<{ username?: string }>(token, 'getMe', {}, señal)
          tokenEnUso = token
          cambiar(undefined, yo.username ? `@${yo.username}` : undefined)
          deps.log('info', `Telegram: conectado como ${botName ?? 'bot'}`)
        }
        const offset = deps.almacen.datos().telegramOffset
        const updates = await llamar<UpdateTg[]>(
          token,
          'getUpdates',
          { offset: offset || undefined, timeout: pollSeg, allowed_updates: ['message'] },
          señal,
          (pollSeg + 15) * 1000
        )
        if (señal.aborted) break
        if (error) cambiar(undefined)
        espera = 1000
        if (updates.length) {
          // se confirma antes de procesar: cada actualización se atiende como mucho una vez
          deps.almacen.setOffset(Math.max(...updates.map((u) => u.update_id)) + 1)
          for (const u of updates) if (u.message?.chat) encolar(token, u.message)
        }
      } catch (e) {
        if (señal.aborted) break
        const err = e as ErrorTg
        if (err.codigo === 401 || err.codigo === 404) {
          tokenEnUso = null
          cambiar('El token del bot no es válido. Cópialo de nuevo desde @BotFather.', undefined)
          await dormir(30_000, señal)
          continue
        }
        if (err.codigo === 409) cambiar('Otro programa está usando este bot (o tiene un webhook). Ciérralo o crea un bot nuevo.')
        else cambiar(`Sin conexión con Telegram (${err.message || 'red'}). Reintentando…`)
        await dormir(espera, señal)
        espera = Math.min(espera * 2, 60_000)
      }
    }
  }

  return {
    start() {
      if (activo) return
      activo = true
      control = new AbortController()
      const s = control.signal
      void bucle(s).finally(() => {
        if (control?.signal === s) activo = false
      })
      deps.alCambiar()
    },
    stop() {
      if (!activo) return
      activo = false
      control?.abort()
      control = null
      tokenEnUso = null
      botName = undefined
      error = undefined
      for (const w of esperas.values()) w.resolver({ ok: false, texto: 'Zenpas se detuvo.' })
      deps.alCambiar()
    },
    onBrainEvent: aplicar,
    estado: () => ({ running: activo && !error && Boolean(botName), botName, error })
  }
}
