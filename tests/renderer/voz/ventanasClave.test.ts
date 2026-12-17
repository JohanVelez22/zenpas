import { describe, expect, it } from 'vitest'
import { comienzosVentanas } from '@renderer/voz/ventanasClave'
import { FS, silencio, unir, vozSimulada } from './senales'

const op = { frecuencia: FS, ventanaMs: 3000 }

describe('comienzosVentanas', () => {
  it('un segmento corto se transcribe desde el comienzo, una sola vez', () => {
    expect(comienzosVentanas(vozSimulada(2500), op)).toEqual([0])
  })

  it('encuentra una palabra dicha a mitad de un segmento largo con ruido', () => {
    // 6 s de ruido moderado, 1 s de voz fuerte, 3 s de ruido
    const ruido = (ms: number, s: number) => silencio(ms, 0.02, s)
    const x = unir(ruido(6000, 1), vozSimulada(1000, 5, 0.3), ruido(3000, 2))
    const c = comienzosVentanas(x, op)
    expect(c[0]).toBe(0)
    const enLaVoz = c.find((m) => m > FS * 5.5 && m <= FS * 6)
    expect(enLaVoz).toBeDefined()
  })

  it('respeta el máximo de ventanas y la separación mínima', () => {
    const partes: Float32Array[] = []
    for (let k = 0; k < 10; k++) partes.push(silencio(700, 0.002, k + 1), vozSimulada(500, k + 3, 0.3))
    const c = comienzosVentanas(unir(...partes), { ...op, max: 3 })
    expect(c.length).toBeLessThanOrEqual(3)
    for (let k = 1; k < c.length; k++) expect(c[k]! - c[k - 1]!).toBeGreaterThanOrEqual(FS * 1.5)
  })
})
