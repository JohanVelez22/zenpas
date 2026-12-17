import type { OrbState } from '@shared/types'

/** Tiempo que el orbe (y la barra de título) muestran «Error» antes de volver al reposo. */
export const DURACION_ERROR_MS = 4000

/**
 * Difunde el estado del orbe. «error» es pasajero: si nada lo cambia en `duracionError` ms vuelve
 * a «reposo». Antes se quedaba en «Error» (barra de título y orbe flotante) hasta el siguiente mensaje.
 */
export function crearEstadoOrbe(enviar: (s: OrbState) => void, duracionError = DURACION_ERROR_MS): (s: OrbState) => void {
  let actual: OrbState = 'reposo'
  let temporizador: ReturnType<typeof setTimeout> | null = null
  return (s) => {
    actual = s
    if (temporizador) clearTimeout(temporizador)
    temporizador = null
    enviar(s)
    if (s === 'error') {
      temporizador = setTimeout(() => {
        temporizador = null
        if (actual === 'error') {
          actual = 'reposo'
          enviar('reposo')
        }
      }, duracionError)
    }
  }
}
