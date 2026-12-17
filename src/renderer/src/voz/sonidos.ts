/**
 * Sonidos de interfaz sintetizados con WebAudio (sin archivos).
 */

export type TipoSonido = 'activacion' | 'cancelar'

const NOTAS: Record<TipoSonido, { frecuencias: number[]; separacion: number; duracion: number; volumen: number }> = {
  // dos notas ascendentes, suaves (quinta: La5 → Mi6)
  activacion: { frecuencias: [880, 1318.5], separacion: 0.075, duracion: 0.16, volumen: 0.16 },
  // una nota descendente breve
  cancelar: { frecuencias: [660, 440], separacion: 0.06, duracion: 0.12, volumen: 0.1 }
}

/** Duración total aproximada del sonido en ms. */
export function duracionSonido(tipo: TipoSonido): number {
  const n = NOTAS[tipo]
  return Math.round(((n.frecuencias.length - 1) * n.separacion + n.duracion) * 1000)
}

/** Reproduce el sonido y resuelve cuando termina (nunca lanza). */
export function reproducirSonido(ctx: AudioContext, tipo: TipoSonido): Promise<void> {
  return new Promise((resolve) => {
    try {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
      const n = NOTAS[tipo]
      const t0 = ctx.currentTime + 0.01
      const salida = ctx.createGain()
      salida.gain.value = n.volumen
      salida.connect(ctx.destination)
      let ultimo: OscillatorNode | null = null
      n.frecuencias.forEach((f, i) => {
        const inicio = t0 + i * n.separacion
        const osc = ctx.createOscillator()
        const env = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(f, inicio)
        // armónico leve para un timbre "cristalino"
        const arm = ctx.createOscillator()
        const armGan = ctx.createGain()
        arm.type = 'sine'
        arm.frequency.setValueAtTime(f * 2, inicio)
        armGan.gain.value = 0.15
        env.gain.setValueAtTime(0, inicio)
        env.gain.linearRampToValueAtTime(1, inicio + 0.008)
        env.gain.exponentialRampToValueAtTime(0.001, inicio + n.duracion)
        osc.connect(env)
        arm.connect(armGan).connect(env)
        env.connect(salida)
        osc.start(inicio)
        arm.start(inicio)
        osc.stop(inicio + n.duracion + 0.02)
        arm.stop(inicio + n.duracion + 0.02)
        ultimo = osc
      })
      const fin = ultimo as OscillatorNode | null
      if (!fin) return resolve()
      fin.onended = () => {
        salida.disconnect()
        resolve()
      }
      // por si onended no llega (contexto suspendido)
      setTimeout(resolve, duracionSonido(tipo) + 300)
    } catch {
      resolve()
    }
  })
}
