/**
 * Geometría del orbe flotante. Funciones puras (sin Electron) para poder probarlas y reutilizarlas.
 */
import type { Settings } from '@shared/types'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type AjustesWidget = Settings['widget']
export type EsquinaWidget = AjustesWidget['corner']

export const TAM_MIN_WIDGET = 96
export const TAM_MAX_WIDGET = 240
/** separación respecto al borde del área de trabajo */
export const MARGEN_WIDGET = 24

/** Tamaño válido (entero, entre 96 y 240). */
export function tamanoWidget(size: number | undefined): number {
  const n = Number.isFinite(size) ? Math.round(size as number) : 140
  return Math.max(TAM_MIN_WIDGET, Math.min(TAM_MAX_WIDGET, n))
}

/** Posición en una esquina del área de trabajo (sin barra de tareas). */
export function posicionEnEsquina(corner: EsquinaWidget, area: Rect, size: number, margen = MARGEN_WIDGET): Rect {
  const lado = tamanoWidget(size)
  const m = Math.max(0, Math.min(margen, Math.floor((Math.min(area.width, area.height) - lado) / 2)))
  const derecha = corner === 'abajo-derecha' || corner === 'arriba-derecha'
  const abajo = corner === 'abajo-derecha' || corner === 'abajo-izquierda'
  return {
    x: Math.round(derecha ? area.x + area.width - lado - m : area.x + m),
    y: Math.round(abajo ? area.y + area.height - lado - m : area.y + m),
    width: lado,
    height: lado
  }
}

/** Mete un rectángulo dentro de un área (si cabe). */
export function encajar(r: Rect, area: Rect): Rect {
  const x = Math.min(Math.max(r.x, area.x), area.x + Math.max(0, area.width - r.width))
  const y = Math.min(Math.max(r.y, area.y), area.y + Math.max(0, area.height - r.height))
  return { ...r, x: Math.round(x), y: Math.round(y) }
}

/** superficie común de dos rectángulos */
const solape = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

/**
 * Rectángulo del widget.
 *  - Si el usuario lo arrastró (x/y guardados) y sigue viéndose en alguna pantalla, se respeta
 *    esa posición, ajustada para que no se salga del área de trabajo donde más se ve.
 *  - Si no (nunca se movió, o la pantalla ya no existe), va a la esquina elegida de la pantalla principal.
 * @param areas áreas de trabajo de las pantallas; la primera es la principal.
 */
export function calcularPosicionWidget(w: Pick<AjustesWidget, 'size' | 'corner' | 'x' | 'y'>, areas: Rect[], margen = MARGEN_WIDGET): Rect {
  const lado = tamanoWidget(w.size)
  const principal = areas[0] ?? { x: 0, y: 0, width: 1280, height: 720 }
  if (Number.isFinite(w.x) && Number.isFinite(w.y)) {
    const r = { x: Math.round(w.x as number), y: Math.round(w.y as number), width: lado, height: lado }
    let mejor: Rect | null = null
    let max = 0
    for (const a of areas) {
      const s = solape(r, a)
      if (s > max) {
        max = s
        mejor = a
      }
    }
    if (mejor) return encajar(r, mejor)
  }
  return posicionEnEsquina(w.corner, principal, lado, margen)
}
