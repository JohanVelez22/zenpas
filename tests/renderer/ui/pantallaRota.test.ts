import { describe, expect, it } from 'vitest'
import { crearFragmentos, proyectar, triangular } from '../../../src/renderer/src/componentes/pantallaRota'

describe('pantalla rota en fragmentos 3D', () => {
  it('los triángulos cubren toda la pantalla', () => {
    const area = triangular(1280, 800, 3).reduce((a, [p, q, r]) => a + Math.abs((q![0] - p![0]) * (r![1] - p![1]) - (r![0] - p![0]) * (q![1] - p![1])) / 2, 0)
    expect(area).toBeCloseTo(1280 * 800, -2)
  })
  it('en t=0 cada fragmento está en su sitio y luego se aleja hacia la cámara', () => {
    const frags = crearFragmentos(1280, 800, 5)
    for (const f of frags.slice(0, 10)) {
      const p0 = proyectar(f, 0, 1280, 800)
      p0.puntos.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(f.cx + f.v[i]![0], 3)
        expect(y).toBeCloseTo(f.cy + f.v[i]![1], 3)
      })
      expect(proyectar(f, 1, 1280, 800).z).toBeGreaterThan(0)
    }
  })
})
