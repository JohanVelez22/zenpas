/**
 * Registro de eventos de Zenpas: qué pasó, en qué módulo y con qué detalle, para saber exactamente qué falló.
 *
 *  · Persistencia JSON Lines en `dataDir/registro/zenpas.log`, con rotación (2 MB × 3 archivos:
 *    zenpas.log, zenpas.log.1, zenpas.log.2).
 *  · Buffer en memoria de las últimas ~2000 entradas (al arrancar se recuperan las de la sesión anterior,
 *    así se ve qué falló justo antes de un cierre inesperado).
 *  · Escritura asíncrona agrupada (una sola escritura por ráfaga) y volcado síncrono para emergencias.
 *  · Nunca se guardan secretos (ver ./redaccion); el informe para compartir oculta además correos,
 *    teléfonos y el nombre de usuario de las rutas.
 *
 * Sin dependencias de Electron: se prueba con vitest y se integra desde src/main/index.ts.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { inspect } from 'node:util'
import type { BrainEvent, LogEntry, LogFilter, LogLevel, ToolCall, ToolResult } from '@shared/types'
import type { ToolContext } from '../contratos'
import { ocultarSecretos } from '../herramientas/auditoria'
import { redactarSecretos, redactarTodo } from './redaccion'
import { describirSistema } from './sistema'

export { redactarPersonales, redactarSecretos, redactarTodo } from './redaccion'
export { describirSistema, nombreWindows } from './sistema'

export const NIVELES: LogLevel[] = ['error', 'aviso', 'info', 'debug']
const ETIQUETA_NIVEL: Record<LogLevel, string> = { error: 'ERROR', aviso: 'AVISO', info: 'INFO', debug: 'DEBUG' }

const MAX_MENSAJE = 2000
const MAX_DETALLE = 32_000
const MAX_DETALLE_INFORME = 6000

export interface OpcionesRegistro {
  /** tamaño a partir del cual se rota el archivo (2 MB) */
  maxBytes?: number
  /** archivos que se conservan contando el actual (3) */
  maxArchivos?: number
  /** entradas en memoria (2000) */
  maxMemoria?: number
  /** milisegundos que se agrupan las escrituras (250) */
  esperaEscritura?: number
  /** una entrada idéntica (nivel + mensaje) dentro de esta ventana se descarta (3000 ms; 0 = nunca) */
  ventanaDuplicados?: number
  ahora?: () => number
  /** versión de Zenpas para la cabecera del informe */
  appVersion?: string
  /** líneas de la cabecera sobre el equipo (por defecto: Windows, CPU, RAM y motor) */
  infoSistema?: () => string | string[] | Promise<string | string[]>
  /** proveedor de IA activo y su modelo */
  infoProveedor?: () => { proveedor: string; modelo?: string } | null | undefined
  /** consola para avisar si no se puede escribir el archivo (se captura al crear: nunca la envuelta) */
  consola?: Pick<Console, 'warn'>
}

export interface Registro {
  /** carpeta del registro (dataDir/registro) */
  readonly folder: string
  /** archivo actual (dataDir/registro/zenpas.log) */
  readonly archivo: string
  /** registra una entrada; devuelve null si se descartó (duplicada o durante un aviso interno) */
  log(level: LogLevel, source: string, message: string, detail?: unknown): LogEntry | null
  debug(source: string, message: string, detail?: unknown): LogEntry | null
  info(source: string, message: string, detail?: unknown): LogEntry | null
  aviso(source: string, message: string, detail?: unknown): LogEntry | null
  error(source: string, message: string, detail?: unknown): LogEntry | null
  /** entradas que cumplen el filtro, de la más reciente a la más antigua */
  list(filter?: LogFilter): LogEntry[]
  /** módulos con al menos una entrada, ordenados */
  sources(): string[]
  /** vacía la memoria y borra los archivos del registro */
  clear(): Promise<void>
  /** informe en texto plano, en orden cronológico, sin claves ni datos personales completos */
  report(filter?: LogFilter): Promise<string>
  onEntry(cb: (e: LogEntry) => void): () => void
  /** escribe ya lo pendiente (asíncrono) */
  flush(): Promise<void>
  /** escribe ya lo pendiente de forma síncrona (excepciones fatales, cierre de la app) */
  volcarSincrono(): void
}

/* ───────────────────────── utilidades de errores ───────────────────────── */

