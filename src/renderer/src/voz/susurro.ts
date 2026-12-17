/**
 * Detección de susurro: la voz susurrada no tiene tono (las cuerdas vocales no vibran), así que
 * cruza por cero muchas más veces que la voz normal, y además llega más baja que la voz habitual
 * del usuario. Con las dos pistas juntas se decide si la respuesta debe ir en voz baja.
 */

const TRAMA = 320 // 20 ms a 16 kHz

export interface AnalisisSusurro {
  /** nivel medio de las tramas con voz, en dBFS */
  nivelDb: number
  /** cruces por cero por muestra (mediana de las tramas con voz) */
  zcr: number
  susurro: boolean
}

const db = (rms: number): number => 20 * Math.log10(Math.max(rms, 1e-9))

/**
 * @param audio frase completa (mono, ±1)
 * @param habitualDb nivel habitual de la voz normal del usuario (si ya se conoce)
 */
export function analizarSusurro(audio: Float32Array, habitualDb?: number): AnalisisSusurro {
  const tramas: { e: number; zcr: number }[] = []
  for (let i = 0; i + TRAMA <= audio.length; i += TRAMA) {
    let suma = 0
    let cruces = 0
    for (let j = i; j < i + TRAMA; j++) {
      const x = audio[j]!
      suma += x * x
      if (j > i && (x >= 0) !== (audio[j - 1]! >= 0)) cruces++
    }
    tramas.push({ e: Math.sqrt(suma / TRAMA), zcr: cruces / TRAMA })
  }
  if (tramas.length < 10) return { nivelDb: -120, zcr: 0, susurro: false }
  // solo las tramas con voz: las que están a menos de 15 dB de la más fuerte
  const pico = Math.max(...tramas.map((t) => t.e))
  const voz = tramas.filter((t) => db(t.e) > db(pico) - 15)
  const nivelDb = db(Math.sqrt(voz.reduce((s, t) => s + t.e * t.e, 0) / voz.length))
  const zcrs = voz.map((t) => t.zcr).sort((a, b) => a - b)
  const zcr = zcrs[Math.floor(zcrs.length / 2)]!
  const sinTono = zcr > 0.16
  const masBaja = habitualDb === undefined ? nivelDb < -30 : nivelDb < habitualDb - 6
  return { nivelDb, zcr, susurro: sinTono && masBaja }
}

/** Media móvil del nivel de la voz normal (las frases susurradas no la cambian). */
export function actualizarHabitual(habitualDb: number | undefined, nivelDb: number): number {
  return habitualDb === undefined ? nivelDb : habitualDb * 0.8 + nivelDb * 0.2
}
