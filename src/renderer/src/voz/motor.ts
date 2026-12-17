/**
 * Motor de voz: orquesta micrófono → VAD → Whisper/nube → palabra de activación → comando,
 * y la voz de salida. Es independiente de React (el hook de index.ts solo lo envuelve).
 *
 * Flujo:
 *  - 'reposo': el VAD corta frases; si duran poco (o se mira solo su comienzo) se transcriben
 *    con Whisper local para buscar la palabra de activación. "Zenpas, abre Spotify" entrega
 *    el comando directamente; "Zenpas" a secas suena y pasa a 'escuchando'.
 *  - 'escuchando': la siguiente frase se transcribe con el motor configurado y se entrega.
 *  - mientras habla el asistente se exige más energía y solo se acepta la palabra de
 *    activación con coincidencia estricta (interrupción / barge-in).
 *
 * La detección de la palabra siempre es local (no se envía audio ambiente a la nube);
 * los comandos usan el motor elegido en ajustes.
 *
 * Reconocimiento del hablante (huella/, «solo obedece a mi voz»): con
 * settings.voice.speakerVerification.enabled y una huella registrada, cada COMANDO se verifica
 * en paralelo a su transcripción (sin sumar latencia: se lanzan a la vez y se espera a ambos).
 * La palabra de activación sola no se verifica (no añade carga en reposo). Si el comando dura
 * menos de 1 s se verifica junto con el audio de la activación. Si la similitud no llega al
 * umbral, la orden no se entrega: suena un tono suave y el estado dice «No reconocí tu voz».
 * Si el modelo no está o falla se deja pasar (fail-open, ver huella/verificador.ts) salvo que el
 * usuario active «Si falla la verificación, no obedecer».
 */
import type { MutableRefObject } from 'react'
import type { VoiceSettings } from '@shared/types'
import { Microfono, FRECUENCIA_STT } from './captura'
import { actualizarHabitual, analizarSusurro } from './susurro'
import { nivelDesdeRms, suavizar } from './envolvente'
import { Locutor, type FlujoVoz } from './locutor'
import { decidirFrase, type DecisionFrase } from './palabraClave'
import { comienzosVentanas } from './ventanasClave'
import { analizarSegmento, mereceTranscribir } from './filtroRuido'
import { ClienteWhisper } from './reconocedor'
import { duracionSonido, reproducirSonido, type TipoSonido } from './sonidos'
import type { EstadoVoz } from './tipos'
import { DetectorVoz, rmsDe, type EventoVad } from './vad'
import { medirNivel, nivelarVoz, sensibilidadPara } from './nivelVoz'
import { codificarWav } from './wav'
import { ClienteVozNeural, estadoVoces, type EstadoVozNeural } from './vozNeural'
import { buscarVozNeural, resolverVozNeural } from './vocesNeurales'
import { GestorHuella } from './huella/gestor'
import { corregirOrdenOida, esOrdenInofensiva } from '@shared/ordenesInofensivas'
import { audioParaVerificar } from './huella/matematicas'
import { DURACION_RECHAZO_MS, reproducirRechazo } from './huella/sonido'
import type { EstadoHuella, ResultadoVerificacion, VerificacionHablante } from './huella/tipos'

export interface InstantaneaVoz {
  estado: EstadoVoz
  cargaModelo: number
  error?: string
  hablando: boolean
  voces: { id: string; nombre: string; idioma: string }[]
  /** voces neurales Piper con su estado de descarga */
  vocesNeurales: EstadoVozNeural[]
  /** progreso 0..1 de la descarga/carga de la voz neural */
  cargaVozNeural: number
  /** estado de la huella vocal (reconocimiento del hablante) */
  huella: EstadoHuella
  /** resultado de la última verificación del hablante */
  ultimaVerificacion?: VerificacionHablante
  /** lo último que se oyó en reposo y si era la palabra de activación (Ajustes > Voz) */
  ultimaFrase?: { texto: string; accion: DecisionFrase['accion']; ts: number }
}

/** tiempo máximo esperando a que el usuario empiece a hablar tras activar */
const ESPERA_ESCUCHA_MS = 8000
/** conversación seguida: tras responder, cuánto se espera una réplica sin palabra de activación */
const ESPERA_SEGUIMIENTO_MS = 6000
/** en reposo se transcriben ventanas cortas de cada frase para buscar la palabra */
const MAX_COMPROBACION_MS = 3000
/** ventanas por frase larga (comienzo + ataques de energía): con ruido la palabra puede ir a mitad */
const MAX_VENTANAS_CLAVE = 4
/** longitud máxima de un segmento esperando una orden (con ruido de fondo no se arrastran 15 s) */
const MAX_SEGMENTO_ORDEN_MS = 10_000
/** ruido de fondo (dB) a partir del cual se avisa en el Registro */
const RUIDO_ALTO_DB = -38
/** longitud máxima de un segmento en reposo */
const MAX_SEGMENTO_REPOSO_MS = 15_000
/** dB extra exigidos al VAD mientras suena la voz del asistente */
const MARGEN_HABLANDO_DB = 10
/** audio ignorado tras terminar de hablar (cola de reverberación/altavoces) */
const COLA_TRAS_HABLAR_MS = 400
/** espera mínima antes de reintentar la carga de un modelo que falló */
const REINTENTO_CARGA_MS = 30_000
/** espera antes de reintentar la precarga de una voz neural que falló */
const REINTENTO_NEURAL_MS = 60_000
/** el audio de la palabra de activación sirve para verificar un comando corto durante este tiempo */
const VIGENCIA_ACTIVACION_MS = 20_000
/** cuánto se muestra «No reconocí tu voz» */
const AVISO_RECHAZO_MS = 5000
const TEXTO_RECHAZO = 'No reconocí tu voz.'
/** máximo que una orden espera a que el modelo de voz esté listo */
const ESPERA_CARGA_MS = 90_000
const TEXTO_NO_ENTENDI = 'No te entendí. ¿Puedes repetirlo un poco más cerca del micrófono?'
/** grabación máxima de una frase del registro de la huella */
const MAX_FRASE_MS = 20_000
/** en reposo, la trama más fuerte debe superar el piso en al menos estos dB (más la exigencia por ruido) */
const PICO_MIN_REPOSO_DB = 10
/**
 * exigencia extra máxima cuando el fondo tiene voces (TV, gente). Con 12 (22 dB en total) un vídeo
 * de YouTube de fondo hacía que «Zenpas» dicho a volumen normal o algo lejos se descartara sin
 * transcribir (visto en el PC de Johan): 6 dB ahorra CPU sin dejarlo sordo.
 */
const MAX_EXTRA_RUIDO_DB = 6
/** tope de tokens al buscar la palabra en ≤ 3 s de audio (una frase real no pasa de ~35) */
const MAX_TOKENS_CLAVE = 48
/** veces que el ruido («¿Qué?», un golpe) puede llegar esperando una orden sin cancelar la escucha */
const MAX_RUIDO_ESCUCHANDO = 2
/** cada cuánto se resume en el Registro el ruido descartado sin transcribir */
const RESUMEN_DESCARTES_MS = 60_000

const usaNube = (a: VoiceSettings): boolean => a.sttEngine === 'openai-whisper' || a.sttEngine === 'groq-whisper'

