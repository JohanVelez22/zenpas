/**
 * Asistente de registro de la huella vocal (lógica sin interfaz).
 *
 * 1. El usuario lee 5 frases; por cada una se extrae un vector.
 * 2. Frases con muy poca voz se piden otra vez al momento.
 * 3. Con todas, se comparan entre sí (coseno con la media de las demás). Si alguna es atípica
 *    (otra persona, un golpe, mucho ruido) se pide repetir solo esa.
 * 4. Si todo cuadra se guarda la media normalizada + los vectores individuales.
 */
import { FRASES_REGISTRO } from './frases'
import { analizarConsistencia, recortarSilencios } from './matematicas'

export type EstadoFrase = 'pendiente' | 'ok' | 'repetir'
export type FaseRegistro = 'grabando' | 'analizando' | 'guardando' | 'completo' | 'fallido'

export interface EstadoRegistro {
  frases: readonly string[]
  /** frase que toca leer ahora */
  indice: number
  estados: EstadoFrase[]
  fase: FaseRegistro
  /** explicación para el usuario de lo último que pasó */
  mensaje?: string
  /** similitud de cada frase con las demás (tras analizar) */
  similitudes?: number[]
  consistencia?: number
  /** rondas de repetición hechas */
  rondas: number
}

export type ResultadoFrase =
  | { ok: true; completo: boolean }
  | { ok: false; motivo: 'corta' | 'atipica' | 'inconsistente' | 'error'; mensaje: string }

export interface DepsRegistro {
  /** vector de hablante de un audio mono 16 kHz */
  extraer(audio: Float32Array): Promise<Float32Array>
  /** guarda la huella con los vectores finales */
  guardar(vectores: Float32Array[]): Promise<void>
  frases?: readonly string[]
  /** voz efectiva mínima por frase */
  minVozMs?: number
  /** veces que se pueden repetir frases atípicas antes de rendirse */
  maxRondas?: number
  /** consistencia mínima para guardar si, agotadas las rondas, quedan atípicas */
  minConsistencia?: number
}

export const MIN_VOZ_REGISTRO_MS = 1200

export class RegistroHuella {
  private readonly vectores: (Float32Array | null)[]
  private est: EstadoRegistro
  private readonly oyentes = new Set<(e: EstadoRegistro) => void>()

  constructor(private readonly deps: DepsRegistro) {
    const frases = deps.frases ?? FRASES_REGISTRO
    this.vectores = frases.map(() => null)
    this.est = { frases, indice: 0, estados: frases.map(() => 'pendiente'), fase: 'grabando', rondas: 0 }
  }

  get estado(): EstadoRegistro {
    return this.est
  }

  suscribir(cb: (e: EstadoRegistro) => void): () => void {
    this.oyentes.add(cb)
    return () => this.oyentes.delete(cb)
  }

  private poner(parcial: Partial<EstadoRegistro>): void {
    this.est = { ...this.est, ...parcial }
    this.oyentes.forEach((cb) => cb(this.est))
  }

  /** Número de frases aceptadas (para la barra de progreso). */
  get hechas(): number {
    return this.est.estados.filter((e) => e === 'ok').length
  }

  /** Procesa el audio leído para la frase actual. */
  async procesarFrase(audio: Float32Array): Promise<ResultadoFrase> {
    if (this.est.fase !== 'grabando') return { ok: false, motivo: 'error', mensaje: 'El registro no está esperando una frase.' }
    const i = this.est.indice
    const { vozMs } = recortarSilencios(audio)
    if (vozMs < (this.deps.minVozMs ?? MIN_VOZ_REGISTRO_MS)) {
      const mensaje = 'Te oí muy poco. Lee la frase completa, sin prisa y a tu volumen normal.'
      this.poner({ mensaje })
      return { ok: false, motivo: 'corta', mensaje }
    }
    this.poner({ fase: 'analizando', mensaje: undefined })
    let vector: Float32Array
    try {
      vector = await this.deps.extraer(audio)
    } catch (e) {
      const mensaje = `No pude analizar la frase: ${(e as Error)?.message ?? e}`
      this.poner({ fase: 'grabando', mensaje })
      return { ok: false, motivo: 'error', mensaje }
    }
    this.vectores[i] = vector
    const estados = [...this.est.estados]
    estados[i] = 'ok'
    const siguiente = estados.findIndex((e) => e !== 'ok')
    if (siguiente >= 0) {
      this.poner({ estados, indice: siguiente, fase: 'grabando' })
      return { ok: true, completo: false }
    }
    this.poner({ estados })
    return this.validar()
  }

  private async validar(): Promise<ResultadoFrase> {
    const vectores = this.vectores as Float32Array[]
    const a = analizarConsistencia(vectores)
    const maxRondas = this.deps.maxRondas ?? 2
    let finales = vectores
    if (a.atipicos.length) {
      if (this.est.rondas < maxRondas) {
        const estados = [...this.est.estados]
        for (const k of a.atipicos) {
          estados[k] = 'repetir'
          this.vectores[k] = null
        }
        const nums = a.atipicos.map((k) => k + 1).join(' y ')
        const mensaje =
          a.atipicos.length === 1
            ? `La frase ${nums} no se parece a las demás (¿ruido o alguien más hablando?). Repítela, por favor.`
            : `Las frases ${nums} no se parecen a las demás. Repítelas en un sitio tranquilo.`
        this.poner({ estados, indice: a.atipicos[0]!, fase: 'grabando', rondas: this.est.rondas + 1, similitudes: a.similitudes, consistencia: a.consistencia, mensaje })
        return { ok: false, motivo: 'atipica', mensaje }
      }
      // agotadas las repeticiones: se quitan las atípicas si quedan suficientes y son coherentes
      const resto = vectores.filter((_, k) => !a.atipicos.includes(k))
      const r = analizarConsistencia(resto)
      if (resto.length < 3 || r.consistencia < (this.deps.minConsistencia ?? 0.7)) {
        const mensaje = 'Las frases no se parecen lo suficiente entre sí. Prueba en un lugar más silencioso, cerca del micrófono, y vuelve a empezar.'
        this.poner({ fase: 'fallido', similitudes: a.similitudes, consistencia: a.consistencia, mensaje })
        return { ok: false, motivo: 'inconsistente', mensaje }
      }
      finales = resto
    }
    this.poner({ fase: 'guardando', similitudes: a.similitudes, consistencia: a.consistencia, mensaje: undefined })
    try {
      await this.deps.guardar(finales)
    } catch (e) {
      const mensaje = `No se pudo guardar la huella: ${(e as Error)?.message ?? e}`
      this.poner({ fase: 'fallido', mensaje })
      return { ok: false, motivo: 'error', mensaje }
    }
    this.poner({ fase: 'completo', mensaje: 'Listo: ya reconozco tu voz.' })
    return { ok: true, completo: true }
  }
}
