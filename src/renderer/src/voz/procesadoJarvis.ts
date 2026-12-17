/**
 * Procesado sutil "tipo JARVIS" para la voz neural, con WebAudio:
 *
 *   entrada → paso alto 75 Hz → cuerpo +2 dB (160 Hz) → −2 dB a 320 Hz (menos "caja")
 *           → presencia +1,5 dB (3,2 kHz) → aire +1,5 dB (9 kHz) → compresor suave 3:1
 *           ├────────────────────────────────────────────── seco ──→ salida
 *           └→ predelay 12 ms → sala corta (0,45 s) → húmedo 7 % ──→ salida
 *
 * La idea es que suene a voz de estudio "cara" (cercana, compacta, con una pizca de
 * espacio), no a robot: nada de vocoder, ring-mod ni ecos audibles.
 */

export interface CadenaProcesado {
  entrada: AudioNode
  salida: AudioNode
  desconectar(): void
}

export const AJUSTES_JARVIS = {
  pasoAlto: 75,
  cuerpo: { frecuencia: 160, ganancia: 2 },
  caja: { frecuencia: 320, ganancia: -2, q: 1 },
  presencia: { frecuencia: 3200, ganancia: 1.5, q: 0.9 },
  aire: { frecuencia: 9000, ganancia: 1.5 },
  compresor: { umbral: -22, rodilla: 12, ratio: 3, ataque: 0.004, liberacion: 0.15 },
  sala: { predelay: 0.012, duracion: 0.45, decaimiento: 3.2, humedo: 0.07 },
  /** compensación de la ganancia que quita el compresor */
  maquillaje: 1.12
} as const

/**
 * Respuesta al impulso estéreo de una sala pequeña: ruido con caída exponencial, filtrado
 * con un paso bajo de un polo para que la cola sea cálida y no "silbe". Determinista.
 */
export function generarRespuestaImpulso(
  frecuencia: number,
  duracion: number = AJUSTES_JARVIS.sala.duracion,
  decaimiento: number = AJUSTES_JARVIS.sala.decaimiento
): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const n = Math.max(1, Math.round(frecuencia * duracion))
  const canales: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(n), new Float32Array(n)]
  let semilla = 0x2545f491
  const azar = (): number => {
    // xorshift32
    semilla ^= semilla << 13
    semilla ^= semilla >>> 17
    semilla ^= semilla << 5
    return ((semilla >>> 0) / 0xffffffff) * 2 - 1
  }
  // el paso bajo se cierra con el tiempo: las colas reales pierden agudos
  for (const datos of canales) {
    let previo = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      const envolvente = Math.pow(1 - t, decaimiento)
      const alfa = 0.55 - 0.35 * t
      previo = previo + alfa * (azar() - previo)
      datos[i] = previo * envolvente
    }
  }
  // normalizar la energía para que el nivel húmedo no dependa de la duración
  let energia = 0
  for (const d of canales) for (const v of d) energia += v * v
  const k = energia > 0 ? 1 / Math.sqrt(energia / 2) : 1
  for (const d of canales) for (let i = 0; i < d.length; i++) d[i] = d[i]! * k * 0.5
  return canales
}

function filtro(ctx: BaseAudioContext, tipo: BiquadFilterType, f: number, ganancia = 0, q = 0.707): BiquadFilterNode {
  const b = ctx.createBiquadFilter()
  b.type = tipo
  b.frequency.value = f
  b.gain.value = ganancia
  b.Q.value = q
  return b
}

/** Crea la cadena. Con `activo` false es un simple paso (entrada = salida). */
export function crearProcesado(ctx: BaseAudioContext, activo: boolean): CadenaProcesado {
  if (!activo) {
    const paso = ctx.createGain()
    return { entrada: paso, salida: paso, desconectar: () => paso.disconnect() }
  }
  const a = AJUSTES_JARVIS
  const entrada = ctx.createGain()
  const nodos: AudioNode[] = [
    filtro(ctx, 'highpass', a.pasoAlto),
    filtro(ctx, 'lowshelf', a.cuerpo.frecuencia, a.cuerpo.ganancia),
    filtro(ctx, 'peaking', a.caja.frecuencia, a.caja.ganancia, a.caja.q),
    filtro(ctx, 'peaking', a.presencia.frecuencia, a.presencia.ganancia, a.presencia.q),
    filtro(ctx, 'highshelf', a.aire.frecuencia, a.aire.ganancia)
  ]
  const compresor = ctx.createDynamicsCompressor()
  compresor.threshold.value = a.compresor.umbral
  compresor.knee.value = a.compresor.rodilla
  compresor.ratio.value = a.compresor.ratio
  compresor.attack.value = a.compresor.ataque
  compresor.release.value = a.compresor.liberacion

  const salida = ctx.createGain()
  salida.gain.value = a.maquillaje

  let previo: AudioNode = entrada
  for (const n of [...nodos, compresor]) {
    previo.connect(n)
    previo = n
  }
  compresor.connect(salida)

  const predelay = ctx.createDelay(0.1)
  predelay.delayTime.value = a.sala.predelay
  const sala = ctx.createConvolver()
  sala.normalize = false
  const [l, r] = generarRespuestaImpulso(ctx.sampleRate)
  const ir = ctx.createBuffer(2, l.length, ctx.sampleRate)
  ir.copyToChannel(l, 0)
  ir.copyToChannel(r, 1)
  sala.buffer = ir
  const humedo = ctx.createGain()
  humedo.gain.value = a.sala.humedo
  compresor.connect(predelay)
  predelay.connect(sala)
  sala.connect(humedo)
  humedo.connect(salida)

  const todos: AudioNode[] = [entrada, ...nodos, compresor, predelay, sala, humedo, salida]
  return {
    entrada,
    salida,
    desconectar: () => {
      for (const n of todos) n.disconnect()
    }
  }
}
