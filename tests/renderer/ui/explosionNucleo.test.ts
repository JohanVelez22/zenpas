/**
 * Autodestrucción: el núcleo se calienta de forma coherente (cian sano → ámbar → naranja → rojo)
 * y la temperatura en pantalla solo sube.
 */
import { describe, expect, it } from 'vitest'
import { colorCalor, gradosNucleo } from '../../../src/renderer/src/componentes/explosionNucleo'

describe('calor del núcleo', () => {
  it('empieza en el cian de Zenpas y acaba en rojo', () => {
    const [r0, g0, b0] = colorCalor(0)
    expect(b0).toBeGreaterThan(200)
    expect(r0).toBeLessThan(50)
    const [r1, g1, b1] = colorCalor(1)
    expect(r1).toBeGreaterThan(200)
    expect(g1).toBeLessThan(60)
    expect(b1).toBeLessThan(60)
    expect(g0).toBeGreaterThan(g1)
  })

  it('pasa por ámbar y naranja: el azul baja y el verde cae de forma monótona después del ámbar', () => {
    let azul = Infinity
    let verde = Infinity
    for (let c = 0.22; c <= 1; c += 0.02) {
      const [, g, b] = colorCalor(c)
      expect(b).toBeLessThanOrEqual(azul)
      azul = b
      if (c >= 0.45) {
        expect(g).toBeLessThanOrEqual(verde)
        verde = g
      }
    }
    const [r, g, b] = colorCalor(0.7)
    expect(r).toBe(255)
    expect(g).toBeGreaterThan(80)
    expect(b).toBeLessThan(60)
  })

  it('la temperatura solo sube y se limita a [0, 1]', () => {
    let previa = -1
    for (let c = 0; c <= 1.0001; c += 0.05) {
      const g = gradosNucleo(c)
      expect(g).toBeGreaterThanOrEqual(previa)
      previa = g
    }
    expect(gradosNucleo(-1)).toBe(gradosNucleo(0))
    expect(gradosNucleo(5)).toBe(gradosNucleo(1))
    expect(gradosNucleo(1)).toBeGreaterThan(9000)
  })
})
