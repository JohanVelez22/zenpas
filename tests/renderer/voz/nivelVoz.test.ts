import { describe, expect, it } from 'vitest'
import { GANANCIA_MAX_DB, OBJETIVO_DB, gananciaPara, medirNivel, nivelarVoz, sensibilidadPara } from '../../../src/renderer/src/voz/nivelVoz'
import { DetectorVoz } from '../../../src/renderer/src/voz/vad'

const F = 16000
/** 0,5 s de silencio con ruido + 1 s de «voz» (tono modulado) + 0,5 s de ruido */
function frase(amplitudVoz: number, ruido = 0.001): Float32Array {
  const a = new Float32Array(F * 2)
  let semilla = 7
  const azar = (): number => ((semilla = (semilla * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < a.length; i++) {
    const t = i / F
    const voz = t >= 0.5 && t < 1.5 ? amplitudVoz * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0
    a[i] = voz + ruido * azar()
  }
  return a
}
const db = (x: number): number => 20 * Math.log10(x)

describe('nivelado de la voz lejana', () => {
  it('mide la voz por sus tramas fuertes, no por el promedio con silencios', () => {
    const n = medirNivel(frase(0.02))
    expect(n.vozDb).toBeGreaterThan(-40)
    expect(n.vozDb).toBeLessThan(-34)
    expect(n.fondoDb).toBeLessThan(-55)
  })

  it('sube una voz lejana hasta cerca del objetivo sin saturar', () => {
    const r = nivelarVoz(frase(0.02))
    expect(r.gananciaDb).toBeGreaterThan(14)
    const despues = medirNivel(r.audio).vozDb
    expect(Math.abs(despues - OBJETIVO_DB)).toBeLessThan(2.5)
    expect(Math.max(...r.audio.map(Math.abs))).toBeLessThan(1)
  })

  it('no toca una voz cercana', () => {
    const audio = frase(0.3)
    const r = nivelarVoz(audio)
    expect(r.gananciaDb).toBe(0)
    expect(r.audio).toBe(audio)
  })

  it('no amplifica más de lo permitido ni sube a lo loco el ruido', () => {
    expect(gananciaPara({ vozDb: -80, fondoDb: -85 })).toBeLessThanOrEqual(6)
    expect(gananciaPara({ vozDb: -60, fondoDb: -90 })).toBe(GANANCIA_MAX_DB)
    expect(gananciaPara({ vozDb: -100, fondoDb: -100 })).toBe(0)
  })

  it('la sensibilidad calibrada deja el umbral de inicio por debajo de la voz medida', () => {
    for (const [voz, piso] of [
      [-30, -60],
      [-38, -50],
      [-45, -62],
      [-25, -35]
    ] as const) {
      const s = sensibilidadPara(voz, piso)
      expect(s).toBeGreaterThanOrEqual(0.15)
      expect(s).toBeLessThanOrEqual(1)
      const vad = new DetectorVoz({ sensibilidad: s })
      ;(vad as unknown as { pisoRapido: number }).pisoRapido = piso
      expect(vad.umbralInicioDb(), `voz ${voz} piso ${piso}`).toBeLessThanOrEqual(voz - 3)
    }
    expect(db(1)).toBe(0)
  })
})
