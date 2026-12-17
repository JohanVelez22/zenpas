/**
 * Tono suave de rechazo («no reconocí tu voz»): dos notas graves descendentes, más bajas y
 * cortas que el sonido de cancelar, para que no resulte molesto si se repite.
 */
export const DURACION_RECHAZO_MS = 330

export function reproducirRechazo(ctx: AudioContext): Promise<void> {
  return new Promise((resolve) => {
    try {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
      const t0 = ctx.currentTime + 0.01
      const salida = ctx.createGain()
      salida.gain.value = 0.07
      salida.connect(ctx.destination)
      const notas = [392, 311.1] // Sol4 → Mi♭4 (tercera menor descendente)
      let ultimo: OscillatorNode | null = null
      notas.forEach((f, i) => {
        const inicio = t0 + i * 0.13
        const osc = ctx.createOscillator()
        const env = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(f, inicio)
        env.gain.setValueAtTime(0, inicio)
        env.gain.linearRampToValueAtTime(1, inicio + 0.02)
        env.gain.exponentialRampToValueAtTime(0.001, inicio + 0.19)
        osc.connect(env).connect(salida)
        osc.start(inicio)
        osc.stop(inicio + 0.21)
        ultimo = osc
      })
      const fin = ultimo as OscillatorNode | null
      if (!fin) return resolve()
      fin.onended = () => {
        salida.disconnect()
        resolve()
      }
      setTimeout(resolve, DURACION_RECHAZO_MS + 300)
    } catch {
      resolve()
    }
  })
}