const pareceError = (e: unknown): e is Error =>
  e instanceof Error || (!!e && typeof e === 'object' && typeof (e as Error).message === 'string' && typeof (e as Error).stack === 'string')

/** Mensaje corto y legible de cualquier cosa lanzada. */
export function mensajeDeError(e: unknown): string {
  if (pareceError(e)) {
    const causa = (e as Error & { cause?: unknown }).cause
    const codigo = causa && typeof causa === 'object' ? ((causa as { code?: unknown }).code ?? (causa as { message?: unknown }).message) : undefined
    // fetch de Node: «fetch failed» no dice nada sin la causa (ECONNREFUSED, ENOTFOUND…)
    return codigo && typeof codigo === 'string' && !e.message.includes(codigo) ? `${e.message} (${codigo})` : e.message || e.name
  }
  if (typeof e === 'string') return e
  if (e === undefined || e === null) return String(e)
  try {
    return JSON.stringify(e).slice(0, 300)
  } catch {
    return String(e)
  }
}

/** Detalle completo de un error: pila, propiedades propias (code, status, errno…), causas encadenadas y AggregateError. */
export function errorADetalle(e: unknown, profundidad = 0): string {
  if (e === undefined || e === null) return ''
  if (typeof e === 'string') return e
  if (pareceError(e)) {
    const err = e as Error & { cause?: unknown; errors?: unknown[] }
    const cabecera = `${err.name || 'Error'}: ${err.message}`
    let out = typeof err.stack === 'string' && err.stack.trim() ? (err.stack.includes(err.message) ? err.stack : `${cabecera}\n${err.stack}`) : cabecera
    const extra: Record<string, unknown> = {}
    for (const k of Object.keys(err)) if (!['name', 'message', 'stack', 'cause', 'errors'].includes(k)) extra[k] = (err as unknown as Record<string, unknown>)[k]
    if (Object.keys(extra).length) {
      try {
        out += `\nDatos: ${JSON.stringify(ocultarSecretos(extra))}`
      } catch {
        /* propiedades circulares: se omiten */
      }
    }
    if (Array.isArray(err.errors) && profundidad < 3)
      err.errors.slice(0, 5).forEach((sub, i) => (out += `\n[${i + 1}] ${errorADetalle(sub, profundidad + 1).replace(/\n/g, '\n    ')}`))
    if (err.cause !== undefined && profundidad < 3) out += `\nCausa: ${errorADetalle(err.cause, profundidad + 1)}`
    return out
  }
  if (typeof e === 'object') {
    try {
      return JSON.stringify(ocultarSecretos(e), null, 2)
    } catch {
      return inspect(e, { depth: 3, breakLength: 120 })
    }
  }
  return String(e)
}

/* ───────────────────────── normalización y filtros ───────────────────────── */

