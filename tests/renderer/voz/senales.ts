/** Generadores de señales sintéticas para los tests de audio (16 kHz). */
export const FS = 16000

/** generador pseudoaleatorio determinista */
export function aleatorio(semilla = 42): () => number {
  let s = semilla >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

export function silencio(ms: number, ruido = 0.0015, semilla = 1): Float32Array {
  const r = aleatorio(semilla)
  const n = Math.round((ms * FS) / 1000)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = (r() * 2 - 1) * ruido
  return x
}

export function tono(ms: number, frecuencia = 440, amplitud = 0.3, fs = FS): Float32Array {
  const n = Math.round((ms * fs) / 1000)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = amplitud * Math.sin((2 * Math.PI * frecuencia * i) / fs)
  return x
}

/** "voz" simulada: armónicos de una fundamental con modulación silábica (~4 Hz) y algo de ruido */
export function vozSimulada(ms: number, semilla = 7, amplitud = 0.25): Float32Array {
  const r = aleatorio(semilla)
  const n = Math.round((ms * FS) / 1000)
  const x = new Float32Array(n)
  const f0 = 120 + r() * 60
  for (let i = 0; i < n; i++) {
    const t = i / FS
    const silabas = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)
    let v = 0
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h
    x[i] = amplitud * silabas * (v * 0.5 + (r() * 2 - 1) * 0.1)
  }
  return x
}

export function unir(...partes: Float32Array[]): Float32Array {
  const total = partes.reduce((s, p) => s + p.length, 0)
  const x = new Float32Array(total)
  let o = 0
  for (const p of partes) {
    x.set(p, o)
    o += p.length
  }
  return x
}

/** suma ruido de fondo a una señal */
export function conRuido(x: Float32Array, ruido = 0.0015, semilla = 3): Float32Array {
  const r = aleatorio(semilla)
  return x.map((v) => v + (r() * 2 - 1) * ruido)
}
