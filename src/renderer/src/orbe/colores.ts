/**
 * Colores del orbe por estado. Módulo puro (sin DOM) para poder probarlo y usarlo tanto en el
 * motor como en la interfaz de Apariencia.
 *
 * Reglas de resolución para cada estado:
 *  1. Si el tema es monocromo, todos los estados usan el acento (la diferencia queda en el movimiento).
 *  2. Si el usuario eligió un color para ese estado (theme.stateColors[estado]), se usa ese.
 *  3. Si no, se usa la paleta por defecto (DEFAULT_STATE_COLORS); `null` significa «el acento».
 */
import type { OrbState, Settings } from '@shared/types'

export type RGB = [number, number, number]
export type TemaColores = Pick<Settings['theme'], 'accent'> & Partial<Pick<Settings['theme'], 'stateColors' | 'monochrome'>>

export const ESTADOS_ORBE: OrbState[] = ['reposo', 'escuchando', 'pensando', 'hablando', 'ejecutando', 'error']

/** Paleta por defecto. `null` = usa el color de acento. */
export const DEFAULT_STATE_COLORS: Readonly<Record<OrbState, string | null>> = Object.freeze({
  reposo: null,
  escuchando: null,
  pensando: '#9a7bff',
  hablando: '#ffbf5e',
  ejecutando: '#3dffa8',
  error: '#ff4d5e'
})

/** Segundo color (filamentos, anillo interior) de la paleta por defecto. */
const SECUNDARIOS_POR_DEFECTO: Readonly<Partial<Record<OrbState, string>>> = {
  pensando: '#3d6bff',
  hablando: '#ff7a3d',
  ejecutando: '#1fc4ff',
  error: '#ff2d78'
}

const AZUL: RGB = [0.25, 0.42, 1]
const BLANCO: RGB = [1, 1, 1]
const RESERVA: RGB = [0.22, 0.88, 1]

/* ───────────────────────── Conversión ───────────────────────── */

/** Normaliza «#ABC», «abc», «#AABBCC» → «#aabbcc». Devuelve null si no es un color válido. */
export function normalizarHex(hex: string | null | undefined): string | null {
  if (typeof hex !== 'string') return null
  let h = hex.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(h)) h = h.split('').map((c) => c + c).join('')
  return /^[0-9a-f]{6}$/.test(h) ? '#' + h : null
}

/** «#rrggbb» → [r, g, b] en 0..1. Un color inválido devuelve el cian de Zenpas. */
export function hexARgb(hex: string): RGB {
  const h = normalizarHex(hex)
  if (!h) return [...RESERVA]
  const n = parseInt(h.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** [r, g, b] en 0..1 → «#rrggbb». */
export function rgbAHex(c: RGB): string {
  return '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')
}

export const mezclar = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** RGB 0..1 → [tono 0..360, saturación 0..1, luminosidad 0..1] */
export function rgbAHsl([r, g, b]: RGB): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s, l]
}

