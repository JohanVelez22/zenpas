/** Mensajes entre la interfaz y el Web Worker de Whisper. */

export type PeticionWhisper =
  | { tipo: 'cargar'; modelo: string }
  | { tipo: 'transcribir'; id: number; audio: Float32Array; idioma: string; maxTokens?: number }

export type RespuestaWhisper =
  | { tipo: 'progreso'; progreso: number }
  | { tipo: 'listo'; modelo: string; dispositivo: 'webgpu' | 'wasm'; hilos?: number }
  | { tipo: 'errorCarga'; modelo: string; mensaje: string }
  | { tipo: 'resultado'; id: number; texto: string; ms: number }
  | { tipo: 'errorTranscripcion'; id: number; mensaje: string }

/** "es-MX" → "es"; "auto"/"" → null (detección automática) */
export function idiomaWhisper(idioma: string): string | null {
  const base = (idioma || '').trim().toLowerCase().split(/[-_]/)[0] ?? ''
  if (!base || base === 'auto') return null
  return base
}

/** Combina el progreso por archivo en uno global 0..1. */
export class AcumuladorProgreso {
  private archivos = new Map<string, { cargado: number; total: number }>()

  actualizar(archivo: string, cargado: number, total: number): number {
    if (total > 0) this.archivos.set(archivo, { cargado: Math.min(cargado, total), total })
    return this.valor()
  }

  terminar(archivo: string): number {
    const a = this.archivos.get(archivo)
    if (a) a.cargado = a.total
    return this.valor()
  }

  valor(): number {
    let c = 0
    let t = 0
    for (const a of this.archivos.values()) {
      c += a.cargado
      t += a.total
    }
    return t > 0 ? c / t : 0
  }
}
