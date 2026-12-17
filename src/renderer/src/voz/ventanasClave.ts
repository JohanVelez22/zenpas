/**
 * Dónde buscar la palabra de activación dentro de un segmento largo.
 *
 * Con ruido de fondo el VAD puede entregar segmentos de varios segundos en los que «Zenpas»
 * no está al principio. Transcribir el segmento entero en cada frase ambiente es caro, así que
 * se transcriben ventanas cortas que empiezan donde la energía sube con claridad (un ataque
 * sobre el nivel típico del segmento), además del comienzo.
 */
import { aDecibelios, rmsDe } from './vad'

export interface OpcionesVentanas {
  frecuencia: number
  /** duración de cada ventana (ms) */
  ventanaMs: number
  /** número máximo de ventanas */
  max?: number
  /** separación mínima entre comienzos (ms) */
  separacionMs?: number
  /** audio que se toma antes de cada ataque (ms) */
  margenPrevioMs?: number
}

const TRAMA_MS = 20
/** dB sobre la mediana del segmento para considerar que «empieza algo» */
const SOBRE_MEDIANA_DB = 4
/** tramas por debajo antes de un ataque para que cuente como nuevo */
const TRAMAS_BAJAS_PREVIAS = 10

/** Comienzos (en muestras) de las ventanas a transcribir, en orden. Siempre incluye 0. */
export function comienzosVentanas(audio: Float32Array, op: OpcionesVentanas): number[] {
  const { frecuencia, ventanaMs } = op
  const max = op.max ?? 4
  const largoVentana = Math.round((ventanaMs * frecuencia) / 1000)
  if (audio.length <= largoVentana || max <= 1) return [0]

  const tam = Math.round((TRAMA_MS * frecuencia) / 1000)
  const db: number[] = []
  for (let i = 0; i + tam <= audio.length; i += tam) db.push(aDecibelios(rmsDe(audio, i, i + tam)))
  // suavizado de 100 ms para no reaccionar a cada sílaba
  const suave = db.map((_, k) => {
    const desde = Math.max(0, k - 2)
    const hasta = Math.min(db.length, k + 3)
    let s = 0
    for (let j = desde; j < hasta; j++) s += db[j]!
    return s / (hasta - desde)
  })
  const ordenado = [...suave].sort((a, b) => a - b)
  const umbral = (ordenado[Math.floor(ordenado.length / 2)] ?? -100) + SOBRE_MEDIANA_DB

  const separacion = Math.round(((op.separacionMs ?? 1500) * frecuencia) / 1000)
  const margen = Math.round(((op.margenPrevioMs ?? 200) * frecuencia) / 1000)
  const ultimoComienzo = audio.length - Math.round(largoVentana / 3)
  const comienzos = [0]
  let bajas = 0
  for (let k = 0; k < suave.length && comienzos.length < max; k++) {
    if (suave[k]! <= umbral) {
      bajas++
      continue
    }
    if (bajas >= TRAMAS_BAJAS_PREVIAS) {
      const inicio = Math.max(0, k * tam - margen)
      if (inicio - comienzos[comienzos.length - 1]! >= separacion && inicio < ultimoComienzo) comienzos.push(inicio)
    }
    bajas = 0
  }
  return comienzos
}
