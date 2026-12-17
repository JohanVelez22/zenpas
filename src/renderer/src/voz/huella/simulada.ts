/**
 * Huella vocal simulada para el modo mock / capturas (sin micrófono ni modelo): una huella ya
 * registrada, grabaciones de 2,6 s y vectores falsos coherentes (misma «persona» + ruido).
 */
import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { coseno, mediaNormalizada } from './matematicas'
import { MODELO_HUELLA, type ApiHuella, type EstadoHuella } from './tipos'

const DIM = 512

function generador(semilla: number): () => number {
  let s = semilla >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff - 0.5
  }
}

/** vector de la «persona» simulada */
const BASE = (() => {
  const r = generador(2024)
  return Float32Array.from({ length: DIM }, () => r())
})()

const esperar = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((ok, mal) => {
    const t = setTimeout(ok, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      mal(new DOMException('Grabación cancelada.', 'AbortError'))
    })
  })

export function useHuellaSimulada(grabandoRef: MutableRefObject<boolean>): ApiHuella {
  const [estado, setEstado] = useState<EstadoHuella>(() => ({
    inicializada: true,
    registrada: true,
    creada: Date.now() - 3 * 86_400_000,
    muestras: 5,
    consistencia: 0.93,
    modelo: MODELO_HUELLA,
    cargaModelo: 1,
    modeloListo: true,
    noObedecerSiFalla: false
  }))
  const semilla = useRef(1)
  const media = useRef<Float32Array>(BASE)

  const grabarFrase = useCallback(async (o?: { signal?: AbortSignal }) => {
    grabandoRef.current = true
    try {
      await esperar(2600, o?.signal)
    } finally {
      grabandoRef.current = false
    }
    const r = generador(semilla.current++)
    // «voz» con suficiente energía para pasar el control de duración del registro
    return Float32Array.from({ length: 16000 * 2.4 }, (_, i) => 0.2 * Math.sin(i / 9) * (0.6 + r()))
  }, [grabandoRef])

  const extraer = useCallback(async () => {
    await esperar(250)
    const r = generador(semilla.current++ * 7919)
    return Float32Array.from(BASE, (v) => v + r() * 0.12)
  }, [])

  return useMemo<ApiHuella>(
    () => ({
      estado,
      grabarFrase,
      extraer,
      guardar: async (v) => {
        media.current = mediaNormalizada(v)
        setEstado((e) => ({ ...e, registrada: true, creada: Date.now(), muestras: v.length, consistencia: 0.94 }))
      },
      borrar: async () => setEstado((e) => ({ ...e, registrada: false, creada: undefined, muestras: undefined, consistencia: undefined })),
      comparar: async () => {
        const r = generador(semilla.current++ * 31)
        return coseno(Float32Array.from(BASE, (v) => v + r() * 0.2), media.current)
      },
      setNoObedecerSiFalla: (x) => setEstado((e) => ({ ...e, noObedecerSiFalla: x })),
      prepararModelo: () => undefined
    }),
    [estado, grabarFrase, extraer]
  )
}
