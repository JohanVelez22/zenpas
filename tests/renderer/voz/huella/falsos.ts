/** Extractor de vectores falso y utilidades para los tests de la huella vocal. */
import type { ExtractorHuella } from '@renderer/voz/huella/tipos'
import { aleatorio } from '../senales'

export const DIM = 64

/** vector aleatorio determinista */
export function vectorAleatorio(semilla: number, dim = DIM): Float32Array {
  const r = aleatorio(semilla)
  return Float32Array.from({ length: dim }, () => r() * 2 - 1)
}

/** «otra frase de la misma persona»: base + ruido de amplitud `ruido` */
export function variante(base: Float32Array, semilla: number, ruido = 0.15): Float32Array {
  const r = aleatorio(semilla)
  return Float32Array.from(base, (v) => v + (r() * 2 - 1) * ruido)
}

/** Extractor falso: devuelve los vectores de una cola (o un fijo) y cuenta llamadas. */
export class ExtractorFalso implements ExtractorHuella {
  listo = true
  errorCarga: string | null = null
  llamadas = 0
  cola: Float32Array[] = []
  fijo: Float32Array | null = null
  fallo: Error | null = null
  /** no resuelve nunca (simula un modelo que no termina de cargar) */
  colgado = false

  async cargar(): Promise<void> {
    if (this.fallo) throw this.fallo
  }

  extraer(_audio?: Float32Array): Promise<Float32Array> {
    this.llamadas++
    if (this.colgado) return new Promise(() => undefined)
    if (this.fallo) return Promise.reject(this.fallo)
    const v = this.cola.shift() ?? this.fijo
    if (!v) return Promise.reject(new Error('sin vectores en la cola'))
    return Promise.resolve(v)
  }

  destruir(): void {
    this.listo = false
  }
}
