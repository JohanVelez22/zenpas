import { describe, expect, it } from 'vitest'
import {
  analizarConsistencia,
  aMono,
  audioParaVerificar,
  coseno,
  decidir,
  limitarUmbral,
  mediaNormalizada,
  norma,
  normalizarL2,
  normalizarNivel,
  porcentaje,
  prepararAudio,
  recortarSilencios,
  remuestrear,
  unirAudios
} from '@renderer/voz/huella/matematicas'
import { rmsDe } from '@renderer/voz/vad'
import { FS, silencio, tono, unir, vozSimulada } from '../senales'
import { variante, vectorAleatorio } from './falsos'

describe('vectores', () => {
  it('coseno: idénticos 1, opuestos -1, ortogonales 0, casos degenerados 0', () => {
    expect(coseno([1, 2, 3], [2, 4, 6])).toBeCloseTo(1)
    expect(coseno([1, 0], [-3, 0])).toBeCloseTo(-1)
    expect(coseno([1, 0], [0, 5])).toBeCloseTo(0)
    expect(coseno([], [])).toBe(0)
    expect(coseno([1, 2], [1, 2, 3])).toBe(0)
    expect(coseno([0, 0], [1, 1])).toBe(0)
  })

  it('normalizarL2 deja norma 1 sin tocar el original', () => {
    const v = Float32Array.from([3, 4])
    const u = normalizarL2(v)
    expect(norma(u)).toBeCloseTo(1)
    expect(Array.from(u)).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)])
    expect(v[0]).toBe(3)
    expect(Array.from(normalizarL2([0, 0]))).toEqual([0, 0])
  })

  it('mediaNormalizada pesa igual cada vector aunque tengan distinta escala', () => {
    const m = mediaNormalizada([
      [1, 0],
      [0, 100]
    ])
    expect(norma(m)).toBeCloseTo(1)
    expect(m[0]).toBeCloseTo(m[1]!)
    expect(() => mediaNormalizada([])).toThrow()
    expect(() => mediaNormalizada([[1, 2], [1]])).toThrow()
  })
})

describe('consistencia del registro', () => {
  const base = vectorAleatorio(1)

  it('cinco frases de la misma persona son consistentes y sin atípicos', () => {
    const vs = [1, 2, 3, 4, 5].map((s) => variante(base, s * 10))
    const a = analizarConsistencia(vs)
    expect(a.atipicos).toEqual([])
    expect(a.consistencia).toBeGreaterThan(0.9)
    expect(a.similitudes).toHaveLength(5)
  })

  it('detecta la frase dicha por otra persona', () => {
    const vs = [1, 2, 3, 4, 5].map((s) => variante(base, s * 10))
    vs[2] = vectorAleatorio(999)
    const a = analizarConsistencia(vs)
    expect(a.atipicos).toEqual([2])
    expect(a.similitudes[2]).toBeLessThan(0.5)
  })

  it('detecta una frase claramente peor que el resto aunque supere el mínimo', () => {
    const vs = [1, 2, 3, 4].map((s) => variante(base, s * 10, 0.05))
    vs.push(variante(base, 77, 0.9)) // muy ruidosa
    const a = analizarConsistencia(vs, { minimo: 0.3, margen: 0.1 })
    expect(a.atipicos).toEqual([4])
  })

  it('si todas son incoherentes señala solo la peor', () => {
    const vs = [1, 2, 3].map((s) => vectorAleatorio(s * 1000))
    const a = analizarConsistencia(vs)
    expect(a.atipicos).toHaveLength(1)
    expect(a.consistencia).toBeLessThan(0.5)
  })

  it('con menos de dos frases no hay nada que comparar', () => {
    expect(analizarConsistencia([base]).atipicos).toEqual([])
    expect(analizarConsistencia([]).consistencia).toBe(0)
  })
})