const recortar = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max)}… [recortado: ${t.length - max} caracteres más]` : t)

const normalizar = (s: string): string =>
  s
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

const esNivel = (l: unknown): l is LogLevel => typeof l === 'string' && (NIVELES as string[]).includes(l)

function normalizarModulo(s: unknown): string {
  const t = typeof s === 'string' ? normalizar(s.trim()).replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') : ''
  return t.slice(0, 40) || 'sistema'
}

function aTexto(v: unknown): string {
  if (typeof v === 'string') return v
  if (v === undefined || v === null) return ''
  if (pareceError(v)) return mensajeDeError(v)
  try {
    return typeof v === 'object' ? JSON.stringify(v) : String(v)
  } catch {
    return String(v)
  }
}

/** Predicado de filtro común a list() y report(). */
export function crearPredicado(f: LogFilter = {}): (e: LogEntry) => boolean {
  const niveles = f.levels?.length ? new Set(f.levels) : null
  const modulo = f.source ? normalizar(f.source.trim()) : ''
  const terminos = f.text ? normalizar(f.text).split(/\s+/).filter(Boolean) : []
  return (e) => {
    if (niveles && !niveles.has(e.level)) return false
    if (modulo && e.source !== modulo) return false
    if (terminos.length) {
      const pajar = normalizar(`${e.source} ${e.message} ${e.detail ?? ''}`)
      return terminos.every((t) => pajar.includes(t))
    }
    return true
  }
}

const dos = (n: number): string => String(n).padStart(2, '0')
/** 2026-12-07 14:03:22.123 (hora local) */
export function fechaLocal(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}
function zonaHoraria(ts: number): string {
  const min = -new Date(ts).getTimezoneOffset()
  const signo = min >= 0 ? '+' : '-'
  return `UTC${signo}${dos(Math.floor(Math.abs(min) / 60))}:${dos(Math.abs(min) % 60)}`
}

/* ───────────────────────── registro ───────────────────────── */

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** rename con reintentos: en Windows el antivirus o el indexador pueden tener el archivo abierto un instante */
async function renombrar(de: string, a: string): Promise<void> {
  for (let intento = 0; ; intento++) {
    try {
      await rename(de, a)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return
      if (intento >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e
      await esperar(30 * (intento + 1))
    }
  }
}

function leerLineas(archivo: string): LogEntry[] {
  try {
    if (!existsSync(archivo)) return []
    const salida: LogEntry[] = []
    for (const linea of readFileSync(archivo, 'utf8').split('\n')) {
      if (!linea.trim()) continue
      try {
        const e = JSON.parse(linea) as LogEntry
        if (e && typeof e.id === 'string' && typeof e.ts === 'number' && esNivel(e.level) && typeof e.message === 'string')
          salida.push({ id: e.id, ts: e.ts, level: e.level, source: normalizarModulo(e.source), message: e.message, ...(e.detail ? { detail: String(e.detail) } : {}) })
      } catch {
        /* línea cortada por un apagón: se ignora */
      }
    }
    return salida
  } catch {
    return []
  }
}

export function createRegistro(dataDir: string, opts: OpcionesRegistro = {}): Registro {
  const folder = join(dataDir, 'registro')
  const archivo = join(folder, 'zenpas.log')
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024
  const maxArchivos = Math.max(1, opts.maxArchivos ?? 3)
  const maxMemoria = Math.max(10, opts.maxMemoria ?? 2000)
  const espera = opts.esperaEscritura ?? 250
  const ventanaDuplicados = opts.ventanaDuplicados ?? 3000
  const ahora = opts.ahora ?? Date.now
  // referencia fija: si luego se envuelve console.warn, el aviso de fallo no vuelve a entrar al registro
  const consola = opts.consola ?? { warn: console.warn.bind(console) }

  const rotados = (): string[] => Array.from({ length: maxArchivos - 1 }, (_, i) => `${archivo}.${i + 1}`)

  /* entradas de la sesión anterior: el archivo actual y, si hace falta, el rotado más reciente */
  let buffer: LogEntry[] = leerLineas(archivo)
  if (buffer.length < maxMemoria && maxArchivos > 1) buffer = [...leerLineas(`${archivo}.1`), ...buffer]
  if (buffer.length > maxMemoria) buffer = buffer.slice(-maxMemoria)

  const oyentes = new Set<(e: LogEntry) => void>()
  const recientes = new Map<string, number>()
  let pendientes: string[] = []
  let temporizador: ReturnType<typeof setTimeout> | null = null
  let cola: Promise<void> = Promise.resolve()
  let tamActual: number | null = null
  let secuencia = 0
  let avisando = false
  let ultimoAviso = 0

  const avisarFallo = (e: unknown): void => {
    const t = ahora()
    if (t - ultimoAviso < 60_000) return
    ultimoAviso = t
    avisando = true
    try {
      consola.warn('[zenpas] no se pudo escribir el registro de eventos', e)
    } catch {
      /* sin salida estándar (app empaquetada en Windows) */
    } finally {
      avisando = false
    }
  }

  async function rotar(): Promise<void> {
    if (maxArchivos === 1) {
      await rm(archivo, { force: true })
      return
    }
    await rm(`${archivo}.${maxArchivos - 1}`, { force: true })
    for (let i = maxArchivos - 2; i >= 1; i--) await renombrar(`${archivo}.${i}`, `${archivo}.${i + 1}`)
    await renombrar(archivo, `${archivo}.1`)
  }

  async function escribirLote(lineas: string[]): Promise<void> {
    const texto = lineas.join('')
    const bytes = Buffer.byteLength(texto, 'utf8')
    await mkdir(folder, { recursive: true })
    if (tamActual === null) tamActual = await stat(archivo).then((s) => s.size, () => 0)
    if (tamActual > 0 && tamActual + bytes > maxBytes) {
      await rotar()
      tamActual = 0
    }
    await appendFile(archivo, texto, 'utf8')
    tamActual += bytes
  }

  const flush = (): Promise<void> => {
    if (temporizador) {
      clearTimeout(temporizador)
      temporizador = null
    }
    if (pendientes.length) {
      const lote = pendientes
      pendientes = []
      cola = cola.then(() => escribirLote(lote)).catch(avisarFallo)
    }
    return cola
  }

  let urgente = false
  /** urgente: en el siguiente ciclo (errores); si no, agrupando durante `espera` ms */
  const programar = (esUrgente = false): void => {
    if (temporizador && (urgente || !esUrgente)) return
    if (temporizador) clearTimeout(temporizador)
    urgente = esUrgente
    temporizador = setTimeout(() => {
      temporizador = null
      void flush()
    }, esUrgente ? 0 : espera)
    // no mantener vivo el proceso solo por una escritura pendiente
    temporizador.unref?.()
  }

  const volcarSincrono = (): void => {
    if (temporizador) {
      clearTimeout(temporizador)
      temporizador = null
    }
    if (!pendientes.length) return
    const texto = pendientes.join('')
    pendientes = []
    try {
      mkdirSync(folder, { recursive: true })
      appendFileSync(archivo, texto, 'utf8')
      if (tamActual !== null) tamActual += Buffer.byteLength(texto, 'utf8')
    } catch (e) {
      avisarFallo(e)
    }
  }

  const esDuplicada = (level: LogLevel, message: string, ts: number): boolean => {
    if (ventanaDuplicados <= 0) return false
    const clave = `${level}\u0000${message}`
    const previo = recientes.get(clave)
    recientes.set(clave, ts)
    if (recientes.size > 300) for (const [k, t] of recientes) if (ts - t > ventanaDuplicados) recientes.delete(k)
    return previo !== undefined && ts - previo < ventanaDuplicados
  }

  const log = (level: LogLevel, source: string, message: string, detail?: unknown): LogEntry | null => {
    if (avisando) return null
    const nivel: LogLevel = esNivel(level) ? level : 'info'
    const ts = ahora()
    const mensaje = recortar(redactarSecretos(quitarAnsi(aTexto(message)).trim()), MAX_MENSAJE) || '(sin mensaje)'
    if (esDuplicada(nivel, mensaje, ts)) return null
    const textoDetalle = detail === undefined || detail === null || detail === '' ? '' : recortar(redactarSecretos(quitarAnsi(errorADetalle(detail))).trimEnd(), MAX_DETALLE)
    const entrada: LogEntry = {
      id: `${ts.toString(36)}-${(++secuencia).toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts,
      level: nivel,
      source: normalizarModulo(source),
      message: mensaje,
      ...(textoDetalle ? { detail: textoDetalle } : {})
    }
    buffer.push(entrada)
    if (buffer.length > maxMemoria + 200) buffer = buffer.slice(-maxMemoria)
    pendientes.push(JSON.stringify(entrada) + '\n')
    // los errores se escriben en el siguiente ciclo: puede que el proceso no dure mucho más
    // (y siguen pendientes por si una excepción fatal pide volcarSincrono justo después)
    programar(nivel === 'error')
    for (const cb of oyentes) {
      try {
        cb(entrada)
      } catch {
        /* un oyente roto no debe romper el registro (ni provocar recursión vía console.error) */
      }
    }
    return entrada
  }

  const list = (filter: LogFilter = {}): LogEntry[] => {
    const coincide = crearPredicado(filter)
    const limite = filter.limit && filter.limit > 0 ? filter.limit : Infinity
    const inicio = Math.max(0, buffer.length - maxMemoria)
    const res: LogEntry[] = []
    for (let i = buffer.length - 1; i >= inicio && res.length < limite; i--) if (coincide(buffer[i])) res.push(buffer[i])
    return res
  }

  const clear = async (): Promise<void> => {
    if (temporizador) {
      clearTimeout(temporizador)
      temporizador = null
    }
    pendientes = []
    buffer = []
    recientes.clear()
    cola = cola
      .then(async () => {
        for (const a of [archivo, ...rotados()]) await rm(a, { force: true })
        tamActual = 0
      })
      .catch(avisarFallo)
    await cola
  }

  const report = async (filter: LogFilter = {}): Promise<string> => {
    const entradas = list({ ...filter, limit: filter.limit ?? 500 }).reverse()
    const t = ahora()
    const lineas: string[] = [`Informe de Zenpas · ${fechaLocal(t).slice(0, 19)} (${zonaHoraria(t)})`, `Versión: ${opts.appVersion ?? 'desconocida'}`]
    try {
      const sis = await (opts.infoSistema ?? describirSistema)()
      lineas.push(...(Array.isArray(sis) ? sis : [sis]))
    } catch (e) {
      lineas.push(`Sistema: no disponible (${mensajeDeError(e)})`)
    }
    try {
      const p = opts.infoProveedor?.()
      lineas.push(p ? `Proveedor: ${p.proveedor}${p.modelo ? ` · modelo: ${p.modelo}` : ''}` : 'Proveedor: sin configurar')
    } catch (e) {
      lineas.push(`Proveedor: no disponible (${mensajeDeError(e)})`)
    }
    const cuenta = (l: LogLevel): number => entradas.filter((e) => e.level === l).length
    const filtros = [
      filter.levels?.length && filter.levels.length < NIVELES.length ? `niveles ${filter.levels.join(', ')}` : '',
      filter.source ? `módulo ${filter.source}` : '',
      filter.text ? `texto «${filter.text}»` : ''
    ].filter(Boolean)
    lineas.push(
      `Entradas: ${entradas.length} (errores ${cuenta('error')}, avisos ${cuenta('aviso')}, info ${cuenta('info')}, depuración ${cuenta('debug')})${filtros.length ? ` · filtro: ${filtros.join(' · ')}` : ''}`,
      'Claves, tokens, correos, teléfonos y nombre de usuario ocultos.',
      '─'.repeat(72)
    )
    if (!entradas.length) lineas.push('(sin eventos)')
    const ancho = Math.min(14, Math.max(8, ...entradas.map((e) => e.source.length)))
    for (const e of entradas) {
      lineas.push(`${fechaLocal(e.ts)}  ${ETIQUETA_NIVEL[e.level].padEnd(5)}  ${e.source.padEnd(ancho)}  ${e.message.replace(/\r?\n/g, ' ⏎ ')}`)
      if (e.detail) lineas.push(recortar(e.detail, MAX_DETALLE_INFORME).replace(/^/gm, '    '))
    }
    // redacción completa al final: también cubre la cabecera (modelo con ruta local, versión…)
    return redactarTodo(lineas.join('\n')) + '\n'
  }

  const crearAtajo =
    (nivel: LogLevel) =>
    (source: string, message: string, detail?: unknown): LogEntry | null =>
      log(nivel, source, message, detail)

  return {
    folder,
    archivo,
    log,
    debug: crearAtajo('debug'),
    info: crearAtajo('info'),
    aviso: crearAtajo('aviso'),
    error: crearAtajo('error'),
    list,
    sources: () => [...new Set(buffer.map((e) => e.source))].sort((a, b) => a.localeCompare(b, 'es')),
    clear,
    report,
    onEntry(cb) {
      oyentes.add(cb)
      return () => void oyentes.delete(cb)
    },
    flush,
    volcarSincrono
  }
}

