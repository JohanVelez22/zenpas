/**
 * Filtro previo a Whisper en reposo: ¿merece la pena transcribir este trozo de audio?
 *
 * Whisper procesa siempre 30 s de audio (rellena con silencio), así que cada frase ambiente cuesta
 * lo mismo que una orden larga: con un micrófono de portátil ruidoso el proceso de la interfaz se
 * quedaba en un núcleo al 100 % transcribiendo ruido («y», «¿Qué?», «¡Vamos!»). Aquí se descartan,
 * sin tocar Whisper, los trozos que casi seguro no contienen «Zenpas»:
 *  - poca voz sonora: «Zenpas» tiene dos vocales, que son tramas periódicas (la autocorrelación
 *    tiene un pico en el periodo de la voz, 2,5–20 ms) y con energía clara sobre el piso de ruido.
 *    Golpes, roces, teclas, ventiladores y soplidos no son periódicos;
 *  - demasiado corto: menos de ~0,25 s con energía sobre el piso.
 * Los umbrales son conservadores: una palabra dicha con normalidad los supera con holgura (ver
 * tests/renderer/voz/filtroRuido.test.ts); lo que no hace falta es transcribir cada roce.
 *
 * Lógica pura y barata (~1 ms por segundo de audio).
 */
import { aDecibelios, rmsDe } from './vad'

export interface AnalisisSegmento {
  /** ms con energía clara sobre el piso de ruido */
  vozMs: number
  /** ms de tramas sonoras (periódicas y con energía) */
  sonoraMs: number
  /** dB de la trama más fuerte sobre el piso */
  picoSobrePisoDb: number
}

export interface OpcionesFiltro {
  frecuencia: number
  /** piso de ruido actual del VAD (dB) */
  pisoDb: number
}

const TRAMA_MS = 20
/** ventana de análisis de la periodicidad (cubre dos periodos de una voz grave) */
const VENTANA_PERIODO_MS = 40
/** dB sobre el piso para que una trama cuente como «con energía» */
const SOBRE_PISO_DB = 6
/** autocorrelación normalizada mínima en el periodo de la voz */
const CORRELACION_SONORA = 0.5
/** periodos admitidos de la voz: 50–400 Hz */
const PERIODO_MIN_MS = 2.5
const PERIODO_MAX_MS = 20

/** mínimos para transcribir (con margen: «Zenpas» dicho deprisa da ~200 ms sonoros) */
export const MIN_SONORA_MS = 100
export const MIN_VOZ_MS = 240

/**
 * Autocorrelación normalizada máxima de `x[desde..desde+n)` contra sí misma desplazada entre
 * `lagMin` y `lagMax`, buscando solo tras el primer cruce por debajo de 0,2 (así el ruido grave,
 * muy correlado a desplazamientos cortos, no pasa por voz).
 */
function periodicidad(x: Float32Array, desde: number, n: number, lagMin: number, lagMax: number): number {
  if (desde + n + lagMax > x.length) n = x.length - desde - lagMax
  if (n < lagMax) return 0
  let media = 0
  for (let i = desde; i < desde + n + lagMax; i++) media += x[i]!
  media /= n + lagMax
  let e0 = 0
  for (let i = desde; i < desde + n; i++) e0 += (x[i]! - media) ** 2
  if (e0 <= 1e-12) return 0
  let eL = 0
  for (let i = desde + 1; i < desde + n + 1; i++) eL += (x[i]! - media) ** 2
  let bajo = false
  let mejor = 0
  for (let lag = 1; lag <= lagMax; lag++) {
    let c = 0
    for (let i = desde; i < desde + n; i++) c += (x[i]! - media) * (x[i + lag]! - media)
    const r = c / Math.sqrt(e0 * eL + 1e-20)
    if (!bajo) {
      if (r < 0.2) bajo = true
    } else if (lag >= lagMin && r > mejor) mejor = r
    if (lag === lagMax) break
    // energía de la ventana desplazada para el siguiente lag
    const sale = x[desde + lag]! - media
    const entra = x[desde + n + lag]! - media
    eL += entra * entra - sale * sale
    if (eL < 0) eL = 0
  }
  return mejor
}

/** Reduce a la mitad la frecuencia (media de pares): la voz que interesa está por debajo de 4 kHz. */
function diezmar(x: Float32Array, desde: number, hasta: number): Float32Array {
  const n = Math.floor((hasta - desde) / 2)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) y[i] = (x[desde + 2 * i]! + x[desde + 2 * i + 1]!) / 2
  return y
}

/** Mide voz, voz sonora y pico de `audio[desde..hasta)`. */
export function analizarSegmento(audio: Float32Array, op: OpcionesFiltro, desde = 0, hasta = audio.length): AnalisisSegmento {
  const tam = Math.round((TRAMA_MS * op.frecuencia) / 1000)
  const fs2 = op.frecuencia / 2
  const x = diezmar(audio, desde, hasta)
  const tam2 = tam / 2
  const ventana = Math.round((VENTANA_PERIODO_MS * fs2) / 1000)
  const lagMin = Math.max(2, Math.round((PERIODO_MIN_MS * fs2) / 1000))
  const lagMax = Math.round((PERIODO_MAX_MS * fs2) / 1000)
  let voz = 0
  let sonora = 0
  let pico = -Infinity
  for (let i = desde; i + tam <= hasta; i += tam) {
    const db = aDecibelios(rmsDe(audio, i, i + tam))
    pico = Math.max(pico, db - op.pisoDb)
    if (db < op.pisoDb + SOBRE_PISO_DB) continue
    voz++
    const k = Math.round((i - desde) / 2)
    // centrar la ventana de periodicidad en la trama
    const inicio = Math.max(0, Math.min(x.length - ventana - lagMax, k - Math.round((ventana - tam2) / 2)))
    if (inicio >= 0 && periodicidad(x, inicio, ventana, lagMin, lagMax) >= CORRELACION_SONORA) sonora++
  }
  return { vozMs: voz * TRAMA_MS, sonoraMs: sonora * TRAMA_MS, picoSobrePisoDb: Number.isFinite(pico) ? pico : 0 }
}

/** true si el trozo puede contener una palabra hablada y merece pasar por Whisper. */
export function mereceTranscribir(a: AnalisisSegmento): boolean {
  return a.vozMs >= MIN_VOZ_MS && a.sonoraMs >= MIN_SONORA_MS
}
