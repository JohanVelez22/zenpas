/**
 * Utilidades del nivel de audio para el orbe (0..1).
 */

/** Mapea un RMS lineal a 0..1 en escala logarítmica (−55 dB → 0, −12 dB → 1). */
export function nivelDesdeRms(rms: number, minDb = -55, maxDb = -12): number {
  if (!(rms > 0)) return 0
  const db = 20 * Math.log10(rms)
  const x = (db - minDb) / (maxDb - minDb)
  return Math.min(1, Math.max(0, x))
}

/** Suavizado asimétrico: sube rápido (ataque) y baja despacio (caída). */
export function suavizar(actual: number, objetivo: number, ataque = 0.5, caida = 0.12): number {
  const k = objetivo > actual ? ataque : caida
  const v = actual + (objetivo - actual) * k
  return Math.abs(v) < 1e-4 ? 0 : v
}

/**
 * Envolvente simulada para speechSynthesis (no da acceso al audio): cada evento
 * `boundary` (palabra) produce un pulso que decae; mientras habla hay un mínimo ondulante.
 */
export class EnvolventeHabla {
  private activa = false
  private ultimoPulso = -Infinity
  private intensidad = 0
  private semilla = 1

  iniciar(): void {
    this.activa = true
  }

  detener(): void {
    this.activa = false
    this.ultimoPulso = -Infinity
  }

  get activo(): boolean {
    return this.activa
  }

  /** Registra una palabra pronunciada en el instante t (ms). */
  pulso(t: number): void {
    // pseudoaleatorio determinista para variar la altura de cada pulso
    this.semilla = (this.semilla * 16807) % 2147483647
    this.intensidad = 0.65 + ((this.semilla % 1000) / 1000) * 0.35
    this.ultimoPulso = t
  }

  /** Valor en el instante t (ms). */
  valor(t: number): number {
    if (!this.activa) return 0
    const base = 0.18 + 0.07 * Math.sin(t / 90) + 0.05 * Math.sin(t / 37)
    const dt = t - this.ultimoPulso
    const pulso = dt >= 0 && dt < 600 ? this.intensidad * Math.exp(-dt / 140) : 0
    return Math.min(1, Math.max(0, Math.max(base, pulso)))
  }
}