/* ───────────────────────── captura global ───────────────────────── */

/** Lo mínimo de `process` que se usa (inyectable en pruebas). */
export interface ProcesoCaptura {
  on(evento: string, fn: (...a: any[]) => void): unknown
  removeListener(evento: string, fn: (...a: any[]) => void): unknown
}
export interface ConsolaCaptura {
  error: (...a: unknown[]) => void
  warn: (...a: unknown[]) => void
  /** solo se registran los console.info que empiezan por «[zenpas]» (tiempos del cerebro, visión…) */
  info?: (...a: unknown[]) => void
}

/** Módulos reconocidos tras el prefijo «[zenpas]» de los mensajes de consola. */
const MODULOS = new Set([
  'actualizaciones',
  'ajustes',
  'calendario',
  'camara',
  'cerebro',
  'contactos',
  'correo',
  'herramientas',
  'huella',
  'interfaz',
  'mcp',
  'memoria',
  'mensajeria',
  'musica',
  'navegador',
  'ocr',
  'plugins',
  'remoto',
  'rutinas',
  'telegram',
  'vision',
  'voz',
  'whatsapp',
  'widget'
])

/** Convierte los argumentos de console.error/warn en módulo, mensaje y detalle. */
export function describirArgumentos(args: unknown[]): { source: string; message: string; detail?: string } {
  const partes: string[] = []
  const detalles: string[] = []
  let source = 'consola'
  args.forEach((a, i) => {
    if (typeof a === 'string') {
      let t = a
      if (i === 0 && /^\s*\[zenpas\]/i.test(t)) {
        t = t.replace(/^\s*\[zenpas\]\s*/i, '')
        source = 'sistema'
        const primera = normalizar(t.split(/[\s:,.]/)[0] ?? '')
        if (MODULOS.has(primera)) source = primera
      }
      if (t) partes.push(t)
    } else if (pareceError(a)) {
      partes.push(mensajeDeError(a))
      detalles.push(errorADetalle(a))
    } else if (typeof a === 'number' || typeof a === 'boolean' || typeof a === 'bigint') partes.push(String(a))
    else if (a !== undefined) detalles.push(typeof a === 'object' && a !== null ? errorADetalle(a) : String(a))
  })
  const message = partes.join(' ').replace(/\s+/g, ' ').trim() || '(consola sin texto)'
  return { source, message, ...(detalles.length ? { detail: detalles.join('\n\n') } : {}) }
}