const mensaje = (e: unknown): string => (e as Error)?.message || String(e)

const conPunto = (t: string): string => (/[.!?]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`)

const api = (): Window['zenpas'] | null =>
  typeof window !== 'undefined' && (window as Partial<Window>).zenpas ? window.zenpas : null

export class MotorVoz {
  /** huella vocal: lectura de IndexedDB y modelo bajo demanda */
  readonly huellaGestor = new GestorHuella()
  private snap: InstantaneaVoz = {
    estado: 'inactivo',
    cargaModelo: 0,
    hablando: false,
    voces: [],
    vocesNeurales: estadoVoces([]),
    cargaVozNeural: 0,
    huella: this.huellaGestor.estado
  }
  private oyentes = new Set<() => void>()

  private ajustes: VoiceSettings | null = null
  private habilitado = false
  private onTranscripcion: (texto: string) => void = () => undefined
  private onRechazo: ((similitud: number) => void) | undefined
  /** audio de la última palabra de activación (para verificar comandos muy cortos) */
  private audioActivacion: { audio: Float32Array; ts: number } | null = null
  /** grabación en curso para el registro/prueba de la huella: los segmentos van aquí */
  private captura: { resolver(a: Float32Array): void; rechazar(e: Error): void } | null = null
  private temporizadorRechazo: ReturnType<typeof setTimeout> | undefined
  private quitarHuella: (() => void) | null = null

  private mic: Microfono | null = null
  private micAbriendo = false
  private reintentosMic = 0
  private temporizadorMic: ReturnType<typeof setTimeout> | undefined
  private quitarDeviceChange: (() => void) | null = null

  private readonly vad = new DetectorVoz({ frecuencia: FRECUENCIA_STT })
  private whisper: ClienteWhisper | null = null
  private modeloPedido = ''
  private cargandoModelo = false
  private diagAudio = { bloques: 0, suma: 0, pico: 0, hecho: false }
  private ultimoFalloCarga = 0
  private modeloFallido = ''

  private locutorInterno: Locutor | null = null
  /** audio de la última frase que se transcribe (para saber si fue susurrada) */
  private audioFrase: Float32Array | null = null
  /** nivel habitual (dBFS) de la voz normal del usuario */
  private habitualDb: number | undefined
  private ctxSalida: AudioContext | null = null

  private neuralInterno: ClienteVozNeural | null = null
  /** voz neural precargada (o en precarga) */
  private neuralPrecargada = ''
  private neuralFallo: { voz: string; hora: number } | null = null
  private neuralListado = false

  private modo: 'reposo' | 'escuchando' = 'reposo'
  /** la última orden llegó por voz: al terminar la respuesta se escucha la réplica (conversación seguida) */
  private esperaReplica = false
  /** escuchando una posible réplica: el silencio o lo que no se entienda vuelve a reposo sin avisar */
  private seguimiento = false
  private procesandoComando = false
  private comprobandoClave = false
  private temporizadorEscucha: ReturnType<typeof setTimeout> | undefined
  /** se incrementa al activar/detener: invalida transcripciones en vuelo */
  private generacion = 0
  private ignorarHasta = 0

  private nivelMic = 0
  private raf = 0
  /** ruido llegado mientras se espera una orden (se reinicia al activar) */
  private ruidoEscuchando = 0
  /** trozos de ruido que no se transcribieron en reposo (resumen periódico en el Registro) */
  private ruido = { extraDb: 0, ajustado: Date.now() }
  private descartes = { n: 0, desde: 0 }

  constructor(private readonly nivelRef: MutableRefObject<number>) {
    this.suscribirHuella()
  }

  private suscribirHuella(): void {
    this.quitarHuella ??= this.huellaGestor.suscribir(() => this.actualizar({ huella: this.huellaGestor.estado }))
  }

  /* ───────────── suscripción (useSyncExternalStore) ───────────── */

  suscribir = (cb: () => void): (() => void) => {
    this.oyentes.add(cb)
    return () => this.oyentes.delete(cb)
  }

  instantanea = (): InstantaneaVoz => this.snap

  private actualizar(parcial: Partial<InstantaneaVoz>): void {
    let cambia = false
    for (const k of Object.keys(parcial) as (keyof InstantaneaVoz)[]) {
      if (this.snap[k] !== parcial[k]) cambia = true
    }
    if (!cambia) return
    this.snap = { ...this.snap, ...parcial }
    this.oyentes.forEach((cb) => cb())
  }

  private recalcularEstado(): void {
    let estado: EstadoVoz
    if (!this.habilitado || (!this.mic?.abierto && !this.micAbriendo)) estado = 'inactivo'
    else if (this.procesandoComando) estado = 'procesando'
    else if (this.modo === 'escuchando') estado = 'escuchando'
    else if (this.micAbriendo || this.cargandoModelo) estado = 'cargando'
    else estado = 'reposo'
    this.actualizar({ estado })
  }

  private ponerError(e: unknown): void {
    const texto = typeof e === 'string' ? e : mensaje(e)
    console.warn('[zenpas/voz]', texto)
    this.actualizar({ error: texto })
  }

  /* ───────────── configuración y ciclo de vida ───────────── */

  private get locutor(): Locutor {
    this.locutorInterno ??= new Locutor({
      sintetizarNube: (t) => {
        const z = api()
        if (!z) return Promise.reject(new Error('La voz en la nube no está disponible fuera de la aplicación.'))
        return z.voice.synthesizeCloud(t)
      },
      contexto: () => this.contextoSalida(),
      neural: {
        disponibilidad: async (id) => {
          const n = this.neural
          const voz = resolverVozNeural(id)
          if (n.modeloCargado === voz.modelo) return 'lista'
          const voces = this.neuralListado ? n.voces : await n.refrescar()
          this.neuralListado = true
          return voces.find((v) => v.id === voz.id)?.descargada ? 'descargada' : 'no-descargada'
        },
        preparar: (id) => this.precargarNeural(id),
        sintetizar: (id, texto, escala) => this.neural.sintetizar(id, texto, escala),
        cancelar: () => this.neuralInterno?.cancelar()
      },
      onHablando: (h) => this.alCambiarHabla(h),
      onVoces: (voces) => this.actualizar({ voces }),
      onError: (m) => this.ponerError(m)
    })
    return this.locutorInterno
  }

  configurar(ajustes: VoiceSettings, habilitado: boolean, onTranscripcion: (t: string) => void, onRechazo?: (similitud: number) => void): void {
    this.onTranscripcion = onTranscripcion
    this.onRechazo = onRechazo
    this.ajustes = ajustes
    this.suscribirHuella()
    this.locutor.configurar(ajustes)
    this.vad.setSensibilidad(Math.max(ajustes.vadSensitivity, this.sensibilidadAuto))
    this.iniciarBucleNivel()
    // antes de leer los ajustes guardados llegan los predeterminados (neural-local): precargar ahí
    // descargaba la voz neural aunque el usuario usara la del sistema o la nube. Se espera a `habilitado`
    // (ajustes cargados y bienvenida terminada; la bienvenida descarga la voz por su cuenta).
    if (ajustes.ttsEngine === 'neural-local' && habilitado) this.precargarNeural(ajustes.neuralVoice)
    else this.listarNeuralesMasTarde()

    if (habilitado !== this.habilitado) {
      this.habilitado = habilitado
      if (habilitado) {
        this.escucharDispositivos()
        void this.abrirMic()
      } else {
        this.cerrarMic()
        this.detener()
      }
    }
    if (habilitado) this.prepararModelo()
    this.prepararHuella()
    this.recalcularEstado()
  }

  /** Con la verificación activa: lee la huella y, si hay, precarga el modelo en segundo plano. */
  private prepararHuella(): void {
    if (!this.ajustes?.speakerVerification?.enabled || !this.habilitado) return
    void this.huellaGestor.inicializar().then(() => {
      if (this.huellaGestor.registrada && this.ajustes?.speakerVerification?.enabled && typeof Worker !== 'undefined') this.huellaGestor.prepararModelo()
    })
  }

  /** Libera todo. El motor puede volver a usarse llamando a configurar() (React StrictMode). */
  destruir(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.habilitado = false
    this.detener()
    this.cerrarMic()
    this.mic = null
    this.quitarDeviceChange?.()
    this.quitarDeviceChange = null
    this.whisper?.destruir()
    this.whisper = null
    this.modeloPedido = ''
    this.cargandoModelo = false
    this.locutorInterno?.destruir()
    this.locutorInterno = null
    this.neuralInterno?.destruir()
    this.neuralInterno = null
    this.neuralPrecargada = ''
    this.neuralListado = false
    clearTimeout(this.temporizadorListado)
    this.temporizadorListado = undefined
    this.captura?.rechazar(new Error('La voz se detuvo.'))
    this.captura = null
    this.audioActivacion = null
    clearTimeout(this.temporizadorRechazo)
    this.huellaGestor.destruir()
    this.quitarHuella?.()
    this.quitarHuella = null
    void this.ctxSalida?.close().catch(() => undefined)
    this.ctxSalida = null
    this.nivelRef.current = 0
    this.actualizar({ hablando: false })
    this.recalcularEstado()
  }

  private contextoSalida(): AudioContext {
    if (!this.ctxSalida || this.ctxSalida.state === 'closed') this.ctxSalida = new AudioContext({ latencyHint: 'interactive' })
    return this.ctxSalida
  }

  private iniciarBucleNivel(): void {
    if (this.raf || typeof requestAnimationFrame === 'undefined') return
    const paso = (): void => {
      const t = performance.now()
      const objetivo = this.locutorInterno?.hablando
        ? this.locutorInterno.nivel(t)
        : this.mic?.abierto
          ? this.nivelMic
          : 0
      this.nivelRef.current = suavizar(this.nivelRef.current, objetivo)
      this.raf = requestAnimationFrame(paso)
    }
    this.raf = requestAnimationFrame(paso)
  }

  /* ───────────── voz neural (Piper) ───────────── */

  private temporizadorListado: ReturnType<typeof setTimeout> | undefined

  private get neural(): ClienteVozNeural {
    this.neuralInterno ??= new ClienteVozNeural({
      onCarga: (p) => this.actualizar({ cargaVozNeural: p }),
      onVoces: (vocesNeurales) => this.actualizar({ vocesNeurales })
    })
    return this.neuralInterno
  }

  /** Con otro motor activo, el estado de descarga se consulta sin prisa (para Ajustes). */
  private listarNeuralesMasTarde(): void {
    if (this.neuralListado || this.temporizadorListado || typeof Worker === 'undefined') return
    this.temporizadorListado = setTimeout(() => {
      this.temporizadorListado = undefined
      this.neural
        .refrescar()
        .then(() => (this.neuralListado = true))
        .catch((e) => console.warn('[zenpas/voz] No se pudo consultar las voces neurales:', mensaje(e)))
    }, 2000)
  }

  /**
   * Descarga (si hace falta) y carga la voz neural para que la primera respuesta suene sin
   * espera. Tras un fallo no se reintenta en bucle: se espera un minuto o a otra voz.
   */
  private precargarNeural(id: string): void {
    if (typeof Worker === 'undefined') return
    const voz = resolverVozNeural(id)
    if (this.neuralPrecargada === voz.id) return
    const f = this.neuralFallo
    if (f && f.voz === voz.id && Date.now() - f.hora < REINTENTO_NEURAL_MS) return
    if (id && !buscarVozNeural(id)) this.ponerError(`La voz neural «${id}» no existe; se usa ${voz.nombre} (${voz.acento}).`)
    this.neuralPrecargada = voz.id
    this.neural
      .cargar(voz.id)
      .then(() => {
        this.neuralListado = true
        this.neuralFallo = null
        if (this.snap.error?.startsWith('No se pudo preparar la voz neural')) this.actualizar({ error: undefined })
      })
      .catch((e) => {
        if (this.neuralPrecargada === voz.id) this.neuralPrecargada = ''
        this.neuralFallo = { voz: voz.id, hora: Date.now() }
        this.actualizar({ cargaVozNeural: 0 })
        this.ponerError(`No se pudo preparar la voz neural: ${conPunto(mensaje(e))} Mientras tanto se usa la voz del sistema.`)
      })
  }

  /** Descarga una voz neural para usarla sin conexión. */
  async descargarVozNeural(id: string): Promise<void> {
    try {
      await this.neural.descargar(id)
      this.neuralListado = true
    } catch (e) {
      this.actualizar({ cargaVozNeural: 0 })
      this.ponerError(`No se pudo descargar la voz neural: ${mensaje(e)}`)
      throw e
    }
  }

  /** Borra una voz neural descargada. */
  async borrarVozNeural(id: string): Promise<void> {
    try {
      await this.neural.borrar(id)
      if (resolverVozNeural(id).id === this.neuralPrecargada) this.neuralPrecargada = ''
    } catch (e) {
      this.ponerError(`No se pudo borrar la voz neural: ${mensaje(e)}`)
      throw e
    }
  }

  /* ───────────── micrófono ───────────── */

  private async abrirMic(): Promise<void> {
    if (!this.habilitado || this.micAbriendo || this.mic?.abierto) return
    this.mic ??= new Microfono({
      onAudio: (b) => this.alRecibirAudio(b),
      onPerdido: (m) => {
        this.ponerError(m)
        this.vad.reiniciar()
        this.recalcularEstado()
        this.programarReintentoMic()
      }
    })
    this.micAbriendo = true
    this.recalcularEstado()
    try {
      await this.mic.abrir()
      if (!this.habilitado) {
        this.mic.cerrar()
        return
      }
      this.reintentosMic = 0
      this.diagAudio = { bloques: 0, suma: 0, pico: 0, hecho: false }
      this.vad.reiniciar()
      if (this.snap.error && /micr[oó]fono|captura de audio/i.test(this.snap.error)) this.actualizar({ error: undefined })
    } catch (e) {
      this.ponerError(e)
      this.programarReintentoMic()
    } finally {
      this.micAbriendo = false
      this.recalcularEstado()
    }
  }

  private programarReintentoMic(): void {
    clearTimeout(this.temporizadorMic)
    if (!this.habilitado) return
    // 2 s, 4 s, 8 s... hasta 60 s
    const espera = Math.min(60_000, 2000 * 2 ** this.reintentosMic++)
    this.temporizadorMic = setTimeout(() => void this.abrirMic(), espera)
  }

  private cerrarMic(): void {
    clearTimeout(this.temporizadorMic)
    this.mic?.destruir()
    this.micAbriendo = false
    this.vad.reiniciar()
    this.nivelMic = 0
  }

  private escucharDispositivos(): void {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (this.quitarDeviceChange || !md?.addEventListener) return
    const alCambiar = (): void => {
      if (this.habilitado && !this.mic?.abierto && !this.micAbriendo) {
        this.reintentosMic = 0
        void this.abrirMic()
      }
    }
    md.addEventListener('devicechange', alCambiar)
    this.quitarDeviceChange = () => md.removeEventListener('devicechange', alCambiar)
  }

  /* ───────────── whisper local ───────────── */

  private necesitaWhisperLocal(): boolean {
    const a = this.ajustes
    return Boolean(a && (a.sttEngine === 'whisper-local' || a.wakeWordEnabled))
  }

  private prepararModelo(forzar = false): void {
    const a = this.ajustes
    if (!a || (!forzar && !this.necesitaWhisperLocal())) return
    if (!forzar && a.whisperModel === this.modeloFallido && Date.now() - this.ultimoFalloCarga < REINTENTO_CARGA_MS) return
    if (this.modeloPedido === a.whisperModel && this.whisper) return
    this.modeloPedido = a.whisperModel
    this.whisper ??= new ClienteWhisper({
      onProgreso: (p) => this.actualizar({ cargaModelo: p }),
      onListo: (dispositivo) => {
        console.info(`[zenpas/voz] Whisper listo en ${dispositivo}`)
      },
      onErrorCarga: (m) => {
        this.cargandoModelo = false
        this.modeloPedido = '' // permitir reintentar en la próxima configuración/uso
        this.ultimoFalloCarga = Date.now()
        this.modeloFallido = this.ajustes?.whisperModel ?? ''
        this.ponerError(m)
        this.recalcularEstado()
      }
    })
    this.cargandoModelo = true
    this.actualizar({ cargaModelo: 0 })
    this.recalcularEstado()
    const modelo = a.whisperModel
    this.whisper
      .cargar(modelo)
      .then(() => {
        if (this.modeloPedido !== modelo) return
        this.cargandoModelo = false
        if (this.snap.error?.startsWith('No se pudo cargar el modelo')) this.actualizar({ error: undefined })
        this.recalcularEstado()
      })
      .catch(() => undefined /* notificado por onErrorCarga */)
  }

  /** último aviso en el Registro sobre voz lejana (para no repetirlo en cada frase) */
  private avisoLejos = 0

  /** sensibilidad aprendida de cómo suena «Zenpas» desde donde hablas (0 = aún nada) */
  private sensibilidadAuto = 0

  /**
   * Calibración automática: cada vez que dices «Zenpas» se mide cómo llega tu voz desde donde
   * estás y, si llega más baja de lo que el ajuste espera (hablas lejos), se sube la sensibilidad
   * para la orden que sigue. Nunca baja de lo que eligió el usuario en Ajustes › Voz.
   */
  private autocalibrar(audio: Float32Array): void {
    const a = this.ajustes
    if (!a) return
    const { vozDb } = medirNivel(audio)
    const pisoDb = this.vad.pisoRuidoDb
    if (!Number.isFinite(vozDb) || vozDb - pisoDb < 6) return
    const s = Math.min(0.9, sensibilidadPara(vozDb, pisoDb))
    const antes = Math.max(a.vadSensitivity, this.sensibilidadAuto)
    this.sensibilidadAuto = s
    const ahora = Math.max(a.vadSensitivity, s)
    this.vad.setSensibilidad(ahora)
    if (Math.abs(ahora - antes) >= 0.05)
      console.info(`[zenpas/voz] Micrófono autocalibrado con tu «Zenpas»: voz ${vozDb.toFixed(0)} dB, fondo ${pisoDb.toFixed(0)} dB → sensibilidad ${Math.round(ahora * 100)} %`)
  }

  /** Sube el nivel de la voz baja (lejos del micrófono) antes de transcribirla. */
  private nivelar(audio: Float32Array): Float32Array {
    const r = nivelarVoz(audio)
    if (r.gananciaDb >= 6 && performance.now() - this.avisoLejos > 60_000) {
      this.avisoLejos = performance.now()
      console.info(
        `[zenpas/voz] Voz baja o lejana (${r.nivel.vozDb.toFixed(0)} dB, fondo ${r.nivel.fondoDb.toFixed(0)} dB): la subo ${r.gananciaDb.toFixed(0)} dB antes de transcribir`
      )
    }
    return r.audio
  }

  /**
   * Calibra el micrófono: mide el ruido de fondo (el que ya vigila el detector) y una frase dicha
   * desde donde la persona suele hablar, y devuelve la sensibilidad que la detecta con holgura.
   */
  async calibrarMicrofono(opciones: { signal?: AbortSignal } = {}): Promise<{ pisoDb: number; vozDb: number; sensibilidad: number }> {
    const audio = await this.grabarFrase({ signal: opciones.signal, maxMs: 8_000 })
    const pisoDb = this.vad.pisoRuidoDb
    const { vozDb } = medirNivel(audio)
    if (vozDb - pisoDb < 4) throw new Error('Tu voz apenas se distingue del ruido de fondo. Acércate un poco o baja el ruido y vuelve a intentarlo.')
    const sensibilidad = sensibilidadPara(vozDb, pisoDb)
    console.info(`[zenpas/voz] Micrófono calibrado: voz ${vozDb.toFixed(0)} dB, fondo ${pisoDb.toFixed(0)} dB → sensibilidad ${Math.round(sensibilidad * 100)} %`)
    return { pisoDb, vozDb, sensibilidad }
  }

  private async transcribirLocal(audioBruto: Float32Array, maxTokens?: number): Promise<string> {
    const audio = this.nivelar(audioBruto)
    const a = this.ajustes
    if (!a) throw new Error('La voz no está configurada.')
    if (!this.whisper || this.modeloPedido !== a.whisperModel) {
      // tras un fallo de carga, esperar antes de reintentar (evita descargas en bucle)
      if (Date.now() - this.ultimoFalloCarga < REINTENTO_CARGA_MS && this.snap.error) throw new Error(this.snap.error)
      this.prepararModelo(true)
    }
    if (!this.cargandoModelo) {
      await this.whisper!.cargar(a.whisperModel)
      return this.whisper!.transcribir(audio, a.language, maxTokens)
    }
    // el modelo aún se está preparando: se espera, pero no para siempre
    const t0 = performance.now()
    let espera: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        this.whisper!.cargar(a.whisperModel),
        new Promise<never>((_, rechazar) => {
          espera = setTimeout(() => {
            const p = this.snap.cargaModelo
            rechazar(
              new Error(
                p !== undefined && p < 1
                  ? `El modelo de voz aún se está descargando (${Math.round(p * 100)} %). Espera a que termine y vuelve a hablar.`
                  : 'El modelo de voz no terminó de cargarse. Reinicia Zenpas y, si se repite, mira el Registro de eventos.'
              )
            )
          }, ESPERA_CARGA_MS)
        })
      ])
    } finally {
      clearTimeout(espera)
    }
    const espero = performance.now() - t0
    if (espero > 500) console.info(`[zenpas/voz] Esperé ${Math.round(espero)} ms a que el modelo de voz estuviera listo`)
    return this.whisper!.transcribir(audio, a.language, maxTokens)
  }

  private async transcribirComando(audio: Float32Array): Promise<string> {
    const a = this.ajustes
    if (!a) throw new Error('La voz no está configurada.')
    if (usaNube(a)) {
      const z = api()
      if (!z) throw new Error('La transcripción en la nube no está disponible fuera de la aplicación.')
      return z.voice.transcribeCloud(codificarWav(this.nivelar(audio), FRECUENCIA_STT), 'audio/wav')
    }
    return this.transcribirLocal(audio)
  }

  /** Cambia de modo y ajusta el VAD: esperando una orden los segmentos se cortan antes. */
  private ultimoCalentado = -Infinity
  /**
   * En cuanto empiezas a hablar se pide cargar el modelo del cerebro: mientras dices la orden y
   * Whisper la transcribe, el modelo ya se está cargando (si no, la respuesta espera 10-40 s).
   */
  private precalentarCerebro(): void {
    const ahora = performance.now()
    if (ahora - this.ultimoCalentado < 60_000) return
    this.ultimoCalentado = ahora
    void api()?.brain.precalentar?.().catch(() => undefined)
  }

  private fijarModo(modo: 'reposo' | 'escuchando'): void {
    if (modo === 'escuchando') this.precalentarCerebro()
    // con música sonando, bajarla mientras escucha la orden (como Alexa): se oye mejor y se detecta el final
    if (modo !== this.modo && (modo === 'reposo' || this.ajustes?.duckMedia !== false)) {
      try {
        api()?.system.atenuarMedios?.(modo === 'escuchando')
      } catch {
        /* sin puente (pruebas) */
      }
    }
    this.modo = modo
    this.vad.setMaxSegmentoMs(modo === 'escuchando' ? MAX_SEGMENTO_ORDEN_MS : MAX_SEGMENTO_REPOSO_MS)
  }

  /* ───────────── audio entrante ───────────── */

  private alRecibirAudio(bloque: Float32Array): void {
    this.nivelMic = nivelDesdeRms(rmsDe(bloque))
    this.diagnosticoAudio(bloque)
    if (!this.ajustes || performance.now() < this.ignorarHasta) return
    this.vad.setMargenExtra(this.locutorInterno?.hablando ? MARGEN_HABLANDO_DB : 0)
    for (const ev of this.vad.procesar(bloque)) this.alEventoVad(ev)
  }

  /** Deja en el Registro, una vez por apertura, si llega audio y con qué volumen (saber si «oye»). */
  private diagnosticoAudio(bloque: Float32Array): void {
    const d = this.diagAudio
    if (d.hecho) return
    d.bloques++
    d.suma += rmsDe(bloque) ** 2
    d.pico = Math.max(d.pico, rmsDe(bloque))
    if (d.bloques === 250) {
      // 250 bloques de 20 ms = 5 s
      d.hecho = true
      const db = (x: number): string => (x > 0 ? (20 * Math.log10(x)).toFixed(0) : '-∞')
      const medio = Math.sqrt(d.suma / d.bloques)
      console.info(`[zenpas/voz] Audio del micrófono llegando: nivel medio ${db(medio)} dB, pico ${db(d.pico)} dB (5 s)`)
      if (d.pico < 0.003) console.warn('[zenpas/voz] El micrófono entrega silencio casi total: ¿está silenciado o es otro dispositivo de entrada?')
      const piso = this.vad.pisoRuidoDb
      console.info(`[zenpas/voz] Ruido de fondo estimado: ${piso.toFixed(0)} dB`)
      if (piso > RUIDO_ALTO_DB) {
        console.warn(
          `[zenpas/voz] Hay mucho ruido de fondo (${piso.toFixed(0)} dB): la palabra de activación puede fallar. Prueba con un audífono con micrófono o usa el botón del micrófono.`,
        )
      }
    }
  }

  private alEventoVad(ev: EventoVad): void {
    if (ev.tipo === 'inicio') {
      console.info(`[zenpas/voz] Empieza voz (modo ${this.modo})`)
      this.precalentarCerebro()
      if (this.modo === 'escuchando') clearTimeout(this.temporizadorEscucha)
      return
    }
    if (ev.tipo === 'fin') void this.alSegmento(ev.audio, ev.duracionMs)
  }

  private async alSegmento(audio: Float32Array, duracionMs: number): Promise<void> {
    const a = this.ajustes
    if (!a) return
    // queda en el Registro: ayuda a saber si el micrófono capta la voz
    console.info(`[zenpas/voz] Voz detectada (${(duracionMs / 1000).toFixed(1)} s, modo ${this.modo})`)
    if (this.captura) return this.captura.resolver(audio)
    this.audioFrase = audio
    try {
      if (this.locutorInterno?.hablando) return await this.comprobarInterrupcion(audio, duracionMs)
      if (this.modo === 'escuchando') {
        // un golpe o un roce esperando la orden: no se transcribe ni se cancela, se sigue escuchando
        // en una réplica se exige lo mismo que en reposo (que no se cuele el eco de la propia voz)
        if (!this.pareceVoz(audio, 0, audio.length, this.seguimiento)) {
          if (this.seguimiento) {
            // ruido o eco esperando la réplica: se termina la espera en silencio
            this.detener()
            return
          }
          if (this.seguirEscuchandoTrasRuido('sin voz')) return
        }
        return await this.procesarComando(audio)
      }
      if (a.wakeWordEnabled) await this.comprobarPalabra(audio)
    } catch (e) {
      this.ponerError(e)
    }
  }

  /** Mientras habla el asistente: solo la palabra de activación (estricta) lo interrumpe. */
  private async comprobarInterrupcion(audio: Float32Array, duracionMs: number): Promise<void> {
    const a = this.ajustes!
    if (!a.wakeWordEnabled || duracionMs > MAX_COMPROBACION_MS || this.comprobandoClave) return
    if (!this.pareceVoz(audio)) return this.contarDescarte()
    this.comprobandoClave = true
    try {
      const texto = await this.transcribirLocal(audio, MAX_TOKENS_CLAVE)
      if (!this.locutorInterno?.hablando) return
      const d = decidirFrase(texto, { contexto: 'hablando', palabras: a.wakeWords, palabraActivacion: true })
      if (d.accion !== 'interrumpir') return
      // la palabra sola basta para callar (no se verifica); el comando que la acompaña sí
      this.locutorInterno.callar()
      if (d.texto) {
        const gen = this.generacion
        if ((await this.aprobarHablante(this.iniciarVerificacion(audio), d.texto)) && gen === this.generacion) this.entregar(d.texto)
      } else {
        this.audioActivacion = { audio, ts: Date.now() }
        this.autocalibrar(audio)
        this.activar()
      }
    } finally {
      this.comprobandoClave = false
    }
  }

  /**
   * En reposo: busca la palabra de activación. En una frase corta basta con transcribirla; en
   * una larga (habitual con ruido de fondo) se miran ventanas que empiezan en el comienzo y donde
   * la energía sube con claridad, y se para en la primera que trae la palabra.
   */
  private async comprobarPalabra(audioCompleto: Float32Array): Promise<void> {
    const a = this.ajustes!
    if (this.comprobandoClave) return // no acumular trabajo con ruido de fondo continuo
    this.comprobandoClave = true
    const gen = this.generacion
    let decision: DecisionFrase = { accion: 'ignorar' }
    let audio = audioCompleto
    const max = (MAX_COMPROBACION_MS / 1000) * FRECUENCIA_STT
    try {
      const comienzos = comienzosVentanas(audioCompleto, {
        frecuencia: FRECUENCIA_STT,
        ventanaMs: MAX_COMPROBACION_MS,
        max: MAX_VENTANAS_CLAVE,
      })
      for (const comienzo of comienzos) {
        // ahorro de CPU: Whisper cuesta lo mismo con 1 s que con 30 s; el ruido no se transcribe
        if (!this.pareceVoz(audioCompleto, comienzo, Math.min(audioCompleto.length, comienzo + max), true)) {
          this.contarDescarte()
          continue
        }
        const resto = audioCompleto.subarray(comienzo)
        const texto = await this.transcribirLocal(resto.length > max ? resto.slice(0, max) : resto.slice(), MAX_TOKENS_CLAVE)
        if (gen !== this.generacion || this.modo !== 'reposo' || this.procesandoComando) return
        decision = decidirFrase(texto, { contexto: 'reposo', palabras: a.wakeWords, palabraActivacion: true })
        if (texto.trim()) {
          // queda en el Registro y en Ajustes > Voz: así se ve qué entiende Whisper cuando dices la palabra
          this.actualizar({ ultimaFrase: { texto: texto.trim().slice(0, 120), accion: decision.accion, ts: Date.now() } })
          if (comienzos.length === 1) console.info(`[zenpas/voz] En reposo oí: «${texto.trim().slice(0, 80)}» → ${decision.accion}`)
        }
        if (comienzos.length > 1) {
          console.info(`[zenpas/voz] Ventana desde ${(comienzo / FRECUENCIA_STT).toFixed(1)} s: «${texto.trim().slice(0, 60)}» → ${decision.accion}`)
        }
        if (decision.accion !== 'ignorar') {
          this.ruido.extraDb = 0
          audio = comienzo > 0 ? audioCompleto.slice(comienzo) : audioCompleto
          this.autocalibrar(audio)
          break
        }
        if (texto.trim()) this.ruidoTranscritoEnVano()
      }
    } finally {
      this.comprobandoClave = false
    }
    // si mientras tanto se activó/detuvo a mano, se descarta
    if (gen !== this.generacion || this.modo !== 'reposo' || this.procesandoComando) return
    if (decision.accion === 'ignorar' || decision.accion === 'interrumpir') return
    const recortado = audio.length > max

    if (recortado || (decision.accion === 'comando' && usaNube(a))) {
      // la frase sigue tras los 3 s (o se quiere la calidad del motor en la nube): transcribir entera
      return this.procesarComando(audio)
    }
    if (decision.accion === 'comando') {
      // «Zenpas, abre Spotify» en una sola frase: la transcripción ya está hecha, así que aquí la
      // verificación va después (no se lanza para cada frase ambiente: solo si hay comando)
      if ((await this.aprobarHablante(this.iniciarVerificacion(audio), decision.texto)) && gen === this.generacion) this.entregar(decision.texto)
      return
    }
    this.audioActivacion = { audio, ts: Date.now() }
    this.activar()
  }

  /** Transcribe una frase dicha en modo escucha y la entrega. */
  private async procesarComando(audio: Float32Array): Promise<void> {
    const a = this.ajustes!
    this.audioFrase = audio
    const gen = ++this.generacion
    clearTimeout(this.temporizadorEscucha)
    const eraSeguimiento = this.seguimiento
    this.fijarModo('reposo')
    this.seguimiento = eraSeguimiento
    this.procesandoComando = true
    this.recalcularEstado()
    // quién habla y qué dice, a la vez: la verificación no suma latencia a la transcripción
    console.info(`[zenpas/voz] Transcribiendo ${(audio.length / FRECUENCIA_STT).toFixed(1)} s de audio`)
    const verificacion = this.iniciarVerificacion(audio, true)
    try {
      const texto = await this.transcribirComando(audio)
      if (gen !== this.generacion) return
      const d = decidirFrase(texto, { contexto: 'escuchando', palabras: a.wakeWords, palabraActivacion: a.wakeWordEnabled })
      console.info(`[zenpas/voz] Transcripción: «${texto.trim().slice(0, 120)}» → ${d.accion}`)
      if (d.accion === 'comando') {
        const aprobada = await this.aprobarHablante(verificacion, d.texto)
        if (gen !== this.generacion) return
        this.procesandoComando = false
        if (aprobada) this.entregar(d.texto)
        return
      }
      this.procesandoComando = false
      if (d.accion === 'activar') {
        this.audioActivacion = { audio, ts: Date.now() }
        this.activar()
      } else if (this.seguimiento) {
        // era una posible réplica y no se entendió una orden: se vuelve a reposo sin «no te entendí»
        console.info('[zenpas/voz] La réplica no era una orden: vuelvo a reposo')
      } else if (d.accion === 'ignorar' && d.ruido && this.seguirEscuchandoTrasRuido(`«${texto.trim().slice(0, 40)}»`)) {
        // «¿Qué?», «¡Mira!»… es ruido: no se envía al cerebro y se sigue esperando la orden
      } else {
        this.sonar('cancelar')
        this.avisar(TEXTO_NO_ENTENDI)
      }
    } catch (e) {
      if (gen === this.generacion) {
        this.ponerError(e)
        this.sonar('cancelar')
      }
    } finally {
      if (gen === this.generacion) {
        this.procesandoComando = false
        this.recalcularEstado()
      }
      this.seguimiento = false
    }
  }

  /* ───────────── filtro de ruido ───────────── */

  /** ¿Hay voz sonora suficiente en audio[desde..hasta) para que merezca pasar por Whisper? */
  private pareceVoz(audio: Float32Array, desde = 0, hasta = audio.length, enReposo = false): boolean {
    const a = analizarSegmento(audio, { frecuencia: FRECUENCIA_STT, pisoDb: this.vad.pisoRuidoDb }, desde, hasta)
    if (!mereceTranscribir(a)) return false
    // en reposo, con ruido que suena a voz (tele, gente hablando), se exige más volumen cuanto más
    // ruido se ha transcrito en vano: la palabra se dice hacia el micrófono, el fondo queda más bajo
    return !enReposo || a.picoSobrePisoDb >= PICO_MIN_REPOSO_DB + this.exigenciaRuido()
  }

  /** dB extra exigidos en reposo; baja 2 dB por minuto sin falsas transcripciones */
  private exigenciaRuido(): number {
    const ahora = Date.now()
    const minutos = Math.floor((ahora - this.ruido.ajustado) / 60_000)
    if (minutos > 0) {
      this.ruido.extraDb = Math.max(0, this.ruido.extraDb - 2 * minutos)
      this.ruido.ajustado += minutos * 60_000
    }
    return this.ruido.extraDb
  }

  /** Whisper transcribió algo en reposo que no era la palabra: se sube un poco la exigencia. */
  private ruidoTranscritoEnVano(): void {
    const antes = this.exigenciaRuido()
    this.ruido.extraDb = Math.min(MAX_EXTRA_RUIDO_DB, antes + 2)
    this.ruido.ajustado = Date.now()
    if (this.ruido.extraDb !== antes && this.ruido.extraDb % 6 === 0) {
      console.info(`[zenpas/voz] Mucho ruido con voz de fondo: en reposo exijo ${PICO_MIN_REPOSO_DB + this.ruido.extraDb} dB sobre el piso`)
    }
  }

  /** Cuenta un trozo de ruido no transcrito y, como mucho una vez por minuto, lo resume en el Registro. */
  private contarDescarte(): void {
    const ahora = Date.now()
    if (!this.descartes.n) this.descartes.desde = ahora
    this.descartes.n++
    if (ahora - this.descartes.desde >= RESUMEN_DESCARTES_MS) {
      console.info(
        `[zenpas/voz] Ruido sin voz descartado sin transcribir: ${this.descartes.n} trozos en ${Math.round((ahora - this.descartes.desde) / 1000)} s (piso ${this.vad.pisoRuidoDb.toFixed(0)} dB)`
      )
      this.descartes = { n: 0, desde: ahora }
    }
  }

  /**
   * Esperando una orden llegó ruido: se sigue escuchando (sin pitidos) si no ha pasado ya
   * demasiadas veces. Devuelve false si hay que cancelar la escucha como siempre.
   */
  private seguirEscuchandoTrasRuido(que: string): boolean {
    if (this.ruidoEscuchando >= MAX_RUIDO_ESCUCHANDO || !this.habilitado) return false
    this.ruidoEscuchando++
    console.info(`[zenpas/voz] Ruido esperando la orden (${que}): no se envía y sigo escuchando`)
    this.procesandoComando = false
    this.fijarModo('escuchando')
    this.programarEsperaEscucha()
    this.recalcularEstado()
    return true
  }

  /* ───────────── reconocimiento del hablante ───────────── */

  /**
   * Lanza la verificación del hablante de un comando (null si está desactivada). Con
   * `conActivacion`, un comando de menos de 1 s se verifica unido al audio de la activación.
   * La promesa nunca se rechaza.
   */
  private iniciarVerificacion(audio: Float32Array, conActivacion = false): Promise<ResultadoVerificacion> | null {
    const sv = this.ajustes?.speakerVerification
    if (!sv?.enabled) return null
    let muestra = audio
    if (conActivacion) {
      const act = this.audioActivacion
      this.audioActivacion = null
      const vigente = act && Date.now() - act.ts < VIGENCIA_ACTIVACION_MS ? act.audio : null
      muestra = audioParaVerificar(audio, vigente, FRECUENCIA_STT).audio
    }
    return this.huellaGestor.verificar(muestra, sv).catch((e): ResultadoVerificacion => {
      // no debería pasar (verificar no lanza), pero por si acaso: misma política fail-open/closed
      const cerrada = this.huellaGestor.estado.noObedecerSiFalla
      console.warn('[zenpas/huella] Error inesperado al verificar la voz:', mensaje(e))
      return { tipo: 'fallo', motivo: mensaje(e), aceptada: !cerrada, ts: Date.now() }
    })
  }

  /** Espera la verificación (si la hay) y decide. Si se rechaza, avisa y devuelve false. */
  private async aprobarHablante(verificacion: Promise<ResultadoVerificacion> | null, orden = ''): Promise<boolean> {
    if (!verificacion) return true
    const r = await verificacion
    if (r.tipo === 'omitida') return true
    if (r.tipo === 'verificada') this.actualizar({ ultimaVerificacion: { similitud: r.similitud, aceptada: r.aceptada, ts: r.ts } })
    if (r.aceptada) {
      if (this.snap.error === TEXTO_RECHAZO || this.snap.error?.startsWith('No pude comprobar tu voz')) this.actualizar({ error: undefined })
      return true
    }
    const similitud = r.tipo === 'verificada' ? r.similitud : Number.NaN
    const sim = Number.isFinite(similitud) ? similitud.toFixed(2) : 'sin dato'
    // con música alta la huella baja aunque hable el dueño: pausar o bajar el volumen no hace daño
    if (orden && esOrdenInofensiva(orden)) {
      console.info(`[zenpas/huella] Voz no reconocida (similitud ${sim}), pero «${orden.slice(0, 60)}» es inofensiva: la acepto`)
      return true
    }
    console.info(`[zenpas/huella] Orden rechazada: no reconocí la voz (similitud ${sim})${orden ? ` en «${orden.slice(0, 60)}»` : ''}`)
    this.sonarRechazo()
    const texto = r.tipo === 'verificada' ? TEXTO_RECHAZO : 'No pude comprobar tu voz y está activado «Si falla la verificación, no obedecer».'
    this.actualizar({ error: texto })
    clearTimeout(this.temporizadorRechazo)
    this.temporizadorRechazo = setTimeout(() => {
      if (this.snap.error === texto) this.actualizar({ error: undefined })
    }, AVISO_RECHAZO_MS)
    try {
      this.onRechazo?.(similitud)
    } catch (e) {
      console.error('[zenpas/voz] onRechazo lanzó un error', e)
    }
    return false
  }

  /** Aviso breve en la interfaz que desaparece solo. */
  private avisar(texto: string): void {
    this.actualizar({ error: texto })
    clearTimeout(this.temporizadorRechazo)
    this.temporizadorRechazo = setTimeout(() => {
      if (this.snap.error === texto) this.actualizar({ error: undefined })
    }, AVISO_RECHAZO_MS)
  }

  private sonarRechazo(): void {
    if (!this.vad.enVoz) {
      this.vad.reiniciar()
      this.ignorarHasta = Math.max(this.ignorarHasta, performance.now() + DURACION_RECHAZO_MS + 120)
    }
    try {
      void reproducirRechazo(this.contextoSalida())
    } catch {
      /* sin salida de audio */
    }
  }

  /**
   * Graba una frase (hasta el silencio final que detecta el VAD) para el registro o la prueba de
   * la huella. Mientras tanto la voz no se interpreta como órdenes.
   */
  grabarFrase(opciones: { signal?: AbortSignal; maxMs?: number } = {}): Promise<Float32Array> {
    if (!this.habilitado) return Promise.reject(new Error('El micrófono está desactivado. Actívalo para registrar tu voz.'))
    this.captura?.rechazar(new Error('Grabación sustituida por otra.'))
    if (this.locutorInterno?.hablando) this.locutorInterno.callar()
    if (this.modo === 'escuchando') this.detener()
    this.mic?.reanudar()
    if (!this.mic?.abierto && !this.micAbriendo) void this.abrirMic()
    return new Promise<Float32Array>((resolver, rechazar) => {
      let temporizador: ReturnType<typeof setTimeout> | undefined
      const fin = (): void => {
        clearTimeout(temporizador)
        opciones.signal?.removeEventListener('abort', abortar)
        if (this.captura === captura) this.captura = null
      }
      const captura = {
        resolver: (a: Float32Array) => {
          fin()
          resolver(a)
        },
        rechazar: (e: Error) => {
          fin()
          rechazar(e)
        }
      }
      const abortar = (): void => captura.rechazar(new DOMException('Grabación cancelada.', 'AbortError') as unknown as Error)
      if (opciones.signal?.aborted) return abortar()
      opciones.signal?.addEventListener('abort', abortar)
      temporizador = setTimeout(() => {
        const ev = this.vad.forzarFin()
        if (ev?.tipo === 'fin') captura.resolver(ev.audio)
        else captura.rechazar(new Error('No te oí. Comprueba el micrófono y vuelve a intentarlo.'))
      }, opciones.maxMs ?? MAX_FRASE_MS)
      this.captura = captura
    })
  }

  private entregar(oido: string): void {
    // «Bousa Iron Man» → «pausa iron man», «Mini Misa» → «minimizate»… (Whisper con música de fondo)
    const texto = corregirOrdenOida(oido)
    if (texto !== oido) console.info(`[zenpas/voz] Corregido «${oido.slice(0, 60)}» → «${texto.slice(0, 60)}»`)
    console.info(`[zenpas/voz] Orden enviada al cerebro: «${texto.slice(0, 120)}»`)
    this.esperaReplica = this.ajustes?.followUp !== false
    this.decidirSusurro()
    if (this.snap.error) this.actualizar({ error: undefined })
    try {
      this.onTranscripcion(texto)
    } catch (e) {
      console.error('[zenpas/voz] onTranscripcion lanzó un error', e)
    }
  }

  /** si la orden llegó susurrada, la respuesta se dice en voz baja (como haría una persona) */
  private decidirSusurro(): void {
    const audio = this.audioFrase
    this.audioFrase = null
    const locutor = this.locutorInterno
    if (!locutor) return
    if (!audio || this.ajustes?.whisperReply === false) {
      locutor.susurro = false
      return
    }
    const r = analizarSusurro(audio, this.habitualDb)
    if (!r.susurro) this.habitualDb = actualizarHabitual(this.habitualDb, r.nivelDb)
    if (r.susurro !== locutor.susurro)
      console.info(`[zenpas/voz] ${r.susurro ? 'Me hablaste en susurro: respondo en voz baja' : 'Voz normal: respondo con volumen normal'} (nivel ${r.nivelDb.toFixed(0)} dB, cruces ${r.zcr.toFixed(2)})`)
    locutor.susurro = r.susurro
  }

  private sonar(tipo: TipoSonido): void {
    // el propio sonido no debe disparar el VAD
    if (!this.vad.enVoz) {
      this.vad.reiniciar()
      this.ignorarHasta = Math.max(this.ignorarHasta, performance.now() + duracionSonido(tipo) + 120)
    }
    try {
      void reproducirSonido(this.contextoSalida(), tipo)
    } catch {
      /* sin salida de audio */
    }
  }

  /* ───────────── voz de salida ───────────── */

  private alCambiarHabla(hablando: boolean): void {
    this.actualizar({ hablando })
    if (hablando) {
      // lo que se estuviera grabando contendría la propia voz
      if (this.modo !== 'escuchando') this.vad.reiniciar()
    } else {
      this.vad.reiniciar()
      this.ignorarHasta = performance.now() + COLA_TRAS_HABLAR_MS
      if (this.esperaReplica) {
        this.esperaReplica = false
        this.escucharReplica()
      }
    }
  }

  /** Conversación seguida: tras responder a una orden de voz, escucha unos segundos sin palabra de activación. */
  private escucharReplica(): void {
    if (!this.habilitado || this.modo === 'escuchando' || this.procesandoComando || !this.mic?.abierto) return
    console.info('[zenpas/voz] Conversación seguida: escucho la réplica unos segundos')
    this.generacion++
    this.ruidoEscuchando = 0
    this.seguimiento = true
    this.fijarModo('escuchando')
    clearTimeout(this.temporizadorEscucha)
    this.temporizadorEscucha = setTimeout(() => {
      if (this.modo !== 'escuchando' || !this.seguimiento || this.vad.enVoz) return
      this.detener()
    }, ESPERA_SEGUIMIENTO_MS + COLA_TRAS_HABLAR_MS)
    this.recalcularEstado()
  }

  hablar(texto: string): Promise<void> {
    if (!this.ajustes) return Promise.reject(new Error('La voz aún no está configurada.'))
    if (this.modo === 'escuchando') this.detener()
    return this.locutor.hablar(texto).catch((e) => {
      this.ponerError(e)
    })
  }

  /** Habla la respuesta mientras se escribe (ver Locutor.hablarEnFlujo). */
  hablarEnFlujo(preparar?: (texto: string) => string): FlujoVoz | null {
    if (!this.ajustes) return null
    if (this.modo === 'escuchando') this.detener()
    const flujo = this.locutor.hablarEnFlujo(preparar)
    flujo.terminado.catch((e) => this.ponerError(e))
    return flujo
  }

  callar(): void {
    this.locutorInterno?.callar()
  }

  /* ───────────── control manual ───────────── */

  activar(): void {
    this.seguimiento = false
    console.info(`[zenpas/voz] Escuchar (micrófono ${this.mic?.abierto ? 'abierto' : 'cerrado'}, modelo ${this.cargandoModelo ? 'cargando' : 'listo o sin pedir'})`)
    if (!this.habilitado) {
      this.ponerError('El micrófono está desactivado. Actívalo para hablar con Zenpas.')
      return
    }
    if (this.locutorInterno?.hablando) this.locutorInterno.callar()
    this.mic?.reanudar()
    if (!this.mic?.abierto && !this.micAbriendo) void this.abrirMic()
    this.prepararModelo()
    this.generacion++
    this.procesandoComando = false
    if (this.modo !== 'escuchando') {
      this.ruidoEscuchando = 0
      this.fijarModo('escuchando')
      this.sonar('activacion')
    }
    this.programarEsperaEscucha()
    this.recalcularEstado()
  }

  /** Push-to-talk: primera pulsación escucha; la segunda cierra la frase (o cancela si no hay voz). */
  alternarPulsar(): void {
    if (this.modo !== 'escuchando') {
      this.audioActivacion = null // un push-to-talk nuevo no hereda la activación de otra frase
      return this.activar()
    }
    const ev = this.vad.forzarFin()
    if (ev?.tipo === 'fin') void this.procesarComando(ev.audio)
    else {
      this.detener()
      this.sonar('cancelar')
    }
  }

  detener(): void {
    this.seguimiento = false
    this.generacion++
    this.audioActivacion = null
    clearTimeout(this.temporizadorEscucha)
    const estabaEscuchando = this.modo === 'escuchando'
    this.fijarModo('reposo')
    this.procesandoComando = false
    if (estabaEscuchando && this.vad.enVoz) this.vad.reiniciar()
    this.recalcularEstado()
  }

  private programarEsperaEscucha(): void {
    clearTimeout(this.temporizadorEscucha)
    this.temporizadorEscucha = setTimeout(() => {
      if (this.modo !== 'escuchando') return
      if (this.vad.enVoz) return // el VAD cerrará la frase
      const silencioso = this.seguimiento
      this.detener()
      if (!silencioso) this.sonar('cancelar')
    }, ESPERA_ESCUCHA_MS)
  }
}
