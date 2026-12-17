/**
 * Servidor HTTPS de la red local para la web del celular.
 *
 * Seguridad:
 *  - Sin token de dispositivo solo se sirve la página (HTML/CSS/JS/iconos/manifest) y el canje de emparejamiento.
 *  - Token en `Authorization: Bearer …`; se compara su SHA-256 con los guardados (nunca se guarda en claro).
 *  - Límites: tamaño de cuerpo (16 KB JSON, 8 MB audio), peticiones por IP, intentos de emparejamiento y fallos de
 *    autenticación por IP (bloqueo temporal), conexiones SSE por dispositivo y totales.
 *  - CORS cerrado: no se emite ninguna cabecera Access-Control-*, se rechazan OPTIONS y peticiones con Origin ajeno.
 *  - Cabeceras: CSP estricta solo 'self', nosniff, no-referrer, sin iframes, COOP/CORP, Permissions-Policy, no-store en la API.
 */
import { createServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { z } from 'zod'
import type { RemoteDevice } from '@shared/types'
import type { Almacen, GestorEmparejamiento } from './almacen'
import { Limitador, nombreDesdeAgente } from './red'
import { PAGINA_HTML, MANIFEST } from './web/pagina'
import { ESTILO_CSS } from './web/estilo'
import { CLIENTE_JS } from './web/cliente'
import { iconoPng } from './web/icono'

export const MAX_JSON = 16 * 1024
export const MAX_AUDIO = 8 * 1024 * 1024
const MAX_SSE_POR_DISPOSITIVO = 4
const MAX_SSE_TOTAL = 32

/** Evento simplificado que viaja al celular. */
export type EventoCelular =
  | { type: 'start' }
  | { type: 'token'; text: string }
  | { type: 'tool-start'; id: string; name: string }
  | { type: 'tool-end'; id: string; ok: boolean }
  | { type: 'end'; text: string }
  | { type: 'error'; error: string }

export interface ManejadorRemoto {
  mensaje(d: RemoteDevice, texto: string): Promise<{ conversationId: string }>
  nueva(d: RemoteDevice): void
  hayVoz(): boolean
  /** transcribe y envía; null si no hay transcripción configurada */
  voz(d: RemoteDevice, audio: Buffer, mime: string): Promise<{ texto: string; conversationId?: string } | null>
  /** el dispositivo se desvincula a sí mismo */
  salir(d: RemoteDevice): void
  /** un dispositivo nuevo quedó emparejado */
  emparejado(d: RemoteDevice): void
}

export interface LimitesServidor {
  peticionesPorMinuto: number
  fallosAuth: number
  intentosEmparejar: number
  mensajesPorMinuto: number
  vozPorMinuto: number
}

export const LIMITES_POR_DEFECTO: LimitesServidor = { peticionesPorMinuto: 240, fallosAuth: 20, intentosEmparejar: 10, mensajesPorMinuto: 40, vozPorMinuto: 20 }

export interface ServidorRemoto {
  escuchar(puerto: number, host: string): Promise<number>
  cerrar(): Promise<void>
  emitir(deviceId: string, e: EventoCelular): void
  desconectar(deviceId: string): void
  conexiones(): number
}

class ErrorHttp extends Error {
  constructor(
    public status: number,
    mensaje: string,
    public codigo?: string
  ) {
    super(mensaje)
  }
}

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ')

function cabecerasSeguridad(res: ServerResponse): void {
  res.setHeader('Content-Security-Policy', CSP)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
}

function json(res: ServerResponse, status: number, cuerpo: unknown): void {
  const datos = JSON.stringify(cuerpo)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(datos) })
  res.end(datos)
}

function leerCuerpo(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declarado = Number(req.headers['content-length'] ?? NaN)
    if (Number.isFinite(declarado) && declarado > max) {
      reject(new ErrorHttp(413, 'La petición es demasiado grande.'))
      req.resume()
      return
    }
    const trozos: Buffer[] = []
    let total = 0
    let abortado = false
    req.on('data', (c: Buffer) => {
      if (abortado) return
      total += c.length
      if (total > max) {
        abortado = true
        reject(new ErrorHttp(413, 'La petición es demasiado grande.'))
        req.resume()
        return
      }
      trozos.push(c)
    })
    req.on('end', () => !abortado && resolve(Buffer.concat(trozos)))
    req.on('error', (e) => !abortado && reject(e))
  })
}

