/**
 * Voz de salida (TTS).
 *  - 'sistema': speechSynthesis (en Windows: voces SAPI y "Online (Natural)" de Microsoft).
 *    Se encolan todas las oraciones a la vez para que suene sin huecos y empiece enseguida.
 *    Como no hay acceso al audio, el nivel se simula con eventos `boundary`.
 *  - 'neural-local': Piper en un Web Worker (vozNeural.ts). Se trocea por oraciones, se
 *    sintetiza la siguiente mientras suena la actual y se reproduce con WebAudio a través de
 *    un procesado sutil (procesadoJarvis.ts) y un AnalyserNode. Si la voz aún no está
 *    descargada se habla con la del sistema mientras se descarga; si falla, también.
 *  - 'openai' / 'elevenlabs' / 'azure' / 'gemini' / 'google': audio (mp3 o wav) desde el proceso principal, reproducido con WebAudio
 *    y un AnalyserNode que da el nivel real. Se pide el trozo siguiente mientras suena el actual.
 */
import type { VoiceSettings } from '@shared/types'
import { pulirPcm, reproducirEnCadena } from './cadenaVoz'
import { EnvolventeHabla, nivelDesdeRms } from './envolvente'
import { agruparTrozos, limpiarTexto, trocearOraciones } from './limpiarTexto'
import { VariadorMuletillas } from './muletillas'
import { crearProcesado, type CadenaProcesado } from './procesadoJarvis'
import { parametrosSintesis, resolverVozNeural } from './vocesNeurales'
import { elegirVoz, listarVoces } from './vocesSistema'

/** Respuesta que se habla mientras se escribe (ver Locutor.hablarEnFlujo). */
export interface FlujoVoz {
  /** añade texto según llega del modelo */
  agregar(texto: string): void
  /** no llegará más texto; resuelve cuando termina de hablar */
  terminar(): Promise<void>
  /** resuelve cuando termina de hablar (o se calla) */
  terminado: Promise<void>
}

/**
 * Hasta dónde se puede hablar ya del texto recibido: tras la última oración completa (. ! ? …
 * seguidos de espacio, o salto de línea), sin cortar dentro de un bloque de código. 0 si aún no.
 */
export function puntoDeCorte(texto: string): number {
  // dentro de un bloque ``` abierto no se corta: se espera a que se cierre
  const bloques = texto.split('```').length - 1
  const hasta = bloques % 2 === 1 ? texto.lastIndexOf('```') : texto.length
  const zona = texto.slice(0, hasta)
  let corte = 0
  const re = /(?<!\b\p{L})[.!?…]+["»”)]*\s+|\n+/gu
  for (let m = re.exec(zona); m; m = re.exec(zona)) corte = m.index + m[0].length
  // primera frase muy corta ("Claro."): mejor esperar un poco más para que no suene entrecortado
  return corte >= 12 || (corte > 0 && texto.length > 80) ? corte : 0
}

/** Disponibilidad de una voz neural en el momento de hablar. */
export type DisponibilidadNeural = 'lista' | 'descargada' | 'no-descargada'

export interface DependenciasNeural {
  disponibilidad(vozId: string): Promise<DisponibilidadNeural>
  /** empieza a descargar/cargar la voz en segundo plano */
  preparar(vozId: string): void
  sintetizar(vozId: string, texto: string, escalaLongitud: number): Promise<{ pcm: Float32Array; frecuencia: number }>
  /** descarta las síntesis pendientes */
  cancelar(): void
}

/** ¿Procesado "tipo JARVIS" activado? (campo opcional, activado por defecto) */
export const procesadoActivo = (a: VoiceSettings): boolean =>
  (a as VoiceSettings & { neuralFx?: boolean }).neuralFx !== false

export interface DependenciasLocutor {
  sintetizarNube(texto: string): Promise<ArrayBuffer>
  /** motor de voz neural local (Piper); sin él, 'neural-local' usa la voz del sistema */
  neural?: DependenciasNeural
  /** contexto de audio de salida compartido */
  contexto(): AudioContext
  onHablando(hablando: boolean): void
  onVoces(voces: { id: string; nombre: string; idioma: string }[]): void
  onError(mensaje: string): void
}

/**
 * Avisa a la interfaz de lo que la voz empieza a decir (para sincronizar animaciones como la
 * autodestrucción): el texto del trozo, cuánto dura si se sabe, o la posición de la palabra que suena.
 */
export interface FraseVoz {
  texto: string
  duracionMs?: number
  /** posición (en caracteres) de la palabra que empieza a sonar (voz del sistema) */
  indice?: number
}
export const EVENTO_FRASE_VOZ = 'zenpas:voz-frase'
function anunciarFrase(f: FraseVoz): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') window.dispatchEvent(new CustomEvent<FraseVoz>(EVENTO_FRASE_VOZ, { detail: f }))
}