/**
 * Captura global del proceso principal: excepciones y promesas sin capturar, avisos de Node y
 * console.error/console.warn (la salida original se conserva). Devuelve una función para desinstalarla.
 * Con un oyente de 'uncaughtException' el proceso NO se cierra: el error queda registrado y la app sigue.
 */
export function instalarCapturaGlobal(registro: Registro, opc: { proceso?: ProcesoCaptura; consola?: ConsolaCaptura } = {}): () => void {
  const proceso: ProcesoCaptura = opc.proceso ?? process
  const consola: ConsolaCaptura = opc.consola ?? console
  let dentro = false
  const seguro = (fn: () => void): void => {
    if (dentro) return
    dentro = true
    try {
      fn()
    } catch {
      /* el registro nunca debe lanzar desde aquí */
    } finally {
      dentro = false
    }
  }

  const alExcepcion = (e: unknown): void =>
    seguro(() => {
      registro.error('sistema', `Excepción no controlada: ${mensajeDeError(e)}`, e)
      registro.volcarSincrono()
    })
  const alRechazo = (motivo: unknown): void => seguro(() => registro.error('sistema', `Promesa rechazada sin capturar: ${mensajeDeError(motivo)}`, motivo))
  const alAvisoNode = (w: unknown): void => seguro(() => registro.aviso('sistema', `Aviso de Node: ${mensajeDeError(w)}`, w))
  proceso.on('uncaughtException', alExcepcion)
  proceso.on('unhandledRejection', alRechazo)
  proceso.on('warning', alAvisoNode)

  const errorOriginal = consola.error
  const avisoOriginal = consola.warn
  const envolver = (original: (...a: unknown[]) => void, nivel: LogLevel): ((...a: unknown[]) => void) =>
    function envuelta(...args: unknown[]): void {
      try {
        original.apply(consola, args)
      } catch {
        /* EPIPE: sin consola en la app empaquetada */
      }
      seguro(() => {
        const d = describirArgumentos(args)
        registro.log(nivel, d.source, d.message, d.detail)
      })
    }
  const errorEnvuelto = envolver(errorOriginal, 'error')
  const avisoEnvuelto = envolver(avisoOriginal, 'aviso')
  consola.error = errorEnvuelto
  consola.warn = avisoEnvuelto
  const infoOriginal = consola.info
  const infoEnvuelto = infoOriginal
    ? function infoEnvuelta(...args: unknown[]): void {
        try {
          infoOriginal.apply(consola, args)
        } catch {
          /* EPIPE */
        }
        if (typeof args[0] !== 'string' || !/^\s*\[zenpas\]/i.test(args[0])) return
        seguro(() => {
          const d = describirArgumentos(args)
          registro.log('info', d.source, d.message, d.detail)
        })
      }
    : undefined
  if (infoEnvuelto) consola.info = infoEnvuelto

  return () => {
    proceso.removeListener('uncaughtException', alExcepcion)
    proceso.removeListener('unhandledRejection', alRechazo)
    proceso.removeListener('warning', alAvisoNode)
    if (consola.error === errorEnvuelto) consola.error = errorOriginal
    if (consola.warn === avisoEnvuelto) consola.warn = avisoOriginal
    if (infoEnvuelto && consola.info === infoEnvuelto) consola.info = infoOriginal
  }
}

