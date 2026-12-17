/**
 * Código del AudioWorklet de captura, como texto JS autocontenido.
 *
 * Se carga desde un Blob (ver captura.ts) en lugar de `new URL('./x.worklet.ts', import.meta.url)`
 * porque Vite no transpila los módulos de worklet: en producción se copiaría el .ts tal cual.
 *
 * Qué hace: mezcla a mono, filtra paso bajo (3 biquads = 6.º orden, corte a 0,42·destino)
 * para evitar aliasing, remuestrea por interpolación lineal a 16 kHz y envía bloques Float32 de
 * `tamBloque` muestras al hilo principal (transfiriendo el buffer, sin copias).
 */
export const NOMBRE_PROCESADOR = 'zenpas-captura'

export const CODIGO_WORKLET = /* js */ `
class ProcesadorCaptura extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const o = (options && options.processorOptions) || {}
    this.destino = o.frecuenciaDestino || 16000
    this.tamBloque = o.tamBloque || 320
    this.razon = sampleRate / this.destino
    this.t = 0
    this.ultima = 0
    this.salida = new Float32Array(this.tamBloque)
    this.n = 0
    this.activo = true
    this.filtrar = this.razon > 1.01
    // coeficientes RBJ paso bajo, Q = 0,7071
    const fc = Math.min(0.42 * this.destino, 0.45 * sampleRate)
    const w0 = (2 * Math.PI * fc) / sampleRate
    const alfa = Math.sin(w0) / (2 * Math.SQRT1_2)
    const cosw = Math.cos(w0)
    const a0 = 1 + alfa
    this.b0 = (1 - cosw) / 2 / a0
    this.b1 = (1 - cosw) / a0
    this.b2 = this.b0
    this.a1 = (-2 * cosw) / a0
    this.a2 = (1 - alfa) / a0
    this.z = new Float64Array(6) // estado de las 3 etapas (forma directa II transpuesta)
    this.port.onmessage = (e) => { if (e.data === 'detener') this.activo = false }
  }

  etapa(x, k) {
    const z = this.z
    const y = this.b0 * x + z[k]
    z[k] = this.b1 * x - this.a1 * y + z[k + 1]
    z[k + 1] = this.b2 * x - this.a2 * y
    return y
  }

  emitir(v) {
    this.salida[this.n++] = v
    if (this.n === this.tamBloque) {
      const bloque = this.salida
      this.port.postMessage(bloque, [bloque.buffer])
      this.salida = new Float32Array(this.tamBloque)
      this.n = 0
    }
  }

  process(inputs) {
    if (!this.activo) return false
    const entrada = inputs[0]
    if (!entrada || entrada.length === 0 || !entrada[0]) return true
    const canales = entrada.length
    const len = entrada[0].length
    const x = new Float32Array(len)
    for (let i = 0; i < len; i++) {
      let s = 0
      for (let c = 0; c < canales; c++) s += entrada[c][i]
      s /= canales
      if (this.filtrar) s = this.etapa(this.etapa(this.etapa(s, 0), 2), 4)
      x[i] = s
    }
    // posiciones virtuales: 0 = última muestra del bloque anterior, k = x[k - 1]
    let t = this.t
    while (t < len) {
      const i = Math.floor(t)
      const f = t - i
      const a = i === 0 ? this.ultima : x[i - 1]
      const b = x[i]
      this.emitir(a + (b - a) * f)
      t += this.razon
    }
    this.t = t - len
    this.ultima = x[len - 1]
    return true
  }
}
registerProcessor('${NOMBRE_PROCESADOR}', ProcesadorCaptura)
`
