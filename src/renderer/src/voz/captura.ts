/**
 * Captura del micrófono: getUserMedia + AudioWorklet que entrega audio mono Float32 a 16 kHz.
 */
import { CODIGO_WORKLET, NOMBRE_PROCESADOR } from './captura.worklet'

export const FRECUENCIA_STT = 16000
/** 20 ms a 16 kHz: coincide con la trama del VAD */
const TAM_BLOQUE = 320

/** Traduce los errores de getUserMedia a mensajes útiles para el usuario. */
export function mensajeErrorMicrofono(e: unknown): string {
  const nombre = (e as { name?: string })?.name ?? ''
  switch (nombre) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permiso de micrófono denegado. Actívalo en Configuración de Windows › Privacidad y seguridad › Micrófono (permitir a las aplicaciones de escritorio).'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No se encontró ningún micrófono. Conecta uno y vuelve a intentarlo.'
    case 'NotReadableError':
    case 'AbortError':
      return 'No se puede usar el micrófono: puede que otra aplicación lo tenga ocupado o el controlador haya fallado.'
    default:
      return `No se pudo abrir el micrófono: ${(e as Error)?.message || String(e)}`
  }
}

export interface EventosMicrofono {
  /** bloque de audio mono a 16 kHz */
  onAudio(bloque: Float32Array): void
  /** el dispositivo se desconectó o falló tras abrirse */
  onPerdido(mensaje: string): void
}

export class Microfono {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private nodo: AudioWorkletNode | null = null
  private fuente: MediaStreamAudioSourceNode | null = null
  private urlModulo: string | null = null
  private abriendo: Promise<void> | null = null
  /** se incrementa al cerrar: invalida una apertura en curso */
  private version = 0

  constructor(private readonly eventos: EventosMicrofono) {}

  get abierto(): boolean {
    return this.nodo !== null
  }

  /** Abre el micrófono. Lanza Error con mensaje en español si no es posible. */
  abrir(): Promise<void> {
    if (this.nodo) return Promise.resolve()
    if (!this.abriendo) {
      this.abriendo = this.abrirInterno().finally(() => {
        this.abriendo = null
      })
    }
    return this.abriendo
  }

  private async abrirInterno(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)
      throw new Error('Este entorno no permite acceder al micrófono.')
    const version = this.version
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      })
    } catch (e) {
      throw new Error(mensajeErrorMicrofono(e))
    }
    if (version !== this.version) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }

    let ctx: AudioContext | null = null
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' })
      if (!ctx.audioWorklet) throw new Error('El motor de audio no admite AudioWorklet.')
      this.urlModulo ??= URL.createObjectURL(new Blob([CODIGO_WORKLET], { type: 'text/javascript' }))
      await ctx.audioWorklet.addModule(this.urlModulo)
      const fuente = ctx.createMediaStreamSource(stream)
      const nodo = new AudioWorkletNode(ctx, NOMBRE_PROCESADOR, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { frecuenciaDestino: FRECUENCIA_STT, tamBloque: TAM_BLOQUE }
      })
      nodo.port.onmessage = (e: MessageEvent<Float32Array>) => this.eventos.onAudio(e.data)
      nodo.onprocessorerror = () => this.perdido('El procesador de audio falló.')
      fuente.connect(nodo)
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
      if (version !== this.version) {
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close().catch(() => undefined)
        return
      }

      for (const pista of stream.getAudioTracks()) {
        pista.addEventListener('ended', () => this.perdido('Se perdió el micrófono (¿se desconectó?).'))
      }
      this.ctx = ctx
      this.stream = stream
      this.fuente = fuente
      this.nodo = nodo
      const pista = stream.getAudioTracks()[0]
      console.info(`[zenpas/voz] Micrófono abierto: «${pista?.label || 'sin nombre'}» · ${ctx.sampleRate} Hz · audio ${ctx.state}`)
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop())
      void ctx?.close().catch(() => undefined)
      throw new Error(`No se pudo iniciar la captura de audio: ${(e as Error).message}`)
    }
  }

  /** Reanuda el contexto si el navegador lo suspendió (política de autoplay). */
  reanudar(): void {
    if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => undefined)
  }

  private perdido(mensaje: string): void {
    if (!this.nodo) return
    this.cerrar()
    this.eventos.onPerdido(mensaje)
  }

  cerrar(): void {
    this.version++
    try {
      this.nodo?.port.postMessage('detener')
      this.nodo?.disconnect()
      this.fuente?.disconnect()
    } catch {
      /* ya desconectado */
    }
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close().catch(() => undefined)
    this.nodo = null
    this.fuente = null
    this.stream = null
    this.ctx = null
  }

  destruir(): void {
    this.cerrar()
    if (this.urlModulo) URL.revokeObjectURL(this.urlModulo)
    this.urlModulo = null
  }
}