export function hslARgb(h: number, s: number, l: number): RGB {
  const hh = (((h % 360) + 360) % 360) / 360
  if (s === 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const canal = (t: number): number => {
    let x = t
    if (x < 0) x += 1
    if (x > 1) x -= 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return [canal(hh + 1 / 3), canal(hh), canal(hh - 1 / 3)]
}

/** Segundo color armónico para un color elegido: tono desplazado y algo más profundo. */
export function derivarSecundario(c: RGB): RGB {
  const [h, s, l] = rgbAHsl(c)
  if (s < 0.08) return mezclar(c, AZUL, 0.45) // grises/blancos: un toque frío
  return hslARgb(h - 26, Math.min(1, s * 1.05), Math.max(0.18, l * 0.86))
}

/* ───────────────────────── Resolución ───────────────────────── */

/** Color personalizado válido del estado, o null. */
function personalizado(estado: OrbState, tema: TemaColores): string | null {
  return normalizarHex(tema.stateColors?.[estado])
}

/** Color principal (hex) con el que se ve el estado, tal como lo muestra la interfaz. */
export function resolverColorEstado(estado: OrbState, tema: TemaColores): string {
  const acento = normalizarHex(tema.accent) ?? rgbAHex(RESERVA)
  if (tema.monochrome) return acento
  return personalizado(estado, tema) ?? DEFAULT_STATE_COLORS[estado] ?? acento
}

/** Los seis estados resueltos. */
export function resolverColoresEstado(tema: TemaColores): Record<OrbState, string> {
  return Object.fromEntries(ESTADOS_ORBE.map((e) => [e, resolverColorEstado(e, tema)])) as Record<OrbState, string>
}

/** true si el estado tiene un color propio distinto del de la paleta por defecto. */
export function esPersonalizado(estado: OrbState, tema: TemaColores): boolean {
  const p = personalizado(estado, tema)
  return !!p && p !== DEFAULT_STATE_COLORS[estado]
}

/**
 * Pareja de colores [principal, secundario] que usa el motor para un estado.
 * Con la paleta por defecto reproduce exactamente el aspecto original del orbe.
 */
export function coloresOrbe(estado: OrbState, tema: TemaColores): { c1: RGB; c2: RGB } {
  const acento = hexARgb(tema.accent)
  const propio = tema.monochrome ? null : personalizado(estado, tema)
  const porDefecto = tema.monochrome ? null : DEFAULT_STATE_COLORS[estado]

  // propio distinto del de serie → color elegido + secundario armónico
  if (propio && propio !== porDefecto) {
    const c = hexARgb(propio)
    return { c1: estado === 'escuchando' ? mezclar(c, BLANCO, 0.1) : c, c2: derivarSecundario(c) }
  }
  // color de serie del estado
  if (porDefecto) {
    const sec = SECUNDARIOS_POR_DEFECTO[estado]
    const c = hexARgb(porDefecto)
    return { c1: c, c2: sec ? hexARgb(sec) : derivarSecundario(c) }
  }
  // acento (reposo, escuchando o monocromo)
  if (estado === 'escuchando') return { c1: mezclar(acento, BLANCO, 0.12), c2: mezclar(acento, AZUL, 0.5) }
  return { c1: acento, c2: mezclar(acento, AZUL, 0.55) }
}

/** Limpia un mapa de colores: quita entradas inválidas y normaliza el formato. */
export function limpiarColores(m: Partial<Record<OrbState, string>> | undefined): Partial<Record<OrbState, string>> {
  const r: Partial<Record<OrbState, string>> = {}
  for (const e of ESTADOS_ORBE) {
    const c = normalizarHex(m?.[e])
    if (c) r[e] = c
  }
  return r
}

/* ───────────────────────── Temas predefinidos ───────────────────────── */

export interface TemaPredefinido {
  id: string
  nombre: string
  descripcion: string
  accent: string
  stateColors: Record<OrbState, string>
}

export const TEMAS_ORBE: readonly TemaPredefinido[] = [
  {
    id: 'jarvis',
    nombre: 'JARVIS',
    descripcion: 'Cian de reactor y ámbar al hablar.',
    accent: '#38e1ff',
    stateColors: { reposo: '#38e1ff', escuchando: '#6ff3ff', pensando: '#3d9bff', hablando: '#ffb547', ejecutando: '#ffd36b', error: '#ff4d5e' }
  },
  {
    id: 'ultron',
    nombre: 'Ultrón',
    descripcion: 'Rojo incandescente, sin concesiones.',
    accent: '#ff3b3b',
    stateColors: { reposo: '#ff3b3b', escuchando: '#ff5c5c', pensando: '#d11a3c', hablando: '#ff4a2e', ejecutando: '#ff7a29', error: '#ff1f8f' }
  },
  {
    id: 'viernes',
    nombre: 'Viernes',
    descripcion: 'Violeta sereno con destellos rosa.',
    accent: '#b07bff',
    stateColors: { reposo: '#b07bff', escuchando: '#d39bff', pensando: '#7b6bff', hablando: '#ff7ad9', ejecutando: '#ff9ec7', error: '#ff4d6d' }
  },
  {
    id: 'matrix',
    nombre: 'Matrix',
    descripcion: 'Fósforo verde sobre negro.',
    accent: '#3dff7a',
    stateColors: { reposo: '#3dff7a', escuchando: '#8dffb0', pensando: '#1fd18a', hablando: '#c6ff4d', ejecutando: '#4dffd2', error: '#ff4d4d' }
  },
  {
    id: 'ironman',
    nombre: 'Iron Man',
    descripcion: 'Rojo de armadura con oro al hablar.',
    accent: '#e8333a',
    stateColors: { reposo: '#e8333a', escuchando: '#ff5a4f', pensando: '#b8202f', hablando: '#ffc542', ejecutando: '#ffd978', error: '#ff1f6b' }
  },
  {
    id: 'artico',
    nombre: 'Ártico',
    descripcion: 'Blanco hielo y azul glaciar.',
    accent: '#bfeaff',
    stateColors: { reposo: '#bfeaff', escuchando: '#e6f7ff', pensando: '#7cc4ff', hablando: '#9ff0ff', ejecutando: '#d0fff4', error: '#ff5c7a' }
  },
  {
    id: 'solar',
    nombre: 'Solar',
    descripcion: 'Oro cálido de atardecer.',
    accent: '#ffb02e',
    stateColors: { reposo: '#ffb02e', escuchando: '#ffcf5c', pensando: '#ff8a1f', hablando: '#ffe07a', ejecutando: '#fff0a8', error: '#ff3d3d' }
  },
  {
    id: 'oceano',
    nombre: 'Océano',
    descripcion: 'Turquesa profundo y azul marino.',
    accent: '#14d6c4',
    stateColors: { reposo: '#14d6c4', escuchando: '#5cf2e0', pensando: '#1a8cff', hablando: '#7af7c8', ejecutando: '#a6fff0', error: '#ff5a5a' }
  }
]

/** Tema predefinido que coincide exactamente con el tema actual, si lo hay. */
export function temaActivo(tema: TemaColores): TemaPredefinido | null {
  if (tema.monochrome) return null
  const acento = normalizarHex(tema.accent)
  return (
    TEMAS_ORBE.find((t) => t.accent === acento && ESTADOS_ORBE.every((e) => normalizarHex(tema.stateColors?.[e]) === t.stateColors[e])) ?? null
  )
}
