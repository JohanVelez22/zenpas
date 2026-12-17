import { describe, expect, it } from 'vitest'
import { encajeVision, MODELOS_VISION, recomendarVision } from '../../src/shared/modelosVision'

const m = (id: string) => MODELOS_VISION.find((x) => x.id === id)!

describe('modelos de visión según el equipo', () => {
  it('solo modelos todo en uno de Qwen 3.5', () => expect(MODELOS_VISION.every((x) => x.id.startsWith('qwen3.5:'))).toBe(true))
  it('PC de 32 GB con RTX 4050 de 6 GB: Qwen 3.5 4B (todo en uno) fluido y el 9B lento', () => {
    expect(recomendarVision(32, 6)).toBe('qwen3.5:4b')
    expect(encajeVision(m('qwen3.5:4b'), 32, 6)).toBe('fluido')
    expect(encajeVision(m('qwen3.5:9b'), 32, 6)).toBe('lento')
  })
  it('GPU de 8 GB o más: el 9B', () => expect(recomendarVision(16, 8)).toBe('qwen3.5:9b'))
  it('sin GPU y poca RAM: el 2B, y el 9B no cabe', () => {
    expect(recomendarVision(8)).toBe('qwen3.5:2b')
    expect(encajeVision(m('qwen3.5:9b'), 8)).toBe('no-cabe')
  })
})
