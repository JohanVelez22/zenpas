/**
 * Filtro previo a Whisper (QA 0.3.6): con el micrófono ruidoso del usuario (piso ≈ -28 dB, picos
 * -14 dB) el proceso de la interfaz pasaba el día transcribiendo ruido. Una palabra hablada debe
 * pasar siempre; golpes, roces, soplidos y ruido de fondo no.
 */
import { describe, expect, it } from 'vitest'
import { analizarSegmento, mereceTranscribir } from '@renderer/voz/filtroRuido'
import { FS, aleatorio, conRuido, silencio, unir, vozSimulada } from './senales'

/** vocal con formantes aproximados (≈700 y 1200 Hz) y fundamental f0 */
function vocal(ms: number, f0: number, amp: number, semilla = 1): Float32Array {
  const r = aleatorio(semilla)
  const n = Math.round((ms * FS) / 1000)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / FS
    let v = 0
    for (let h = 1; h * f0 < 4000; h++) {
      const f = h * f0
      const peso = Math.exp(-((f - 700) ** 2) / (2 * 200 ** 2)) + 0.6 * Math.exp(-((f - 1200) ** 2) / (2 * 250 ** 2)) + 0.3 / h
      v += peso * Math.sin(2 * Math.PI * f * t + h)
    }
    const envolvente = Math.min(1, i / (0.02 * FS), (n - i) / (0.02 * FS))
    x[i] = amp * envolvente * (v / 3 + (r() * 2 - 1) * 0.05)
  }
  return x
}
/** fricativa («s»): ruido blanco con preénfasis */
function fricativa(ms: number, amp: number, semilla = 2): Float32Array {
  const r = aleatorio(semilla)
  const x = new Float32Array(Math.round((ms * FS) / 1000))
  let previo = 0
  for (let i = 0; i < x.length; i++) {
    const w = r() * 2 - 1
    x[i] = amp * (w - previo)
    previo = w
  }
  return x
}
/** ruido grave (ventilador, golpe sordo, roce): muy correlado a desplazamientos cortos */
function ruidoGrave(ms: number, amp: number, semilla = 3): Float32Array {
  const r = aleatorio(semilla)
  const x = new Float32Array(Math.round((ms * FS) / 1000))
  let v = 0
  for (let i = 0; i < x.length; i++) x[i] = v = 0.98 * v + (r() * 2 - 1)
  const m = x.reduce((a, b) => Math.max(a, Math.abs(b)), 0)
  return x.map((y) => (y / m) * amp)
}
/** «Zen-pas»: s + vocal + pausa + vocal + s */
const zenpas = (f0: number, amp: number): Float32Array =>
  unir(fricativa(90, amp * 0.5), vocal(170, f0, amp), silencio(40, 0.001), vocal(160, f0 * 0.9, amp, 4), fricativa(110, amp * 0.5, 5))

const PISO = 0.04 // ruido uniforme de ±0,04 ≈ -33 dB RMS, como el del portátil del usuario
const pisoDb = 20 * Math.log10(PISO / Math.sqrt(3))
const analizar = (x: Float32Array) => analizarSegmento(x, { frecuencia: FS, pisoDb })

describe('filtro de ruido previo a Whisper', () => {
  it('«Zenpas» con voz grave, media o aguda y con ruido de fondo pasa', () => {
    for (const [f0, amp] of [
      [100, 0.25],
      [120, 0.12], // dicho flojo: ~12 dB sobre el piso
      [220, 0.25],
      [300, 0.2]
    ] as const) {
      const a = analizar(conRuido(zenpas(f0, amp), PISO))
      expect(mereceTranscribir(a), `f0=${f0} amp=${amp} ${JSON.stringify(a)}`).toBe(true)
      expect(a.sonoraMs).toBeGreaterThanOrEqual(200)
    }
    expect(mereceTranscribir(analizar(conRuido(vozSimulada(800, 3, 0.3), PISO)))).toBe(true)
  })

  it('ruido sin voz no pasa aunque sea fuerte: siseo, ruido grave, golpes, soplido', () => {
    const casos = {
      siseo: silencio(1500, 0.2, 9),
      grave: conRuido(ruidoGrave(1500, 0.3), PISO),
      golpes: conRuido(unir(...Array.from({ length: 10 }, (_, k) => unir(fricativa(15, 0.5, k + 10), silencio(85, 0.001, k)))), PISO),
      soplido: conRuido(fricativa(1200, 0.3), PISO)
    }
    for (const [nombre, x] of Object.entries(casos)) {
      const a = analizar(x)
      expect(a.sonoraMs, nombre).toBeLessThan(60)
      expect(mereceTranscribir(a), nombre).toBe(false)
    }
  })

  it('un sonido sonoro demasiado corto (< 0,24 s) no pasa', () => {
    expect(mereceTranscribir(analizar(conRuido(vocal(120, 150, 0.25), PISO)))).toBe(false)
  })

  it('solo mira el tramo pedido (ventanas de un segmento largo)', () => {
    const x = unir(conRuido(silencio(3000, 0.001), PISO), conRuido(zenpas(130, 0.25), PISO))
    expect(mereceTranscribir(analizarSegmento(x, { frecuencia: FS, pisoDb }, 0, 3 * FS))).toBe(false)
    expect(mereceTranscribir(analizarSegmento(x, { frecuencia: FS, pisoDb }, 3 * FS))).toBe(true)
  })

  it('es barato: 15 s de audio en menos de 150 ms', () => {
    const x = conRuido(unir(...Array.from({ length: 15 }, (_, k) => vozSimulada(1000, k + 1, 0.3))), PISO)
    analizar(x)
    const t = performance.now()
    analizar(x)
    expect(performance.now() - t).toBeLessThan(150)
  })
})
