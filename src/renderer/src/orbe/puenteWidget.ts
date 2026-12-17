/**
 * Comunicación entre la ventana principal y el orbe flotante (widget).
 *
 * - Ventana principal → widget: BroadcastChannel «zenpas-orbe» (mismo origen, sin pasar por el
 *   proceso principal) con el estado del orbe, el nivel de audio, el tema y la última respuesta.
 *   Además, si el preload expone `widget.publicarEstado`, el estado se envía también por IPC
 *   (camino garantizado aunque BroadcastChannel no esté disponible, p. ej. con file://).
 * - Widget → proceso principal: contrato propuesto `window.zenpas.widget` (ver informe):
 *     widget.activar()          IPC 'widget:activar' → muestra la principal y empieza a escuchar
 *     widget.mostrarPrincipal() IPC 'widget:mostrar' → muestra la ventana principal
 *     widget.publicarEstado(s)  IPC 'widget:estado'  → el main lo reenvía al widget como IPC.orbState
 */
import type { OrbState, Settings } from '@shared/types'

export const CANAL_ORBE = 'zenpas-orbe'

export type MensajeOrbe =
  | { tipo: 'estado'; estado: OrbState }
  | { tipo: 'nivel'; nivel: number }
  | { tipo: 'tema'; tema: Settings['theme'] }
  | { tipo: 'respuesta'; texto: string }
  /** el widget pide a la principal que repita su estado (al arrancar) */
  | { tipo: 'hola' }

/** API opcional del preload (aún no forma parte de ZenpasApi). */
interface ApiWidget {
  activar?: () => void
  mostrarPrincipal?: () => void
  publicarEstado?: (s: OrbState) => void
  arrastre?: (fase: 'inicio' | 'mover' | 'fin') => void
}

/** Arrastre del orbe flotante (el main mueve la ventana). */
export function arrastrarWidget(fase: 'inicio' | 'mover' | 'fin'): void {
  apiWidget()?.arrastre?.(fase)
}

function apiWidget(): ApiWidget | undefined {
  if (typeof window === 'undefined') return undefined
  return (window.zenpas as unknown as { widget?: ApiWidget } | undefined)?.widget
}

/** Abre el canal compartido; null si el entorno no tiene BroadcastChannel. */
export function abrirCanalOrbe(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CANAL_ORBE)
  } catch {
    return null
  }
}

/** Clic en el orbe flotante: la voz vive en la ventana principal, así que se lo pedimos al main. */
export function activarDesdeWidget(): boolean {
  const w = apiWidget()
  if (w?.activar) {
    w.activar()
    return true
  }
  console.warn('[widget] window.zenpas.widget.activar() no está disponible todavía')
  return false
}

/** Doble clic en el orbe flotante: traer la ventana principal. */
export function mostrarPrincipalDesdeWidget(): boolean {
  const w = apiWidget()
  if (w?.mostrarPrincipal) {
    w.mostrarPrincipal()
    return true
  }
  console.warn('[widget] window.zenpas.widget.mostrarPrincipal() no está disponible todavía')
  return false
}

/** Ventana principal: estado del orbe por IPC hacia el widget (si el preload lo expone). */
export function publicarEstadoPorIpc(s: OrbState): void {
  apiWidget()?.publicarEstado?.(s)
}