describe('decisión con umbral e histéresis', () => {
  it('acepta en el umbral y rechaza por debajo', () => {
    expect(decidir(0.75, 0.75).aceptada).toBe(true)
    expect(decidir(0.7499, 0.75).aceptada).toBe(false)
    expect(decidir(Number.NaN, 0.5).aceptada).toBe(false)
  })

  it('limita el umbral a 0,5–0,9', () => {
    expect(limitarUmbral(0.2)).toBe(0.5)
    expect(limitarUmbral(0.99)).toBe(0.9)
    expect(limitarUmbral(Number.NaN)).toBe(0.7)
    expect(decidir(0.55, 0.1).umbralEfectivo).toBe(0.5)
  })

  it('tras una aceptación reciente exige un poco menos; tras un rechazo, el umbral completo', () => {
    const ahora = 1_000_000
    const tras = decidir(0.73, 0.75, { aceptada: true, ts: ahora - 10_000 }, ahora)
    expect(tras.aceptada).toBe(true)
    expect(tras.umbralEfectivo).toBeCloseTo(0.71)
    expect(decidir(0.73, 0.75, { aceptada: false, ts: ahora - 10_000 }, ahora).aceptada).toBe(false)
    // la ventana caduca
    expect(decidir(0.73, 0.75, { aceptada: true, ts: ahora - 200_000 }, ahora).aceptada).toBe(false)
    // una marca de tiempo del futuro no cuenta
    expect(decidir(0.73, 0.75, { aceptada: true, ts: ahora + 5 }, ahora).aceptada).toBe(false)
  })

  it('porcentaje acota y redondea', () => {
    expect(porcentaje(0.856)).toBe(86)
    expect(porcentaje(-0.2)).toBe(0)
    expect(porcentaje(1.4)).toBe(100)
  })
})

describe('audio', () => {
  it('aMono promedia canales', () => {
    const m = aMono([Float32Array.from([1, 1, 1]), Float32Array.from([0, 1, -1])])
    expect(Array.from(m)).toEqual([0.5, 1, 0])
    const solo = Float32Array.from([1])
    expect(aMono([solo])).toBe(solo)
  })

  it('remuestrear 48 kHz → 16 kHz conserva duración y frecuencia', () => {
    const x48 = tono(500, 440, 0.3, 48000)
    const x16 = remuestrear(x48, 48000)
    expect(x16.length).toBe(8000)
    const ref = tono(500, 440, 0.3, 16000)
    let err = 0
    for (let i = 0; i < ref.length; i++) err = Math.max(err, Math.abs(ref[i]! - x16[i]!))
    expect(err).toBeLessThan(0.01)
    expect(remuestrear(ref, 16000)).toBe(ref)
  })

  it('recortarSilencios quita silencios extremos y acorta pausas largas', () => {
    const x = unir(silencio(1000), vozSimulada(800, 3), silencio(1500), vozSimulada(700, 4), silencio(900))
    const { audio, vozMs } = recortarSilencios(x)
    const durMs = (audio.length / FS) * 1000
    expect(vozMs).toBeGreaterThan(1300)
    expect(vozMs).toBeLessThan(1700)
    // 1,5 s de voz + pausa interna recortada a 300 ms + 2 × 100 ms de colchón
    expect(durMs).toBeGreaterThan(1600)
    expect(durMs).toBeLessThan(2200)
  })

  it('recortarSilencios con solo silencio digital devuelve vacío', () => {
    const r = recortarSilencios(new Float32Array(16000))
    expect(r.vozMs).toBe(0)
    expect(r.audio.length).toBe(0)
    expect(recortarSilencios(new Float32Array(10)).vozMs).toBe(0)
  })

  it('normalizarNivel sube la voz baja sin saturar', () => {
    const bajo = vozSimulada(500, 5, 0.01)
    const n = normalizarNivel(bajo)
    expect(rmsDe(n)).toBeGreaterThan(rmsDe(bajo) * 3)
    expect(Math.max(...Array.from(n).map(Math.abs))).toBeLessThanOrEqual(0.99 + 1e-6)
    expect(normalizarNivel(new Float32Array(4))).toEqual(new Float32Array(4))
  })

  it('prepararAudio: estéreo 48 kHz → mono 16 kHz sin silencios', () => {
    const voz = unir(silencio(500), vozSimulada(1000, 6), silencio(500))
    const v48 = remuestrear(voz, 16000, 48000)
    const { audio, vozMs } = prepararAudio([v48, v48], 48000)
    expect(vozMs).toBeGreaterThan(800)
    expect(audio.length / FS).toBeLessThan(1.4)
  })

  it('audioParaVerificar une la activación solo si el comando dura menos de 1 s', () => {
    const corto = vozSimulada(600, 1)
    const largo = vozSimulada(1500, 2)
    const act = vozSimulada(500, 3)
    expect(audioParaVerificar(largo, act).unido).toBe(false)
    expect(audioParaVerificar(corto, null).unido).toBe(false)
    const r = audioParaVerificar(corto, act)
    expect(r.unido).toBe(true)
    expect(r.audio.length).toBe(act.length + corto.length + Math.round(0.12 * FS))
    expect(unirAudios(Float32Array.from([1]), Float32Array.from([2]), 0)).toEqual(Float32Array.from([1, 2]))
  })
})