const sintesis = (): SpeechSynthesis | null =>
  typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null

export class Locutor {
  /** responder en voz baja (el usuario susurró) */
  susurro = false
  private ajustes: VoiceSettings | null = null
  private generacion = 0
  private activo = false
  private envolvente = new EnvolventeHabla()
  private variador = new VariadorMuletillas()
  private analizador: AnalyserNode | null = null
  private bufferAnalisis: Float32Array<ArrayBuffer> | null = null
  private fuente: AudioBufferSourceNode | null = null
  private finActual: (() => void) | null = null
  /** referencias vivas: Chrome pierde eventos si el utterance se recolecta */
  private enCola: SpeechSynthesisUtterance[] = []
  private escuchaVoces: (() => void) | null = null
  /** despierta el bucle de un flujo que espera más texto (para que termine al callar) */
  private despertarFlujo: (() => void) | null = null
  private procesado: { ctx: BaseAudioContext; activo: boolean; cadena: CadenaProcesado } | null = null

  constructor(private readonly deps: DependenciasLocutor) {
    const s = sintesis()
    if (s) {
      const actualizar = (): void => this.deps.onVoces(listarVoces(s.getVoices(), this.ajustes?.language ?? 'es'))
      s.addEventListener('voiceschanged', actualizar)
      this.escuchaVoces = () => s.removeEventListener('voiceschanged', actualizar)
      actualizar()
    }
  }

  configurar(ajustes: VoiceSettings): void {
    const cambioIdioma = ajustes.language !== this.ajustes?.language
    this.ajustes = ajustes
    const s = sintesis()
    if (cambioIdioma && s) this.deps.onVoces(listarVoces(s.getVoices(), ajustes.language))
  }

  get hablando(): boolean {
    return this.activo
  }

  /** Nivel actual 0..1 de la voz de salida. */
  nivel(t: number): number {
    if (!this.activo) return 0
    if (this.fuente && this.analizador && this.bufferAnalisis) {
      this.analizador.getFloatTimeDomainData(this.bufferAnalisis)
      let suma = 0
      for (const v of this.bufferAnalisis) suma += v * v
      return nivelDesdeRms(Math.sqrt(suma / this.bufferAnalisis.length), -50, -10)
    }
    return this.envolvente.valor(t)
  }

  /** Lee el texto. Interrumpe lo que estuviera sonando. Resuelve al terminar o al callar. */
  async hablar(texto: string): Promise<void> {
    this.callar()
    const gen = ++this.generacion
    const ajustes = this.ajustes
    if (!ajustes) throw new Error('La voz aún no está configurada.')
    const limpio = this.variador.variar(limpiarTexto(texto))
    if (!limpio) return
    const oraciones = trocearOraciones(limpio)
    this.cambiarActivo(true)
    try {
      await this.hablarOraciones(oraciones, ajustes, gen, { nubeFallida: false })
    } finally {
      if (gen === this.generacion) this.cambiarActivo(false)
    }
  }

  /**
   * Habla una respuesta mientras se va escribiendo: cada oración completa se encola y empieza a
   * sonar enseguida, sin esperar al final del texto. `agregar` recibe el texto tal cual llega
   * (markdown incluido: `preparar` lo convierte a texto para voz); `terminar` cierra el flujo.
   * Interrumpe lo que estuviera sonando; `callar()` lo corta.
   */
  hablarEnFlujo(preparar: (texto: string) => string = (t) => t): FlujoVoz {
    this.callar()
    const gen = ++this.generacion
    const cola: string[] = []
    let pendiente = ''
    let cerrado = false
    let despertar: (() => void) | null = null
    const avisar = (): void => {
      const d = despertar
      despertar = null
      d?.()
    }
    this.despertarFlujo = avisar
    let primero = true
    const encolar = (texto: string): void => {
      const limpio = this.variador.variar(limpiarTexto(preparar(texto)), primero)
      if (!limpio) return
      primero = false
      cola.push(...trocearOraciones(limpio))
      avisar()
    }
    const estado = { nubeFallida: false }
    const bucle = async (): Promise<void> => {
      try {
        while (gen === this.generacion) {
          if (cola.length) {
            const ajustes = this.ajustes
            if (!ajustes) throw new Error('La voz aún no está configurada.')
            this.cambiarActivo(true)
            await this.hablarOraciones(cola.splice(0), ajustes, gen, estado)
            continue
          }
          if (cerrado) break
          await new Promise<void>((r) => (despertar = r))
        }
      } finally {
        if (gen === this.generacion) {
          this.despertarFlujo = null
          this.cambiarActivo(false)
        }
      }
    }
    const terminado = bucle()
    return {
      agregar: (t: string) => {
        if (cerrado || gen !== this.generacion || !t) return
        pendiente += t
        const corte = puntoDeCorte(pendiente)
        if (corte > 0) {
          encolar(pendiente.slice(0, corte))
          pendiente = pendiente.slice(corte)
        }
      },
      terminar: () => {
        if (cerrado) return terminado
        cerrado = true
        if (gen === this.generacion && pendiente.trim()) encolar(pendiente)
        pendiente = ''
        avisar()
        return terminado
      },
      terminado
    }
  }

