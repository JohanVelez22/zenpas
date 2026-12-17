/**
 * Cliente del Web Worker de la huella vocal (huella.worker.ts).
 */
import type { PeticionHuella, RespuestaHuella } from './mensajes'
import { MODELO_HUELLA, type ExtractorHuella } from './tipos'

export interface EventosExtractor {
  onProgreso?(p: number): void
  onListo?(): void
  onErrorCarga?(mensaje: string): void
}

/** Tiempo máximo de una extracción una vez cargado el modelo. */
const TIEMPO_MAX_MS = 30_000

interface Pendiente {
  resolver(v: Float32Array): void
  rechazar(e: Error): void
}

export class ClienteHuella implements ExtractorHuella {
  private worker: Worker | null = null
  private cargado = false
  private error: string | null = null
  private esperando: { resolver(): void; rechazar(e: Error): void }[] = []
  private pendientes = new Map<number, Pendiente>()
  private siguienteId = 1
  private pedido = false

  constructor(
    private readonly eventos: EventosExtractor = {},
    private readonly modelo = MODELO_HUELLA
  ) {}

  get listo(): boolean {
    return this.cargado
  }

  get errorCarga(): string | null {
    return this.error
  }

  private asegurarWorker(): Worker {
    if (this.worker) return this.worker
    const w = new Worker(new URL('./huella.worker.ts', import.meta.url), { type: 'module', name: 'zenpas-huella' })
    w.onmessage = (e: MessageEvent<RespuestaHuella>) => this.recibir(e.data)
    w.onerror = (e) => {
      this.fallar(`El proceso de reconocimiento del hablante falló: ${e.message || 'error desconocido'}`)
      this.worker?.terminate()
      this.worker = null
      this.pedido = false
    }
    this.worker = w
    return w
  }

  private enviar(m: PeticionHuella, t?: Transferable[]): void {
    this.asegurarWorker().postMessage(m, t ?? [])
  }

  cargar(): Promise<void> {
    if (this.cargado) return Promise.resolve()
    if (!this.pedido || this.error) {
      this.pedido = true
      this.error = null
      this.enviar({ tipo: 'cargar', modelo: this.modelo })
    }
    return new Promise((resolver, rechazar) => this.esperando.push({ resolver, rechazar }))
  }

  async extraer(audio: Float32Array): Promise<Float32Array> {
    await this.cargar()
    const id = this.siguienteId++
    return new Promise<Float32Array>((resolver, rechazar) => {
      const t = setTimeout(() => {
        this.pendientes.delete(id)
        rechazar(new Error('La comprobación de la voz tardó demasiado.'))
      }, TIEMPO_MAX_MS)
      this.pendientes.set(id, {
        resolver: (v) => {
          clearTimeout(t)
          resolver(v)
        },
        rechazar: (e) => {
          clearTimeout(t)
          rechazar(e)
        }
      })
      // copia: el audio del llamador sigue siendo válido (lo usa también Whisper)
      this.enviar({ tipo: 'extraer', id, audio: audio.slice() })
    })
  }

  private recibir(m: RespuestaHuella): void {
    switch (m.tipo) {
      case 'progreso':
        this.eventos.onProgreso?.(m.progreso)
        break
      case 'listo':
        this.cargado = true
        this.error = null
        this.eventos.onProgreso?.(1)
        this.eventos.onListo?.()
        this.esperando.splice(0).forEach((p) => p.resolver())
        break
      case 'errorCarga':
        this.fallar(`No se pudo cargar el modelo de reconocimiento del hablante: ${m.mensaje}`)
        break
      case 'vector':
        this.pendientes.get(m.id)?.resolver(m.vector)
        this.pendientes.delete(m.id)
        break
      case 'errorExtraccion':
        this.pendientes.get(m.id)?.rechazar(new Error(m.mensaje))
        this.pendientes.delete(m.id)
        break
    }
  }

  private fallar(mensaje: string, notificar = true): void {
    this.cargado = false
    this.error = mensaje
    const e = new Error(mensaje)
    this.esperando.splice(0).forEach((p) => p.rechazar(e))
    this.pendientes.forEach((p) => p.rechazar(e))
    this.pendientes.clear()
    if (notificar) this.eventos.onErrorCarga?.(mensaje)
  }

  destruir(): void {
    this.fallar('Reconocimiento del hablante detenido.', false)
    this.worker?.terminate()
    this.worker = null
    this.pedido = false
    this.error = null
  }
}
