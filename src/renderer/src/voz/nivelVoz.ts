/**
 * Nivelado de la voz antes de transcribirla y calibración del micrófono.
 *
 * Cuando se habla lejos del micrófono (o con el micrófono interno del portátil) la voz llega muy
 * baja y Whisper la confunde o la ignora. El control automático de ganancia del navegador ayuda
 * poco con micrófonos de matriz como Intel Smart Sound. Aquí se mide el nivel de la VOZ (las
 * tramas más fuertes, no el promedio con silencios) y se sube hasta un nivel objetivo, con un
 * límite para no amplificar solo ruido y un limitador suave que evita saturar los picos.
 */
import { aDecibelios, rmsDe } from './vad'

/** nivel al que se lleva la voz (dBFS, RMS de las tramas de voz) */
export const OBJETIVO_DB = -20
/** ganancia máxima: +20 dB (×10) */
export const GANANCIA_MAX_DB = 20
/** trama de análisis: 20 ms a 16 kHz */
const TRAMA = 320

export interface NivelVoz {
  /** nivel de la voz en dBFS (media de energía del 30 % de tramas más fuertes) */
  vozDb: number
  /** nivel del fondo dentro del segmento (percentil 20 de las tramas) */
  fondoDb: number
}

/** Mide el nivel de la voz y del fondo de un segmento. */
export function medirNivel(audio: Float32Array): NivelVoz {
  const dbs: number[] = []
  for (let i = 0; i + TRAMA <= audio.length; i += TRAMA) dbs.push(aDecibelios(rmsDe(audio, i, i + TRAMA)))
  if (!dbs.length) return { vozDb: aDecibelios(rmsDe(audio)), fondoDb: aDecibelios(rmsDe(audio)) }
  const orden = [...dbs].sort((a, b) => a - b)
  const fuertes = orden.slice(Math.floor(orden.length * 0.7))
  // media en energía (no en dB) para que una sílaba fuerte pese lo que debe
  const energia = fuertes.reduce((s, db) => s + 10 ** (db / 10), 0) / fuertes.length
  return { vozDb: 10 * Math.log10(energia), fondoDb: orden[Math.floor(orden.length * 0.2)]! }
}

/** Ganancia (dB) que se aplicaría a un segmento con este nivel. */
export function gananciaPara(n: NivelVoz): number {
  if (!Number.isFinite(n.vozDb) || n.vozDb <= -90) return 0
  let g = OBJETIVO_DB - n.vozDb
  // si la voz apenas destaca del fondo, subirla mucho solo sube ruido: se limita
  const destaca = n.vozDb - n.fondoDb
  if (destaca < 8) g = Math.min(g, 6)
  return Math.max(0, Math.min(GANANCIA_MAX_DB, g))
}

/**
 * Devuelve una copia nivelada del audio (o el mismo si no hace falta). El limitador suave (tanh
 * por encima de 0,7) evita recortes duros que Whisper oye como distorsión.
 */
export function nivelarVoz(audio: Float32Array): { audio: Float32Array; gananciaDb: number; nivel: NivelVoz } {
  const nivel = medirNivel(audio)
  const gananciaDb = gananciaPara(nivel)
  if (gananciaDb < 1) return { audio, gananciaDb: 0, nivel }
  const k = 10 ** (gananciaDb / 20)
  const salida = new Float32Array(audio.length)
  const umbral = 0.7
  for (let i = 0; i < audio.length; i++) {
    const v = audio[i]! * k
    const a = Math.abs(v)
    salida[i] = a <= umbral ? v : Math.sign(v) * (umbral + (1 - umbral) * Math.tanh((a - umbral) / (1 - umbral)))
  }
  return { audio: salida, gananciaDb, nivel }
}

/**
 * Sensibilidad del detector de voz (0..1) para que una voz como la medida (dicha desde donde la
 * persona suele hablar) empiece a contar con holgura: el umbral de inicio queda ~10 dB por debajo
 * de esa voz, pero nunca a menos de 7 dB del ruido de fondo. Inversa de DetectorVoz.umbralInicioDb.
 */
export function sensibilidadPara(vozDb: number, pisoDb: number): number {
  const objetivo = Math.max(vozDb - 10, pisoDb + 7)
  // margen sobre el piso: 18 - 11·s
  const porMargen = (18 - (objetivo - pisoDb)) / 11
  // mínimo absoluto: -42 - 16·s ≤ objetivo
  const porMinimo = (-42 - objetivo) / 16
  const s = Math.max(porMargen, porMinimo)
  return Math.round(Math.min(1, Math.max(0.15, s)) * 100) / 100
}