  private async hablarOraciones(oraciones: string[], ajustes: VoiceSettings, gen: number, estado: { nubeFallida: boolean }): Promise<void> {
    if (ajustes.ttsEngine === 'sistema') return this.hablarSistema(oraciones, ajustes, gen)
    if (ajustes.ttsEngine === 'neural-local') return this.hablarNeuralOSistema(oraciones, ajustes, gen)
    let desde = 0
    if (!estado.nubeFallida) {
      try {
        return await this.hablarNube(oraciones, gen)
      } catch (e) {
        if (gen !== this.generacion) return
        estado.nubeFallida = true
        // lo que ya sonó con la voz de la nube no se repite
        desde = (e as { indice?: number }).indice ?? 0
        // si la nube falla (sin clave, sin red...), no dejamos al usuario sin respuesta;
        // con el motor neural (sin conexión, suena natural) mejor que con la voz robótica del sistema
        // el error llega por IPC como «Error invoking remote method 'x': Error: …»: solo interesa lo de después
        const msg = String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
        // si ya dice que pasa a la voz neural (sin créditos), no se repite
        this.deps.onError(/voz neural/i.test(msg) ? msg : `${msg} Se usa la voz ${this.deps.neural ? 'neural' : 'del sistema'}.`)
      }
    }
    const resto = oraciones.slice(desde)
    if (!resto.length) return
    if (this.deps.neural) return this.hablarNeuralOSistema(resto, ajustes, gen)
    if (sintesis()) return this.hablarSistema(resto, ajustes, gen)
  }

  callar(): void {
    this.generacion++
    this.despertarFlujo?.()
    this.despertarFlujo = null
    const s = sintesis()
    if (s && (s.speaking || s.pending)) s.cancel()
    this.deps.neural?.cancelar()
    this.enCola = []
    try {
      this.fuente?.stop()
    } catch {
      /* ya parado */
    }
    this.fuente = null
    this.finActual?.()
    this.finActual = null
    this.cambiarActivo(false)
  }

  destruir(): void {
    this.callar()
    this.escuchaVoces?.()
    this.escuchaVoces = null
    this.analizador?.disconnect()
    this.analizador = null
    this.procesado?.cadena.desconectar()
    this.procesado = null
  }

  private cambiarActivo(v: boolean): void {
    if (v === this.activo) return
    this.activo = v
    if (v) this.envolvente.iniciar()
    else this.envolvente.detener()
    this.deps.onHablando(v)
  }

  /* ───────────── speechSynthesis ───────────── */

