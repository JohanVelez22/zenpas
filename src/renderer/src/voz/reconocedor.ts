/**
 * Cliente del Web Worker de Whisper: carga el modelo, informa del progreso y transcribe.
 */
import type { PeticionWhisper, RespuestaWhisper } from './mensajesWhisper'

export interface EventosWhisper {
  onProgreso(p: number): void
  onListo(dispositivo: string): void
  onErrorCarga(mensaje: string): void
}

interface Pendiente {
  resolver(t: string): void
  rechazar(e: Error): void
}

/** Tiempo máximo de una transcripción (incluye la espera por la carga del modelo). */
/** una orden dura segundos: si tarda más de esto, algo va mal y se avisa en vez de esperar sin fin */
const TIEMPO_MAX_MS = 60_000

export class ClienteWhisper {
  private worker: Worker | null = null
  private modelo = ''
  private listo = false
  private esperandoCarga: { resolver(): void; rechazar(e: Error): void }[] = []
  private pendientes = new Map<number, Pendiente>()
  private siguienteId = 1
  private errorCarga: string | null = null

  constructor(private readonly eventos: EventosWhisper) {}

  get modeloCargado(): string | null {
    return this.listo ? this.modelo : null
  }

  private asegurarWorker(): Worker {
    if (this.worker) return this.worker
    const w = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module', name: 'zenpas-whisper' })
    w.onmessage = (e: MessageEvent<RespuestaWhisper>) => this.recibir(e.data)
    w.onerror = (e) => {
      const mensaje = `El proceso de reconocimiento de voz falló: ${e.message || 'error desconocido'}`
      this.fallarTodo(mensaje)
      this.worker?.terminate()
      this.worker = null
      this.listo = false
    }
    this.worker = w
    return w
  }

  private enviar(m: PeticionWhisper): void {
    this.asegurarWorker().postMessage(m)
  }

  /** Empieza a cargar (o descargar) el modelo. Resuelve cuando está listo. */
  cargar(modelo: string): Promise<void> {
    if (!modelo) return Promise.reject(new Error('No se configuró ningún modelo de Whisper.'))
    if (modelo === this.modelo && this.listo) return Promise.resolve()
    if (modelo !== this.modelo || this.errorCarga) {
      this.modelo = modelo
      this.listo = false
      this.errorCarga = null
      this.enviar({ tipo: 'cargar', modelo })
    }
    return new Promise((resolver, rechazar) => this.esperandoCarga.push({ resolver, rechazar }))
  }

  /**
   * Transcribe audio mono 16 kHz (se copia al worker; el array original sigue siendo válido).
   * `maxTokens` acota la decodificación (al buscar la palabra de activación en pocos segundos).
   */
  transcribir(audio: Float32Array, idioma: string, maxTokens?: number): Promise<string> {
    if (!this.modelo) return Promise.reject(new Error('El modelo de voz local no está configurado.'))
    if (this.errorCarga) return Promise.reject(new Error(this.errorCarga))
    const id = this.siguienteId++
    return new Promise<string>((resolver, rechazar) => {
      const temporizador = setTimeout(() => {
        this.pendientes.delete(id)
        rechazar(new Error('La transcripción tardó demasiado.'))
      }, TIEMPO_MAX_MS)
      this.pendientes.set(id, {
        resolver: (t) => {
          clearTimeout(temporizador)
          resolver(t)
        },
        rechazar: (e) => {
          clearTimeout(temporizador)
          rechazar(e)
        }
      })
      this.enviar({ tipo: 'transcribir', id, audio, idioma, ...(maxTokens ? { maxTokens } : {}) })
    })
  }

  private recibir(m: RespuestaWhisper): void {
    switch (m.tipo) {
      case 'progreso':
        this.eventos.onProgreso(m.progreso)
        break
      case 'listo':
        if (m.modelo !== this.modelo) return
        this.listo = true
        this.eventos.onProgreso(1)
        this.eventos.onListo(m.dispositivo === 'wasm' && m.hilos ? `wasm, ${m.hilos} ${m.hilos === 1 ? 'hilo' : 'hilos'}` : m.dispositivo)
        this.esperandoCarga.splice(0).forEach((p) => p.resolver())
        break
      case 'errorCarga': {
        if (m.modelo !== this.modelo) return
        this.errorCarga = `No se pudo cargar el modelo de voz "${m.modelo}": ${m.mensaje}`
        this.eventos.onErrorCarga(this.errorCarga)
        const error = new Error(this.errorCarga)
        this.esperandoCarga.splice(0).forEach((p) => p.rechazar(error))
        this.pendientes.forEach((p) => p.rechazar(error))
        this.pendientes.clear()
        break
      }
      case 'resultado':
        console.info(`[zenpas/voz] Whisper transcribió en ${m.ms} ms`)
        this.pendientes.get(m.id)?.resolver(m.texto)
        this.pendientes.delete(m.id)
        break
      case 'errorTranscripcion':
        this.pendientes.get(m.id)?.rechazar(new Error(`Error al transcribir: ${m.mensaje}`))
        this.pendientes.delete(m.id)
        break
    }
  }

  private fallarTodo(mensaje: string, notificar = true): void {
    const error = new Error(mensaje)
    this.esperandoCarga.splice(0).forEach((p) => p.rechazar(error))
    this.pendientes.forEach((p) => p.rechazar(error))
    this.pendientes.clear()
    this.errorCarga = mensaje
    if (notificar) this.eventos.onErrorCarga(mensaje)
  }

  destruir(): void {
    this.fallarTodo('Reconocimiento de voz detenido.', false)
    this.worker?.terminate()
    this.worker = null
    this.modelo = ''
    this.listo = false
    this.errorCarga = null
  }
}