/* ───────────────────────── instrumentación de módulos ───────────────────────── */

/** Registra los errores del cerebro (proveedor caído, 401, modelo inexistente…). Pensado para `emit` de createBrain. */
/** Quita los códigos de color de consola (ANSI) que traen librerías como node-llama-cpp. */
export function quitarAnsi(texto: string): string {
  // eslint-disable-next-line no-control-regex
  return texto.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\u001b\][^\u0007]*\u0007/g, '')
}

export function registrarEventoCerebro(registro: Registro, e: BrainEvent, contexto?: () => string | undefined): void {
  if (e.type !== 'error') return
  let ctx: string | undefined
  try {
    ctx = contexto?.()
  } catch {
    ctx = undefined
  }
  registro.error('cerebro', e.error, [ctx, `Conversación: ${e.conversationId}`].filter(Boolean).join('\n'))
}

/** Resultado no correcto que no es un fallo: el usuario rechazó la acción. */
const esRechazoDelUsuario = (r: ToolResult): boolean => /^El usuario no autorizó/i.test(r.content)

/**
 * Envuelve `execute` de un sistema de herramientas para registrar cada fallo (resultado ok:false o excepción)
 * con el nombre de la herramienta y sus argumentos sin secretos. Modifica el objeto y lo devuelve.
 */