async function leerJson<T>(req: IncomingMessage, esquema: z.ZodType<T>): Promise<T> {
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) throw new ErrorHttp(415, 'Se esperaba JSON.')
  const crudo = await leerCuerpo(req, MAX_JSON)
  let datos: unknown
  try {
    datos = JSON.parse(crudo.toString('utf8') || '{}')
  } catch {
    throw new ErrorHttp(400, 'JSON inválido.')
  }
  const r = esquema.safeParse(datos)
  if (!r.success) throw new ErrorHttp(400, 'Datos inválidos.')
  return r.data
}

const ESQ_EMPAREJAR = z.union([z.object({ token: z.string().min(10).max(200) }).strict(), z.object({ codigo: z.string().regex(/^\d{6}$/) }).strict()])
const ESQ_MENSAJE = z.object({ texto: z.string().trim().min(1).max(4000) }).strict()
const ESQ_VACIO = z.object({}).strict()
const MIME_AUDIO = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|m4a|x-m4a|3gpp|amr)$/i

const ESTATICOS: Record<string, { tipo: string; cuerpo: () => string | Buffer; cache: string }> = {
  '/': { tipo: 'text/html; charset=utf-8', cuerpo: () => PAGINA_HTML, cache: 'no-cache' },
  '/index.html': { tipo: 'text/html; charset=utf-8', cuerpo: () => PAGINA_HTML, cache: 'no-cache' },
  '/app.js': { tipo: 'text/javascript; charset=utf-8', cuerpo: () => CLIENTE_JS, cache: 'no-cache' },
  '/estilo.css': { tipo: 'text/css; charset=utf-8', cuerpo: () => ESTILO_CSS, cache: 'no-cache' },
  '/manifest.webmanifest': { tipo: 'application/manifest+json; charset=utf-8', cuerpo: () => MANIFEST, cache: 'no-cache' },
  '/icono-180.png': { tipo: 'image/png', cuerpo: () => iconoPng(180), cache: 'max-age=86400' },
  '/icono-192.png': { tipo: 'image/png', cuerpo: () => iconoPng(192), cache: 'max-age=86400' },
  '/icono-512.png': { tipo: 'image/png', cuerpo: () => iconoPng(512), cache: 'max-age=86400' },
  '/favicon.ico': { tipo: 'image/png', cuerpo: () => iconoPng(64), cache: 'max-age=86400' }
}

