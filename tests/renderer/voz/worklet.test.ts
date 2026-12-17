import { describe, expect, it } from 'vitest'
import { CODIGO_WORKLET, NOMBRE_PROCESADOR } from '@renderer/voz/captura.worklet'
import { rmsDe, zcrDe } from '@renderer/voz/vad'
import { tono } from './senales'

interface Procesador {
  port: { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null }
  process(inputs: Float32Array[][]): boolean
}

/** Evalúa el código del worklet en un ámbito simulado y devuelve una instancia con su salida. */
function crear(sampleRate: number, tamBloque = 320): { proc: Procesador; salida: Float32Array[] } {
  const salida: Float32Array[] = []
  let Clase: (new (o: unknown) => Procesador) | null = null
  let nombre = ''
  class AudioWorkletProcessor {
    port = { postMessage: (m: unknown) => salida.push(m as Float32Array), onmessage: null }
  }
  const registerProcessor = (n: string, c: new (o: unknown) => Procesador) => {
    nombre = n
    Clase = c
  }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', CODIGO_WORKLET)(
    AudioWorkletProcessor,
    registerProcessor,
    sampleRate
  )
  expect(nombre).toBe(NOMBRE_PROCESADOR)
  const proc = new Clase!({ processorOptions: { frecuenciaDestino: 16000, tamBloque } })
  return { proc, salida }
}

function alimentar(proc: Procesador, x: Float32Array, canales = 1): void {
  for (let i = 0; i + 128 <= x.length; i += 128) {
    const bloque = x.subarray(i, i + 128)
    proc.process([Array.from({ length: canales }, () => bloque)])
  }
}

const unirSalida = (s: Float32Array[]) => {
  const total = new Float32Array(s.reduce((n, b) => n + b.length, 0))
  let o = 0
  for (const b of s) {
    total.set(b, o)
    o += b.length
  }
  return total
}

describe('worklet de captura', () => {
  it('remuestrea 48 kHz → 16 kHz conservando la frecuencia de un tono', () => {
    const { proc, salida } = crear(48000)
    alimentar(proc, tono(1000, 440, 0.5, 48000))
    const y = unirSalida(salida)
    expect(salida.every((b) => b.length === 320)).toBe(true)
    // 1 s a 48 kHz → ~16000 muestras (en bloques completos de 320)
    expect(y.length).toBeGreaterThanOrEqual(15680)
    expect(y.length).toBeLessThanOrEqual(16000)
    const estable = y.subarray(800)
    expect(zcrDe(estable)).toBeCloseTo((2 * 440) / 16000, 2)
    expect(rmsDe(estable)).toBeCloseTo(0.5 / Math.SQRT2, 1)
  })

  it('atenúa frecuencias por encima de Nyquist de destino (anti-aliasing)', () => {
    const { proc, salida } = crear(48000)
    alimentar(proc, tono(1000, 12000, 0.5, 48000))
    const y = unirSalida(salida).subarray(800)
    expect(rmsDe(y)).toBeLessThan(0.02)
  })

  it('mezcla estéreo a mono y funciona a 44,1 kHz', () => {
    const { proc, salida } = crear(44100)
    alimentar(proc, tono(500, 300, 0.4, 44100), 2)
    const y = unirSalida(salida)
    expect(Math.abs(y.length - 8000)).toBeLessThanOrEqual(320)
    expect(rmsDe(y.subarray(400))).toBeCloseTo(0.4 / Math.SQRT2, 1)
  })

  it('a 16 kHz pasa la señal sin cambios y se detiene con "detener"', () => {
    const { proc, salida } = crear(16000)
    const x = tono(100, 440, 0.5, 16000)
    alimentar(proc, x)
    const y = unirSalida(salida)
    // retraso de 1 muestra por la interpolación
    expect(y[100]).toBeCloseTo(x[99]!, 5)
    proc.port.onmessage?.({ data: 'detener' })
    expect(proc.process([[new Float32Array(128)]])).toBe(false)
  })
})