export function instrumentarHerramientas<T extends { execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult> }>(tools: T, registro: Registro): T {
  const original = tools.execute.bind(tools)
  tools.execute = async (call: ToolCall, ctx: ToolContext): Promise<ToolResult> => {
    const inicio = Date.now()
    const nombre = typeof call?.name === 'string' ? call.name : '(sin nombre)'
    const argumentos = (): string => {
      try {
        return `Argumentos: ${JSON.stringify(ocultarSecretos(call?.arguments ?? {}))}`
      } catch {
        return ''
      }
    }
    try {
      const r = await original(call, ctx)
      if (!r.ok) {
        const ms = Date.now() - inicio
        if (esRechazoDelUsuario(r)) registro.info('herramientas', `«${nombre}»: el usuario no autorizó la acción`)
        else registro.aviso('herramientas', `«${nombre}» falló: ${r.content.slice(0, 300)}`, `${argumentos()}\nDuración: ${ms} ms\nRespuesta: ${r.content.slice(0, 4000)}`)
      } else registro.debug('herramientas', `«${nombre}» correcta (${Date.now() - inicio} ms)`)
      return r
    } catch (e) {
      registro.error('herramientas', `«${nombre}» lanzó una excepción: ${mensajeDeError(e)}`, `${argumentos()}\n${errorADetalle(e)}`)
      throw e
    }
  }
  return tools
}

/**
 * Convierte un mensaje de la consola de una ventana (renderer) en entrada del Registro, o null si no
 * interesa. Errores y avisos siempre; «info» solo si es de Zenpas («[zenpas/voz] …»), para que el
 * Registro cuente qué pasa con la voz sin llenarse de ruido de librerías.
 */
export function entradaDeConsolaRenderer(
  level: string,
  message: string,
  sourceId?: string,
  line?: number
): { level: LogLevel; source: string; message: string; detail?: string } | null {
  const texto = String(message ?? '').trim()
  if (!texto) return null
  const propia = /^\[zenpas(?:\/([a-z]+))?\]\s*/i.exec(texto)
  const nivel: LogLevel | null = level === 'error' ? 'error' : level === 'warning' ? 'aviso' : level === 'info' || level === 'log' ? (propia ? 'info' : null) : null
  if (!nivel) return null
  // avisos internos de Electron/Chromium que no aportan nada al usuario
  if (/Electron Security Warning|DevTools|Download the React DevTools/i.test(texto)) return null
  let source = 'interfaz'
  let cuerpo = texto
  if (propia) {
    cuerpo = texto.slice(propia[0].length) || texto
    const m = (propia[1] ?? '').toLowerCase()
    if (m && MODULOS.has(m)) source = m
    else if (m === 'huella') source = 'voz'
  }
  const origen = sourceId ? `${sourceId.replace(/^.*\/(?=[^/]+$)/, '')}${line ? `:${line}` : ''}` : undefined
  return { level: nivel, source, message: cuerpo.slice(0, 500), ...(origen && nivel !== 'info' ? { detail: origen } : {}) }
}
