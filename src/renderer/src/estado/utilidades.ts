import { naturalizarParaVoz } from '../voz/vozNatural'

/** Utilidades de formato y texto para la interfaz. */

/** Quita el markdown para que la voz no lea asteriscos ni bloques de código. */
export function textoParaVoz(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' (te dejo el código en pantalla) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'el enlace')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Lo que se dice en voz alta: sin Markdown y con horas, cifras y símbolos dichos con palabras. */
export function textoParaHablar(md: string): string {
  return naturalizarParaVoz(textoParaVoz(md))
}

export function formatoBytes(b: number): string {
  if (!b || b < 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1000)))
  const v = b / 1000 ** i
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}

export function fechaRelativa(ms: number): string {
  const d = Date.now() - ms
  const min = Math.round(d / 60000)
  if (min < 1) return 'ahora'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  const dias = Math.round(h / 24)
  if (dias === 1) return 'ayer'
  if (dias < 7) return `hace ${dias} días`
  return new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short' })
}

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)

/** Convierte un color #rrggbb en "r g b" para usar con rgb(var(--x) / a). */
export function rgbCss(hex: string): string {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = parseInt(h.slice(0, 6), 16)
  if (Number.isNaN(n)) return '56 225 255'
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`
}

/** Hora para mostrar según los ajustes: «5:56 p. m.» (12 h, por defecto) o «17:56» (24 h). */
export function formatoHora(fecha: Date | number, formato: '12h' | '24h' = '12h', segundos = false): string {
  const d = typeof fecha === 'number' ? new Date(fecha) : fecha
  return d.toLocaleTimeString('es', {
    hour: formato === '12h' ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...(segundos ? { second: '2-digit' } : {}),
    hour12: formato === '12h'
  })
}
