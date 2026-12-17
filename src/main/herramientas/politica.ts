/** Política de confirmación según el nivel de riesgo. */
import type { RiskLevel } from '@shared/types'

const ORDEN: Record<RiskLevel, number> = { seguro: 0, moderado: 1, peligroso: 2 }

export function nivelRiesgo(r: unknown): RiskLevel {
  return r === 'seguro' || r === 'moderado' || r === 'peligroso' ? r : 'peligroso'
}

export function maxRiesgo(a: RiskLevel, b: RiskLevel): RiskLevel {
  return ORDEN[a] >= ORDEN[b] ? a : b
}

/**
 * true si hay que preguntar al usuario. Lo peligroso SIEMPRE se confirma, sea cual sea el ajuste.
 * Un nivel desconocido se trata como peligroso (fallo seguro).
 */
export function requiereConfirmacion(riesgo: RiskLevel, confirmarDesde: RiskLevel | undefined): boolean {
  const r = nivelRiesgo(riesgo)
  if (r === 'peligroso') return true
  const desde = confirmarDesde && confirmarDesde in ORDEN ? confirmarDesde : 'moderado'
  return ORDEN[r] >= ORDEN[desde]
}