  private hablarSistema(oraciones: string[], ajustes: VoiceSettings, gen: number): Promise<void> {
    const s = sintesis()
    if (!s) return Promise.reject(new Error('Este sistema no tiene síntesis de voz disponible.'))
    const voz = elegirVoz(s.getVoices(), ajustes.ttsVoice, ajustes.language)
    return new Promise<void>((resolve) => {
      let restantes = oraciones.length
      let empezo = false
      let terminado = false
      let vigilante: ReturnType<typeof setInterval> | undefined
      let maxEspera: ReturnType<typeof setTimeout> | undefined
      const terminar = (): void => {
        if (terminado) return
        terminado = true
        clearInterval(vigilante)
        clearTimeout(maxEspera)
        if (this.finActual === terminar) this.finActual = null
        resolve()
      }
      this.finActual = terminar
      // Chrome a veces no emite 'end': si deja de hablar sin pendientes, damos por terminado
      let quieto = 0
      vigilante = setInterval(() => {
        if (gen !== this.generacion) return terminar()
        if (empezo && !s.speaking && !s.pending) {
          if (++quieto >= 3) terminar()
        } else quieto = 0
      }, 250)
      // si nunca empieza (voz online sin red), no esperar para siempre
      maxEspera = setTimeout(() => {
        if (!empezo) {
          this.deps.onError('La voz del sistema no respondió.')
          s.cancel()
          terminar()
        }
      }, 8000)

      for (const texto of oraciones) {
        const u = new SpeechSynthesisUtterance(texto)
        if (voz) {
          u.voice = voz
          u.lang = voz.lang
        } else u.lang = ajustes.language || 'es'
        u.rate = Math.min(3, Math.max(0.5, (ajustes.ttsRate || 1) * (this.susurro ? 0.9 : 1)))
        if (this.susurro) u.volume = 0.35
        u.pitch = Math.min(2, Math.max(0, ajustes.ttsPitch ?? 1))
        u.onstart = () => {
          empezo = true
          clearTimeout(maxEspera)
          this.envolvente.pulso(performance.now())
        }
        u.onboundary = (ev) => {
          if (ev.name === 'word' || ev.name === undefined) {
            this.envolvente.pulso(performance.now())
            anunciarFrase({ texto, indice: ev.charIndex })
          }
        }
        u.onend = () => {
          if (--restantes <= 0) terminar()
        }
        u.onerror = (ev) => {
          if (ev.error !== 'interrupted' && ev.error !== 'canceled' && gen === this.generacion)
            this.deps.onError(`Error de la voz del sistema: ${ev.error}`)
          if (--restantes <= 0) terminar()
        }
        this.enCola.push(u)
        s.speak(u)
      }
      // Chromium deja speechSynthesis en pausa en algunos casos
      if (s.paused) s.resume()
    })
  }

  /* ───────────── voz en la nube ───────────── */

  private asegurarAnalizador(ctx: AudioContext): AnalyserNode {
    if (!this.analizador || this.analizador.context !== ctx) {
      this.analizador = ctx.createAnalyser()
      this.analizador.fftSize = 1024
      this.analizador.smoothingTimeConstant = 0.3
      this.analizador.connect(ctx.destination)
      this.bufferAnalisis = new Float32Array(this.analizador.fftSize)
    }
    return this.analizador
  }

