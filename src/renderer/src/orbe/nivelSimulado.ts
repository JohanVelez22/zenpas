/**
 * Nivel de audio sintético para orbes que no tienen micrófono propio (vista previa de Apariencia,
 * orbe flotante sin señal de nivel). Imita la envolvente de una voz al hablar y un murmullo al escuchar.
 */
import { useEffect, useRef, type MutableRefObject } from 'react'
import type { OrbState } from '@shared/types'

/** Nivel 0..1 para el instante t (segundos). Función pura para poder probarla. */
export function nivelSintetico(estado: OrbState, t: number): number {
  if (estado === 'hablando') {
    // sílabas (~6 Hz) moduladas por frases (~0.5 Hz) con pausas breves
    const silabas = Math.abs(Math.sin(t * 6.3)) * 0.7 + Math.abs(Math.sin(t * 9.7 + 1.3)) * 0.3
    const frase = 0.55 + 0.45 * Math.sin(t * 1.1)
    const pausa = Math.sin(t * 0.47) > 0.86 ? 0.15 : 1
    return Math.max(0, Math.min(1, 0.12 + 0.62 * silabas * frase * pausa))
  }
  if (estado === 'escuchando') return Math.max(0, Math.min(1, 0.14 + 0.1 * Math.sin(t * 2.3) + 0.06 * Math.sin(t * 7.1)))
  return 0
}

/**
 * Ref con un nivel sintético que se actualiza en cada fotograma.
 * Si `externo` recibe valores recientes (< 400 ms), se usan esos en lugar del sintético.
 */
export function useNivelSimulado(estado: OrbState, externo?: MutableRefObject<{ nivel: number; en: number }>): MutableRefObject<number> {
  const ref = useRef(0)
  const estadoRef = useRef(estado)
  estadoRef.current = estado
  useEffect(() => {
    let raf = 0
    const paso = (ahora: number): void => {
      const ext = externo?.current
      ref.current = ext && ahora - ext.en < 400 ? ext.nivel : nivelSintetico(estadoRef.current, ahora / 1000)
      raf = requestAnimationFrame(paso)
    }
    raf = requestAnimationFrame(paso)
    return () => cancelAnimationFrame(raf)
  }, [externo])
  return ref
}
