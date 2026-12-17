import { describe, expect, it } from 'vitest'
import { actualizarHabitual, analizarSusurro } from '../../../src/renderer/src/voz/susurro'

const F = 16000
/** voz «normal»: tono de 140 Hz con armónicos, fuerte */
function vozNormal(seg = 1.5, amp = 0.3): Float32Array {
  const a = new Float32Array(F * seg)
  for (let i = 0; i < a.length; i++) {
    const t = i / F
    a[i] = amp * (Math.sin(2 * Math.PI * 140 * t) + 0.4 * Math.sin(2 * Math.PI * 280 * t) + 0.2 * Math.sin(2 * Math.PI * 420 * t)) / 1.6
  }
  return a
}
/** susurro: ruido sin tono y bajito */
function susurro(seg = 1.5, amp = 0.03): Float32Array {
  let x = 12345
  const a = new Float32Array(F * seg)
  for (let i = 0; i < a.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    a[i] = amp * ((x / 0x7fffffff) * 2 - 1)
  }
  return a
}

describe('detección de susurro', () => {
  it('la voz normal no es susurro y fija el nivel habitual', () => {
    const r = analizarSusurro(vozNormal())
    expect(r.susurro).toBe(false)
    expect(r.zcr).toBeLessThan(0.05)
    expect(actualizarHabitual(undefined, r.nivelDb)).toBeCloseTo(r.nivelDb)
  })
  it('el susurro (sin tono y más bajo que lo habitual) se detecta', () => {
    const habitual = analizarSusurro(vozNormal()).nivelDb
    const r = analizarSusurro(susurro(), habitual)
    expect(r.zcr).toBeGreaterThan(0.3)
    expect(r.susurro).toBe(true)
  })
  it('hablar bajito pero con tono (lejos del micrófono) no es susurro', () => {
    const habitual = analizarSusurro(vozNormal()).nivelDb
    expect(analizarSusurro(vozNormal(1.5, 0.03), habitual).susurro).toBe(false)
  })
  it('ruido fuerte (no más bajo que la voz habitual) no es susurro', () => {
    const habitual = analizarSusurro(vozNormal(1.5, 0.05)).nivelDb
    expect(analizarSusurro(susurro(1.5, 0.4), habitual).susurro).toBe(false)
  })
  it('frases demasiado cortas no deciden nada', () => {
    expect(analizarSusurro(new Float32Array(1000)).susurro).toBe(false)
  })
})