export function crearServidorRemoto(op: {
  tls: { cert: string; key: string }
  almacen: Almacen
  emparejamiento: GestorEmparejamiento
  manejador: ManejadorRemoto
  limites?: Partial<LimitesServidor>
  log?(nivel: 'info' | 'warn' | 'error', msg: string): void
}): ServidorRemoto {
  const lim = { ...LIMITES_POR_DEFECTO, ...op.limites }
  const porIp = new Limitador(lim.peticionesPorMinuto, 60_000)
  const fallos = new Limitador(lim.fallosAuth, 10 * 60_000)
  const emparejar = new Limitador(lim.intentosEmparejar, 10 * 60_000)
  const mensajes = new Limitador(lim.mensajesPorMinuto, 60_000)
  const vozLim = new Limitador(lim.vozPorMinuto, 60_000)
  const log = op.log ?? (() => undefined)
  const sse = new Map<string, Set<ServerResponse>>()
  const sockets = new Set<Socket>()
  let latido: ReturnType<typeof setInterval> | null = null

  const totalSse = (): number => [...sse.values()].reduce((n, s) => n + s.size, 0)

  const autenticar = (req: IncomingMessage, ip: string): RemoteDevice => {
    if (fallos.excedido(ip)) throw new ErrorHttp(429, 'Demasiados intentos fallidos. Espera unos minutos.')
    const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(String(req.headers.authorization ?? ''))
    const d = m ? op.almacen.autenticar(m[1]!) : null
    if (!d) {
      fallos.anotar(ip)
      throw new ErrorHttp(401, 'Este celular no está vinculado.', 'no-autorizado')
    }
    op.almacen.tocar(d.id)
    return d
  }

  const abrirEventos = (req: IncomingMessage, res: ServerResponse, d: RemoteDevice): void => {
    const propias = sse.get(d.id) ?? new Set<ServerResponse>()
    if (propias.size >= MAX_SSE_POR_DISPOSITIVO) {
      // se cierra la conexión más antigua del mismo celular (pestañas viejas, reconexiones)
      const vieja = propias.values().next().value
      if (vieja) {
        propias.delete(vieja)
        vieja.end()
      }
    }
    if (totalSse() >= MAX_SSE_TOTAL) throw new ErrorHttp(503, 'Demasiadas conexiones abiertas.')
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    res.write(': conectado\n\n')
    propias.add(res)
    sse.set(d.id, propias)
    req.socket.setTimeout(0)
    const quitar = (): void => {
      propias.delete(res)
      if (!propias.size) sse.delete(d.id)
    }
    req.on('close', quitar)
    res.on('close', quitar)
  }

  const atender = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const ip = req.socket.remoteAddress ?? '?'
    cabecerasSeguridad(res)
    if (!porIp.permitir(ip)) throw new ErrorHttp(429, 'Demasiadas peticiones. Espera un momento.')
    const metodo = req.method ?? 'GET'
    let ruta: string
    try {
      ruta = new URL(req.url ?? '/', 'https://zenpas.local').pathname
    } catch {
      throw new ErrorHttp(400, 'Ruta inválida.')
    }
    if (metodo === 'OPTIONS') throw new ErrorHttp(403, 'Origen no permitido.')
    // CORS cerrado: si hay Origin debe ser este mismo servidor
    const origen = req.headers.origin
    if (origen !== undefined && origen !== `https://${req.headers.host ?? ''}`) throw new ErrorHttp(403, 'Origen no permitido.')

    const est = ESTATICOS[ruta]
    if (est) {
      if (metodo !== 'GET' && metodo !== 'HEAD') throw new ErrorHttp(405, 'Método no permitido.')
      const cuerpo = est.cuerpo()
      res.writeHead(200, { 'Content-Type': est.tipo, 'Cache-Control': est.cache, 'Content-Length': Buffer.byteLength(cuerpo) })
      res.end(metodo === 'HEAD' ? undefined : cuerpo)
      return
    }
    if (!ruta.startsWith('/api/')) throw new ErrorHttp(404, 'No encontrado.')

    if (ruta === '/api/emparejar') {
      if (metodo !== 'POST') throw new ErrorHttp(405, 'Método no permitido.')
      if (!emparejar.permitir(ip)) throw new ErrorHttp(429, 'Demasiados intentos de vincular. Espera unos minutos.')
      const cuerpo = await leerJson(req, ESQ_EMPAREJAR)
      const r = 'token' in cuerpo ? op.emparejamiento.canjearToken(cuerpo.token) : op.emparejamiento.canjearCodigo(cuerpo.codigo)
      if (!r.ok) {
        log('warn', `Intento de emparejamiento fallido desde ${ip} (${r.motivo})`)
        const texto =
          r.motivo === 'caducado'
            ? 'El código caducó.'
            : r.motivo === 'bloqueado'
              ? 'Demasiados intentos: el código se anuló.'
              : r.motivo === 'sin-emparejamiento'
                ? 'No hay ningún emparejamiento activo.'
                : 'Código incorrecto o ya usado.'
        throw new ErrorHttp(403, texto, r.motivo)
      }
      const { dispositivo, token } = op.almacen.agregarDispositivo(nombreDesdeAgente(req.headers['user-agent']))
      log('info', `Celular emparejado: ${dispositivo.name}`)
      op.manejador.emparejado(dispositivo)
      json(res, 200, { token, dispositivo: { id: dispositivo.id, nombre: dispositivo.name } })
      return
    }

    // ───── todo lo demás exige token de dispositivo ─────
    const d = autenticar(req, ip)
    switch (`${metodo} ${ruta}`) {
      case 'GET /api/estado':
        json(res, 200, { dispositivo: d.name, voz: op.manejador.hayVoz() })
        return
      case 'GET /api/eventos':
        abrirEventos(req, res, d)
        return
      case 'POST /api/mensaje': {
        if (!mensajes.permitir(d.id)) throw new ErrorHttp(429, 'Vas muy rápido. Espera un momento.')
        const { texto } = await leerJson(req, ESQ_MENSAJE)
        const r = await op.manejador.mensaje(d, texto)
        json(res, 200, { conversationId: r.conversationId })
        return
      }
      case 'POST /api/nueva':
        await leerJson(req, ESQ_VACIO)
        op.manejador.nueva(d)
        json(res, 200, { ok: true })
        return
      case 'POST /api/salir':
        await leerJson(req, ESQ_VACIO)
        op.manejador.salir(d)
        json(res, 200, { ok: true })
        return
      case 'POST /api/voz': {
        const mime = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
        if (!MIME_AUDIO.test(mime)) throw new ErrorHttp(415, 'Formato de audio no admitido.')
        if (!op.manejador.hayVoz()) {
          req.resume()
          throw new ErrorHttp(503, 'La transcripción de voz no está configurada en el PC.', 'sin-transcripcion')
        }
        if (!vozLim.permitir(d.id)) throw new ErrorHttp(429, 'Demasiados audios seguidos. Espera un momento.')
        const audio = await leerCuerpo(req, MAX_AUDIO)
        if (audio.length < 200) throw new ErrorHttp(400, 'El audio está vacío.')
        const r = await op.manejador.voz(d, audio, mime)
        if (!r) throw new ErrorHttp(503, 'La transcripción de voz no está configurada en el PC.', 'sin-transcripcion')
        json(res, 200, r)
        return
      }
      default:
        throw new ErrorHttp(404, 'No encontrado.')
    }
  }

  const servidor: Server = createServer(
    { cert: op.tls.cert, key: op.tls.key, minVersion: 'TLSv1.2' },
    (req, res) => {
      atender(req, res).catch((e: unknown) => {
        const status = e instanceof ErrorHttp ? e.status : 500
        if (!(e instanceof ErrorHttp)) log('error', `Error del servidor del celular: ${(e as Error)?.message ?? e}`)
        if (res.headersSent) {
          res.end()
          return
        }
        const mensaje = e instanceof ErrorHttp ? e.message : 'Error interno.'
        if (status === 413 || status === 429) res.setHeader('Connection', 'close')
        json(res, status, { error: mensaje, codigo: e instanceof ErrorHttp ? e.codigo : undefined })
      })
    }
  )
  servidor.headersTimeout = 15_000
  servidor.requestTimeout = 60_000
  servidor.keepAliveTimeout = 5_000
  servidor.maxHeadersCount = 50
  servidor.maxConnections = 128
  servidor.on('connection', (s: Socket) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  servidor.on('tlsClientError', () => {
    /* aviso del certificado rechazado por el celular, sondas… se ignora */
  })
  servidor.on('clientError', (_e, s) => s.destroy())

  return {
    escuchar(puerto, host) {
      return new Promise((resolve, reject) => {
        const alError = (e: Error): void => reject(e)
        servidor.once('error', alError)
        servidor.listen(puerto, host, () => {
          servidor.off('error', alError)
          servidor.on('error', (e) => log('error', `Servidor del celular: ${e.message}`))
          latido = setInterval(() => {
            for (const lista of sse.values()) for (const r of lista) r.write(': latido\n\n')
          }, 20_000)
          latido.unref?.()
          const dir = servidor.address()
          resolve(typeof dir === 'object' && dir ? dir.port : puerto)
        })
      })
    },
    cerrar() {
      if (latido) clearInterval(latido)
      latido = null
      for (const lista of sse.values()) for (const r of lista) r.end()
      sse.clear()
      return new Promise((resolve) => {
        servidor.close(() => resolve())
        for (const s of sockets) s.destroy()
        if (!servidor.listening) resolve()
      })
    },
    emitir(deviceId, e) {
      const lista = sse.get(deviceId)
      if (!lista) return
      const datos = `data: ${JSON.stringify(e)}\n\n`
      for (const r of lista) r.write(datos)
    },
    desconectar(deviceId) {
      const lista = sse.get(deviceId)
      if (!lista) return
      for (const r of lista) r.end()
      sse.delete(deviceId)
    },
    conexiones: totalSse
  }
}
