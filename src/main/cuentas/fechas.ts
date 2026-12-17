/** Fechas en la hora local del sistema (p. ej. America/Bogota) para correo y calendario. */

export function zonaHorariaLocal(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const dd = (n: number): string => String(n).padStart(2, '0')

/** «2026-12-07T15:00:00» en hora local, sin zona. */
export function fechaLocalISO(d: Date): string {
  return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}T${dd(d.getHours())}:${dd(d.getMinutes())}:${dd(d.getSeconds())}`
}

export function inicioDelDia(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function sumarDias(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
}

/**
 * Interpreta una fecha ISO 8601 que da el modelo:
 *  - «2026-12-07» → medianoche local (soloFecha)
 *  - «2026-12-07T15:00» o «2026-12-07 15:00» → hora local
 *  - con «Z» o desplazamiento → instante exacto
 * Devuelve null si no es ISO (texto relativo como «mañana»: el modelo debe convertirlo).
 */
export function parsearFecha(texto: unknown): { fecha: Date; soloFecha: boolean } | null {
  if (typeof texto !== 'string') return null
  const t = texto.trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  if (m) {
    const f = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    return f.getMonth() === Number(m[2]) - 1 ? { fecha: f, soloFecha: true } : null
  }
  m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(t)
  if (!m) return null
  const [, a, mes, d, h, mi, s, zona] = m
  if (Number(h) > 23 || Number(mi) > 59) return null
  if (zona) {
    const z = zona.toUpperCase() === 'Z' ? 'Z' : zona.length === 5 ? `${zona.slice(0, 3)}:${zona.slice(3)}` : zona
    const f = new Date(`${a}-${mes}-${d}T${h}:${mi}:${s ?? '00'}${z}`)
    return Number.isNaN(f.getTime()) ? null : { fecha: f, soloFecha: false }
  }
  const f = new Date(Number(a), Number(mes) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0))
  return Number.isNaN(f.getTime()) || f.getMonth() !== Number(mes) - 1 ? null : { fecha: f, soloFecha: false }
}

// nombres propios en lugar de Intl: la salida no depende de los datos ICU de la plataforma
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']

const fmtDia = (d: Date): string => `${DIAS_CORTOS[d.getDay()]} ${d.getDate()} ${MESES_CORTOS[d.getMonth()]}`
const fmtHora = (d: Date): string => `${dd(d.getHours())}:${dd(d.getMinutes())}`
/** «15:00» */
export const formatearHora = fmtHora

/** «lun 7 dic, 15:00» */
export function formatearFechaHora(ms: number): string {
  if (!ms) return 'fecha desconocida'
  const d = new Date(ms)
  return `${fmtDia(d)}, ${fmtHora(d)}`
}

/** «lun 7 dic, 15:00–16:00», «lun 7 dic (todo el día)» o con días distintos. */
export function formatearRango(inicio: number, fin: number, todoElDia: boolean): string {
  const a = new Date(inicio)
  const b = new Date(fin)
  if (todoElDia) {
    // el fin de un evento de todo el día es exclusivo (medianoche del día siguiente)
    const ultimo = new Date(fin - 1)
    const mismo = !fin || fin - inicio <= 86_400_000 + 3_600_000 || inicioDelDia(ultimo).getTime() === inicioDelDia(a).getTime()
    return mismo ? `${fmtDia(a)} (todo el día)` : `${fmtDia(a)} – ${fmtDia(ultimo)} (todo el día)`
  }
  if (!fin || fin <= inicio) return formatearFechaHora(inicio)
  if (inicioDelDia(a).getTime() === inicioDelDia(b).getTime()) return `${formatearFechaHora(inicio)}–${fmtHora(b)}`
  return `${formatearFechaHora(inicio)} – ${formatearFechaHora(fin)}`
}

/** «lunes, 7 de diciembre de 2026» */
export function formatearDiaLargo(d: Date): string {
  return `${DIAS[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`
}

/** Desplazamiento (ms) de una zona IANA en un instante dado. */
function desplazamientoZona(instante: number, zona: string): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
  const p: Record<string, number> = {}
  for (const x of f.formatToParts(new Date(instante))) if (x.type !== 'literal') p[x.type] = Number(x.value)
  const comoUtc = Date.UTC(p['year'], p['month'] - 1, p['day'], p['hour'] % 24, p['minute'], p['second'])
  return comoUtc - Math.floor(instante / 1000) * 1000
}

/**
 * Instante UTC de una hora «de pared» en una zona IANA. Si la zona no se reconoce
 * (p. ej. nombres de Windows en iCalendar) se usa la hora local del sistema.
 */
export function instanteEnZona(a: number, mes: number, d: number, h: number, mi: number, s: number, zona?: string): number {
  if (zona) {
    try {
      const ingenuo = Date.UTC(a, mes - 1, d, h, mi, s)
      let t = ingenuo - desplazamientoZona(ingenuo, zona)
      t = ingenuo - desplazamientoZona(t, zona)
      return t
    } catch {
      /* zona desconocida */
    }
  }
  return new Date(a, mes - 1, d, h, mi, s).getTime()
}
