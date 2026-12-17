/** iCalendar (RFC 5545) básico: lectura de VEVENT y escritura de un evento nuevo. */
import { instanteEnZona } from './fechas'
import type { EventoNuevo } from './tipos'

export interface EventoICal {
  uid: string
  titulo: string
  inicio: number
  fin: number
  todoElDia: boolean
  lugar?: string
  descripcion?: string
  estado?: string
  recurrente: boolean
}

interface Propiedad {
  nombre: string
  params: Record<string, string>
  valor: string
}

export function desescaparTexto(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

export function escaparTexto(v: string): string {
  return String(v ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

function parsearLinea(linea: string): Propiedad | null {
  // separa nombre;parámetros:valor respetando comillas en los parámetros
  let i = 0
  let comillas = false
  for (; i < linea.length; i++) {
    const c = linea[i]
    if (c === '"') comillas = !comillas
    else if (c === ':' && !comillas) break
  }
  if (i >= linea.length) return null
  const cabeza = linea.slice(0, i)
  const valor = linea.slice(i + 1)
  const partes = cabeza.match(/(?:[^;"]+|"[^"]*")+/g) ?? []
  const nombre = (partes.shift() ?? '').toUpperCase()
  const params: Record<string, string> = {}
  for (const p of partes) {
    const j = p.indexOf('=')
    if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, '')
  }
  return { nombre, params, valor }
}

/** DTSTART/DTEND: fecha (todo el día), UTC («Z»), con TZID o flotante (hora local). */
export function parsearFechaICal(p: Propiedad): { ms: number; soloFecha: boolean } | null {
  const v = p.valor.trim()
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (m) return { ms: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(), soloFecha: true }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(v)
  if (!m) return null
  const [a, mes, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number)
  if (m[7]) return { ms: Date.UTC(a, mes - 1, d, h, mi, s), soloFecha: false }
  return { ms: instanteEnZona(a, mes, d, h, mi, s, p.params['TZID']), soloFecha: false }
}

/** Duración ISO 8601 de iCalendar (P1D, PT1H30M, P2W…) en milisegundos. */
export function parsearDuracion(v: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(v.trim())
  if (!m) return 0
  const [, signo, w, d, h, mi, s] = m
  const ms = (((Number(w ?? 0) * 7 + Number(d ?? 0)) * 24 + Number(h ?? 0)) * 60 + Number(mi ?? 0)) * 60_000 + Number(s ?? 0) * 1000
  return signo === '-' ? -ms : ms
}

export function desplegarLineas(ics: string): string[] {
  return ics.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')
}

export function parsearICal(ics: string): EventoICal[] {
  const eventos: EventoICal[] = []
  let actual: Propiedad[] | null = null
  let anidado = 0
  for (const linea of desplegarLineas(ics)) {
    if (!linea.trim()) continue
    const up = linea.toUpperCase()
    if (up === 'BEGIN:VEVENT') {
      actual = []
      anidado = 0
      continue
    }
    if (!actual) continue
    if (up.startsWith('BEGIN:')) {
      anidado++
      continue
    }
    if (up === 'END:VEVENT') {
      const e = construir(actual)
      if (e) eventos.push(e)
      actual = null
      continue
    }
    if (up.startsWith('END:')) {
      anidado = Math.max(0, anidado - 1)
      continue
    }
    if (anidado > 0) continue // VALARM y otros componentes internos
    const p = parsearLinea(linea)
    if (p) actual.push(p)
  }
  return eventos
}

function construir(props: Propiedad[]): EventoICal | null {
  const una = (n: string): Propiedad | undefined => props.find((p) => p.nombre === n)
  const dtstart = una('DTSTART')
  const ini = dtstart ? parsearFechaICal(dtstart) : null
  if (!ini) return null
  const dtend = una('DTEND')
  let fin = dtend ? parsearFechaICal(dtend)?.ms : undefined
  if (fin === undefined) {
    const dur = una('DURATION')
    if (dur) fin = ini.ms + parsearDuracion(dur.valor)
    else if (ini.soloFecha) fin = new Date(new Date(ini.ms).setDate(new Date(ini.ms).getDate() + 1)).getTime()
    else fin = ini.ms
  }
  const texto = (n: string): string | undefined => {
    const p = una(n)
    const v = p ? desescaparTexto(p.valor).trim() : ''
    return v || undefined
  }
  return {
    uid: texto('UID') ?? '',
    titulo: texto('SUMMARY') ?? '(sin título)',
    inicio: ini.ms,
    fin,
    todoElDia: ini.soloFecha,
    lugar: texto('LOCATION'),
    descripcion: texto('DESCRIPTION'),
    estado: texto('STATUS')?.toUpperCase(),
    recurrente: !!una('RRULE') || !!una('RECURRENCE-ID')
  }
}

/* ───────────────────────── Escritura ───────────────────────── */

const dd = (n: number): string => String(n).padStart(2, '0')

export function fechaICalUtc(d: Date): string {
  return `${d.getUTCFullYear()}${dd(d.getUTCMonth() + 1)}${dd(d.getUTCDate())}T${dd(d.getUTCHours())}${dd(d.getUTCMinutes())}${dd(d.getUTCSeconds())}Z`
}

export function fechaICalDia(d: Date): string {
  return `${d.getFullYear()}${dd(d.getMonth() + 1)}${dd(d.getDate())}`
}

/** Pliega una línea a 75 octetos sin partir caracteres UTF-8 (RFC 5545 §3.1). */
export function plegarLinea(linea: string): string {
  const trozos: string[] = []
  let actual = ''
  let bytes = 0
  for (const ch of linea) {
    const b = Buffer.byteLength(ch, 'utf8')
    const limite = trozos.length ? 74 : 75 // las continuaciones empiezan con un espacio
    if (bytes + b > limite) {
      trozos.push(actual)
      actual = ''
      bytes = 0
    }
    actual += ch
    bytes += b
  }
  trozos.push(actual)
  return trozos.join('\r\n ')
}

export function serializarEvento(e: EventoNuevo & { uid: string }, ahora = new Date()): string {
  const l: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zenpas//Asistente//ES', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${fechaICalUtc(ahora)}`]
  if (e.todoElDia) l.push(`DTSTART;VALUE=DATE:${fechaICalDia(e.inicio)}`, `DTEND;VALUE=DATE:${fechaICalDia(e.fin)}`)
  else l.push(`DTSTART:${fechaICalUtc(e.inicio)}`, `DTEND:${fechaICalUtc(e.fin)}`)
  l.push(`SUMMARY:${escaparTexto(e.titulo)}`)
  if (e.lugar) l.push(`LOCATION:${escaparTexto(e.lugar)}`)
  if (e.descripcion) l.push(`DESCRIPTION:${escaparTexto(e.descripcion)}`)
  l.push('END:VEVENT', 'END:VCALENDAR')
  return l.map(plegarLinea).join('\r\n') + '\r\n'
}
