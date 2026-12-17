/**
 * Registro de eventos en la interfaz: utilidades de la vista «Registro» (filtros, formato) y captura de
 * los errores del propio renderer (window.onerror, promesas sin capturar y errores del cerebro), que se
 * envían al proceso principal con window.zenpas.logs.add.
 */
import type { LogEntry, LogFilter, LogLevel } from '@shared/types'

export const NIVELES: LogLevel[] = ['error', 'aviso', 'info', 'debug']

export const ETIQUETA_NIVEL: Record<LogLevel, string> = { error: 'Error', aviso: 'Aviso', info: 'Info', debug: 'Depuración' }

/** Nombre legible de los módulos conocidos; los demás se muestran tal cual. */
const NOMBRE_MODULO: Record<string, string> = {
  actualizaciones: 'Actualizaciones',
  ajustes: 'Ajustes',
  calendario: 'Calendario',
  camara: 'Cámara',
  cerebro: 'Cerebro',
  consola: 'Consola',
  contactos: 'Contactos',
  correo: 'Correo',
  herramientas: 'Herramientas',
  huella: 'Huella de voz',
  interfaz: 'Interfaz',
  mcp: 'MCP',
  memoria: 'Memoria',
  mensajeria: 'Mensajería',
  musica: 'Música',
  navegador: 'Navegador',
  ocr: 'OCR',
  plugins: 'Plugins',
  remoto: 'Control remoto',
  rutinas: 'Rutinas',
  sistema: 'Sistema',
  vision: 'Visión',
  voz: 'Voz',
  widget: 'Orbe flotante'
}
export const nombreModulo = (m: string): string => NOMBRE_MODULO[m] ?? m

export const normalizarTexto = (s: string): string =>
  s
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

/** Mismo criterio que el proceso principal: niveles, módulo exacto y todos los términos (sin tildes). */
export function filtrarEntradas(lista: LogEntry[], f: LogFilter): LogEntry[] {
  const niveles = f.levels?.length ? new Set(f.levels) : null
  const terminos = f.text ? normalizarTexto(f.text).split(/\s+/).filter(Boolean) : []
  const salida = lista.filter((e) => {
    if (niveles && !niveles.has(e.level)) return false
    if (f.source && e.source !== f.source) return false
    if (!terminos.length) return true
    const pajar = normalizarTexto(`${e.source} ${e.message} ${e.detail ?? ''}`)
    return terminos.every((t) => pajar.includes(t))
  })
  return f.limit ? salida.slice(0, f.limit) : salida
}

const dos = (n: number): string => String(n).padStart(2, '0')

/** «14:03:22.123»; si no es de hoy, «7 dic · 14:03:22.123» */
export function horaEntrada(ts: number, hoy = new Date()): string {
  const d = new Date(ts)
  const hora = `${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
  const mismoDia = d.getFullYear() === hoy.getFullYear() && d.getMonth() === hoy.getMonth() && d.getDate() === hoy.getDate()
  return mismoDia ? hora : `${d.toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '')} · ${hora}`
}

export function fechaCompleta(ts: number): string {
  return new Date(ts).toLocaleString('es', { dateStyle: 'full', timeStyle: 'medium' })
}

/** Texto de una entrada para copiarla sola. */
export function textoEntrada(e: LogEntry): string {
  const d = new Date(e.ts)
  const fecha = `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${horaEntrada(e.ts, d)}`
  return `${fecha}  ${e.level.toUpperCase()}  ${e.source}  ${e.message}${e.detail ? `\n${e.detail}` : ''}`
}

/** Copia texto al portapapeles (con alternativa para contextos sin permiso de Clipboard API). */
export async function copiarTexto(texto: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(texto)
    return
  } catch {
    /* alternativa clásica */
  }
  const area = document.createElement('textarea')
  area.value = texto
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('El portapapeles no está disponible.')
}

/* ───────────────────────── errores de la interfaz ───────────────────────── */

const vistos = new Map<string, number>()
let enviando = false

/**
 * Envía una entrada al registro del proceso principal sin lanzar nunca, sin recursión y sin inundar:
 * la misma entrada no se repite antes de 3 s.
 */
export function registrarEnInterfaz(level: LogLevel, source: string, message: string, detail?: string): void {
  if (enviando) return
  const ahora = Date.now()
  const clave = `${level}|${source}|${message}`
  const previo = vistos.get(clave)
  if (previo !== undefined && ahora - previo < 3000) return
  vistos.set(clave, ahora)
  if (vistos.size > 200) for (const [k, t] of vistos) if (ahora - t > 3000) vistos.delete(k)
  enviando = true
  try {
    window.zenpas?.logs?.add(level, source, message.slice(0, 2000), detail?.slice(0, 32_000))
  } catch {
    /* el puente IPC aún no existe o se está cerrando */
  } finally {
    enviando = false
  }
}

function detalleDe(e: unknown): { mensaje: string; detalle?: string } {
  if (e instanceof Error) {
    const causa = (e as Error & { cause?: unknown }).cause
    const pila = e.stack && e.stack.includes(e.message) ? e.stack : `${e.name}: ${e.message}\n${e.stack ?? ''}`
    return { mensaje: e.message || e.name, detalle: causa ? `${pila}\nCausa: ${causa instanceof Error ? (causa.stack ?? causa.message) : String(causa)}` : pila }
  }
  if (typeof e === 'string') return { mensaje: e }
  try {
    return { mensaje: String((e as { message?: unknown })?.message ?? 'Valor no Error'), detalle: JSON.stringify(e, null, 2) }
  } catch {
    return { mensaje: String(e) }
  }
}

let instalado = false

/** Captura los errores no controlados de la interfaz. Idempotente; devuelve la función para quitarla. */
export function instalarRegistroInterfaz(): () => void {
  if (instalado) return () => undefined
  instalado = true
  const alError = (ev: ErrorEvent): void => {
    // errores de carga de recursos (<img>, <script>) llegan sin message ni error
    if (!ev.error && !ev.message) return
    const { mensaje, detalle } = detalleDe(ev.error ?? ev.message)
    const donde = ev.filename ? `\nEn ${ev.filename.replace(/^.*\/assets\//, 'assets/')}:${ev.lineno}:${ev.colno}` : ''
    registrarEnInterfaz('error', 'interfaz', `Error en la interfaz: ${mensaje}`, `${detalle ?? ''}${donde}`.trim() || undefined)
  }
  const alRechazo = (ev: PromiseRejectionEvent): void => {
    const { mensaje, detalle } = detalleDe(ev.reason)
    registrarEnInterfaz('error', 'interfaz', `Promesa rechazada sin capturar: ${mensaje}`, detalle)
  }
  window.addEventListener('error', alError)
  window.addEventListener('unhandledrejection', alRechazo)
  return () => {
    window.removeEventListener('error', alError)
    window.removeEventListener('unhandledrejection', alRechazo)
    instalado = false
  }
}