  /**
   * Habla con la voz de la nube, agrupando oraciones en trozos. Si falla, el error lleva
   * `indice`: cuántas oraciones ya sonaron (el respaldo sigue desde ahí).
   */
  private async hablarNube(oraciones: string[], gen: number): Promise<void> {
    const trozos = agruparTrozos(oraciones)
    // oraciones que cubre cada trozo (agruparTrozos une oraciones consecutivas con un espacio)
    const cuenta: number[] = []
    let o = 0
    for (const t of trozos) {
      let n = 0
      let unido = ''
      while (o < oraciones.length && unido !== t) {
        unido = unido ? `${unido} ${oraciones[o]}` : oraciones[o]!
        o++
        n++
      }
      cuenta.push(n)
    }
    let dichas = 0
    try {
      await this.hablarTrozosNube(trozos, gen, cuenta, (n) => (dichas += n))
    } catch (e) {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { indice: dichas })
    }
  }

  private async hablarTrozosNube(trozos: string[], gen: number, cuenta: number[], alDecir: (n: number) => void): Promise<void> {
    const ctx = this.deps.contexto()
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
    const analizador = this.asegurarAnalizador(ctx)
    const pedir = (t: string): Promise<ArrayBuffer> => this.deps.sintetizarNube(t)
    let siguiente: Promise<ArrayBuffer> | null = trozos.length ? pedir(trozos[0]!) : null
    for (let i = 0; i < trozos.length; i++) {
      const actual = siguiente!
      siguiente = i + 1 < trozos.length ? pedir(trozos[i + 1]!) : null
      // evitar "unhandled rejection" si se cancela antes de usarlo
      siguiente?.catch(() => undefined)
      const datos = await actual
      if (gen !== this.generacion) return
      let buffer: AudioBuffer
      try {
        buffer = await ctx.decodeAudioData(datos.slice(0))
      } catch {
        throw new Error('El audio recibido del servicio de voz no es válido.')
      }
      if (gen !== this.generacion) return
      anunciarFrase({ texto: trozos[i]!, duracionMs: (buffer.duration * 1000) / (this.susurro ? 0.95 : 1) })
      await this.reproducirBuffer(ctx, buffer, analizador, 1)
      alDecir(cuenta[i] ?? 0)
      if (gen !== this.generacion) return
    }
  }

  /** Reproduce un buffer y resuelve al terminar (o al callar). */
  private reproducirBuffer(ctx: AudioContext, buffer: AudioBuffer, destino: AudioNode, velocidad: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const fuente = ctx.createBufferSource()
      fuente.buffer = buffer
      fuente.playbackRate.value = velocidad * (this.susurro ? 0.95 : 1)
      // en susurro: más bajo y sin graves (suena más cerca e íntimo)
      let ganancia: GainNode | null = null
      let filtro: BiquadFilterNode | null = null
      if (this.susurro) {
        ganancia = ctx.createGain()
        ganancia.gain.value = 0.35
        filtro = ctx.createBiquadFilter()
        filtro.type = 'highpass'
        filtro.frequency.value = 220
        fuente.connect(filtro)
        filtro.connect(ganancia)
        ganancia.connect(destino)
      } else fuente.connect(destino)
      const fin = (): void => {
        if (this.fuente === fuente) this.fuente = null
        if (this.finActual === fin) this.finActual = null
        fuente.disconnect()
        filtro?.disconnect()
        ganancia?.disconnect()
        resolve()
      }
      fuente.onended = fin
      this.fuente = fuente
      this.finActual = fin
      fuente.start()
    })
  }

  /* ───────────── voz neural local (Piper) ───────────── */

  /** Entrada de la cadena neural: procesado (opcional) → analizador → altavoces. */
  private destinoNeural(ctx: AudioContext, activo: boolean): AudioNode {
    const analizador = this.asegurarAnalizador(ctx)
    if (!this.procesado || this.procesado.ctx !== ctx || this.procesado.activo !== activo) {
      this.procesado?.cadena.desconectar()
      const cadena = crearProcesado(ctx, activo)
      cadena.salida.connect(analizador)
      this.procesado = { ctx, activo, cadena }
    }
    return this.procesado.cadena.entrada
  }

  private async hablarNeuralOSistema(oraciones: string[], ajustes: VoiceSettings, gen: number): Promise<void> {
    const neural = this.deps.neural
    const voz = resolverVozNeural(ajustes.neuralVoice)
    let desde = 0
    try {
      if (!neural) throw new Error('El motor neural no está disponible.')
      const estado = await neural.disponibilidad(voz.id)
      if (gen !== this.generacion) return
      if (estado === 'no-descargada') {
        // no hacer esperar al usuario minutos: habla la voz del sistema mientras se descarga
        neural.preparar(voz.id)
        console.info(`[zenpas/voz] Descargando la voz neural ${voz.id}; mientras, se usa la voz del sistema.`)
        if (sintesis()) await this.hablarSistema(oraciones, ajustes, gen)
        return
      }
      await this.hablarNeural(oraciones, ajustes, gen, voz.id, neural)
      return
    } catch (e) {
      if (gen !== this.generacion || (e as { cancelado?: boolean })?.cancelado) return
      desde = (e as { indice?: number }).indice ?? 0
      this.deps.onError(`No se pudo usar la voz neural: ${(e as Error)?.message || e}. Se usa la voz del sistema.`)
    }
    if (sintesis() && desde < oraciones.length) await this.hablarSistema(oraciones.slice(desde), ajustes, gen)
  }

  private async hablarNeural(
    oraciones: string[],
    ajustes: VoiceSettings,
    gen: number,
    vozId: string,
    neural: DependenciasNeural
  ): Promise<void> {
    const ctx = this.deps.contexto()
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
    const destino = this.destinoNeural(ctx, procesadoActivo(ajustes))
    const { escalaLongitud, velocidadReproduccion } = parametrosSintesis(ajustes.ttsRate, ajustes.ttsPitch)
    await reproducirEnCadena(oraciones, {
      vigente: () => gen === this.generacion,
      adelanto: 1,
      sintetizar: async (texto) => {
        const { pcm, frecuencia } = await neural.sintetizar(vozId, texto, escalaLongitud)
        const pulido = pulirPcm(pcm, frecuencia)
        if (!pulido.length) return null
        const buffer = ctx.createBuffer(1, pulido.length, frecuencia)
        buffer.copyToChannel(pulido, 0)
        return buffer
      },
      reproducir: async (buffer, i) => {
        if (!buffer || gen !== this.generacion) return
        anunciarFrase({ texto: oraciones[i] ?? '', duracionMs: (buffer.duration * 1000) / (velocidadReproduccion * (this.susurro ? 0.95 : 1)) })
        await this.reproducirBuffer(ctx, buffer, destino, velocidadReproduccion)
      }
    })
  }
}
