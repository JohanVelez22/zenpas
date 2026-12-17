/**
 * Detector de actividad de voz (VAD) propio, sin dependencias.
 *
 * Funciona sobre audio mono Float32 a 16 kHz, en tramas internas de 20 ms:
 *  - energía (RMS en dB) comparada con un piso de ruido que se adapta solo
 *    (baja rápido, sube despacio), así funciona igual en una habitación
 *    silenciosa que con un ventilador encendido;
 *  - el piso nunca queda por debajo del percentil 40 de los últimos ~10 s
 *    (fuera de los segmentos, o dentro de uno que ya dura más de 3 s): con ruido de fondo fuerte y variable
 *    (TV, gente hablando, micrófonos de portátil con mucho ruido) el piso
 *    "rápido" se va a los valles del ruido y el detector nunca oiría silencio,
 *    así que cada segmento llegaría al máximo con el ruido pegado;
 *  - tasa de cruces por cero (ZCR) para rechazar ruido de banda ancha (siseo)
 *    y señales sin oscilación (continua) al decidir el comienzo;
 *  - histéresis: hace falta superar un umbral de inicio durante ~80 ms para
 *    empezar y bajar de un umbral menor durante ~800 ms para terminar;
 *  - pre-roll (~300 ms) para no cortar la primera sílaba;
 *  - duración máxima del segmento (~15 s).
 *
 * Es lógica pura: recibe muestras y devuelve eventos. No sabe nada del micrófono.
 */

export interface OpcionesVad {
  /** frecuencia de muestreo de la entrada (Hz) */
  frecuencia?: number
  /** 0 (poco sensible, solo voz fuerte) .. 1 (muy sensible) */
  sensibilidad?: number
  /** audio previo al inicio detectado que se incluye en el segmento */
  preRollMs?: number
  /** silencio continuo que da por terminada la frase */
  silencioFinMs?: number
  /** longitud máxima de un segmento */
  maxSegmentoMs?: number
  /** voz efectiva mínima para no descartar el segmento (clics, golpes) */
  minVozMs?: number
  /** tiempo continuo sobre el umbral necesario para declarar el inicio */
  inicioMs?: number
  /** silencio que se conserva al final del segmento */
  colaMs?: number
}

export type MotivoFin = 'silencio' | 'maximo' | 'forzado'

export type EventoVad =
  | { tipo: 'inicio' }
  | { tipo: 'fin'; audio: Float32Array; duracionMs: number; motivo: MotivoFin }
  | { tipo: 'descartado'; duracionMs: number }

/** Duración de la trama de análisis interna. */
export const TRAMA_MS = 20

const DB_MIN = -100
/** diferencia entre umbral de inicio y de fin (histéresis) */
const HISTERESIS_DB = 5
/** tramas iniciales en las que solo se calibra el piso de ruido */
const TRAMAS_CALIBRACION = 10
/** límites de ZCR (cruces por muestra) para que una trama pueda iniciar voz. El ruido blanco ronda 0,5;
 * las fricativas ("s") también, pero el pre-roll las recupera cuando la vocal dispara el inicio. */
const ZCR_MIN = 0.003
const ZCR_MAX = 0.45
/** fracción máxima de tramas «de voz» en la ventana final para darla por silencio */
const FRACCION_VOZ_EN_SILENCIO = 0.15
/** historial de energía para el piso por percentil (~10 s) */
const TRAMAS_HISTORIAL = 500
/** tramas mínimas de historial antes de usar el percentil (~3 s) */
const TRAMAS_MIN_PERCENTIL = 150
/** a partir de esta longitud (~3 s) las tramas de un segmento entran en el historial */
const TRAMAS_SEGMENTO_LARGO = 150
const PERCENTIL_PISO = 0.4
/** cada cuántas tramas se recalcula el percentil */
const CADA_PERCENTIL = 5

export function rmsDe(muestras: Float32Array, desde = 0, hasta = muestras.length): number {
  const n = hasta - desde
  if (n <= 0) return 0
  let suma = 0
  for (let i = desde; i < hasta; i++) {
    const v = muestras[i]!
    suma += v * v
  }
  return Math.sqrt(suma / n)
}

export function aDecibelios(rms: number): number {
  return rms > 0 ? Math.max(DB_MIN, 20 * Math.log10(rms)) : DB_MIN
}

/** Cruces por cero por muestra (0..1). */
export function zcrDe(muestras: Float32Array, desde = 0, hasta = muestras.length): number {
  const n = hasta - desde
  if (n < 2) return 0
  let cruces = 0
  let previo = muestras[desde]!
  for (let i = desde + 1; i < hasta; i++) {
    const v = muestras[i]!
    if ((previo >= 0 && v < 0) || (previo < 0 && v >= 0)) cruces++
    previo = v
  }
  return cruces / (n - 1)
}

const limitar = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

export class DetectorVoz {
  private readonly frecuencia: number
  private readonly tamTrama: number
  private readonly maxPreRoll: number
  private readonly tramasFin: number
  private tramasMax: number
  private readonly tramasMinVoz: number
  private readonly tramasInicio: number
  private readonly tramasCola: number

  private sensibilidad: number
  private margenExtraDb = 0

  /** piso de ruido estimado por media exponencial (dB) */
  private pisoRapido = -60
  /** percentil bajo del historial reciente (dB), o -Infinity si aún no hay datos */
  private pisoPercentil = -Infinity
  private historial = new Float32Array(TRAMAS_HISTORIAL)
  private nHistorial = 0
  private posHistorial = 0
  private tramasVistas = 0
  /** muestras pendientes de completar una trama */
  private resto: Float32Array
  private nResto = 0

  private enSegmento = false
  private preRoll: Float32Array[] = []
  private segmento: Float32Array[] = []
  private dbSegmento: number[] = []
  private candidatas = 0
  private silencio = 0
  private ventanaFin: boolean[] = []
  private vozEnVentana = 0
  private tramasVoz = 0
  private ultimoRms = 0

  constructor(opciones: OpcionesVad = {}) {
    this.frecuencia = opciones.frecuencia ?? 16000
    this.tamTrama = Math.round((this.frecuencia * TRAMA_MS) / 1000)
    const tramas = (ms: number): number => Math.max(1, Math.round(ms / TRAMA_MS))
    this.maxPreRoll = tramas(opciones.preRollMs ?? 300)
    this.tramasFin = tramas(opciones.silencioFinMs ?? 800)
    this.tramasMax = tramas(opciones.maxSegmentoMs ?? 15000)
    this.tramasMinVoz = tramas(opciones.minVozMs ?? 200)
    this.tramasInicio = tramas(opciones.inicioMs ?? 80)
    this.tramasCola = tramas(opciones.colaMs ?? 200)
    this.sensibilidad = limitar(opciones.sensibilidad ?? 0.5, 0, 1)
    this.resto = new Float32Array(this.tamTrama)
  }

  /** true mientras hay un segmento de voz abierto */
  get enVoz(): boolean {
    return this.enSegmento
  }

  /** RMS de la última trama analizada (útil para el nivel visual) */
  get nivelRms(): number {
    return this.ultimoRms
  }

  /** piso de ruido actual en dB (diagnóstico/tests) */
  get pisoRuidoDb(): number {
    return this.piso
  }

  /** piso efectivo: el más alto entre el rápido y el percentil del historial */
  private get piso(): number {
    return Math.max(this.pisoRapido, this.pisoPercentil)
  }

  private registrarHistorial(db: number): void {
    this.historial[this.posHistorial] = db
    this.posHistorial = (this.posHistorial + 1) % TRAMAS_HISTORIAL
    if (this.nHistorial < TRAMAS_HISTORIAL) this.nHistorial++
    if (this.nHistorial < TRAMAS_MIN_PERCENTIL || this.tramasVistas % CADA_PERCENTIL !== 0) return
    const ordenado = this.historial.slice(0, this.nHistorial).sort()
    this.pisoPercentil = ordenado[Math.floor(ordenado.length * PERCENTIL_PISO)]!
  }

  setSensibilidad(s: number): void {
    this.sensibilidad = limitar(Number.isFinite(s) ? s : 0.5, 0, 1)
  }

  /** Cambia la longitud máxima de los segmentos (p. ej. más corta al esperar una orden). */
  setMaxSegmentoMs(ms: number): void {
    this.tramasMax = Math.max(1, Math.round(ms / TRAMA_MS))
  }

  /** dB adicionales exigidos para detectar voz (p. ej. mientras habla el asistente) */
  setMargenExtra(db: number): void {
    this.margenExtraDb = Math.max(0, db)
  }

  /** Umbral de inicio en dB según piso de ruido y sensibilidad. */
  umbralInicioDb(): number {
    const margen = 18 - 11 * this.sensibilidad // 18 dB (sens 0) .. 7 dB (sens 1)
    const minimoAbsoluto = -42 - 16 * this.sensibilidad // -42 dB .. -58 dB
    return Math.max(this.piso + margen, minimoAbsoluto) + this.margenExtraDb
  }

  private umbralFinDb(): number {
    return Math.max(this.umbralInicioDb() - HISTERESIS_DB, this.piso + 3)
  }

  /** Procesa muestras de cualquier longitud y devuelve los eventos producidos. */
  procesar(muestras: Float32Array): EventoVad[] {
    const eventos: EventoVad[] = []
    let i = 0
    while (i < muestras.length) {
      const n = Math.min(this.tamTrama - this.nResto, muestras.length - i)
      this.resto.set(muestras.subarray(i, i + n), this.nResto)
      this.nResto += n
      i += n
      if (this.nResto === this.tamTrama) {
        const trama = this.resto.slice()
        this.nResto = 0
        const ev = this.procesarTrama(trama)
        if (ev) eventos.push(ev)
      }
    }
    return eventos
  }

  /** Cierra el segmento en curso (si lo hay) y lo entrega aunque no haya silencio. */
  forzarFin(): EventoVad | null {
    if (!this.enSegmento) return null
    return this.cerrar('forzado')
  }

  /** Olvida el segmento y el pre-roll; conserva el piso de ruido aprendido. */
  reiniciar(): void {
    this.enSegmento = false
    this.preRoll = []
    this.segmento = []
    this.dbSegmento = []
    this.candidatas = 0
    this.silencio = 0
    this.ventanaFin = []
    this.vozEnVentana = 0
    this.tramasVoz = 0
    this.nResto = 0
  }

  private adaptarPiso(db: number, alfaSubida: number): void {
    if (this.tramasVistas <= TRAMAS_CALIBRACION) {
      // calibración rápida al arrancar
      this.pisoRapido = this.tramasVistas === 1 ? db : this.pisoRapido * 0.7 + db * 0.3
      return
    }
    const p = this.pisoRapido
    this.pisoRapido = db < p ? p * 0.8 + db * 0.2 : p * (1 - alfaSubida) + db * alfaSubida
  }

  private procesarTrama(trama: Float32Array): EventoVad | null {
    this.tramasVistas++
    const rms = rmsDe(trama)
    this.ultimoRms = rms
    const db = aDecibelios(rms)
    const zcr = zcrDe(trama)
    // las frases normales no cuentan para el piso; un segmento que pasa de unos segundos
    // probablemente lleva ruido pegado y sí cuenta (así el umbral sube y el segmento termina)
    if (!this.enSegmento || this.segmento.length >= TRAMAS_SEGMENTO_LARGO) this.registrarHistorial(db)

    if (!this.enSegmento) {
      this.preRoll.push(trama)
      if (this.preRoll.length > this.maxPreRoll) this.preRoll.shift()

      if (this.tramasVistas <= TRAMAS_CALIBRACION) {
        this.adaptarPiso(db, 0)
        return null
      }
      const candidata = db > this.umbralInicioDb() && zcr >= ZCR_MIN && zcr <= ZCR_MAX
      if (candidata) {
        this.candidatas++
        if (this.candidatas >= this.tramasInicio) {
          this.enSegmento = true
          this.segmento = this.preRoll
          this.dbSegmento = this.segmento.map((t) => aDecibelios(rmsDe(t)))
          this.preRoll = []
          this.tramasVoz = this.candidatas
          this.silencio = 0
          this.ventanaFin = []
          this.vozEnVentana = 0
          this.candidatas = 0
          return { tipo: 'inicio' }
        }
      } else {
        this.candidatas = 0
        // el piso sube despacio (~1 s) y baja rápido
        this.adaptarPiso(db, 0.02)
      }
      return null
    }

    // dentro de un segmento
    this.segmento.push(trama)
    this.dbSegmento.push(db)
    const esVoz = db > this.umbralFinDb()
    if (esVoz) {
      this.silencio = 0
      this.tramasVoz++
    } else {
      this.silencio++
    }
    // ventana de las últimas tramasFin tramas: con ruido variable siempre se cuela alguna trama
    // fuerte, así que «silencio» es que casi toda la ventana esté bajo el umbral
    this.ventanaFin.push(esVoz)
    if (esVoz) this.vozEnVentana++
    if (this.ventanaFin.length > this.tramasFin && this.ventanaFin.shift()) this.vozEnVentana--
    const silencioSostenido =
      this.ventanaFin.length >= this.tramasFin && this.vozEnVentana <= Math.floor(this.tramasFin * FRACCION_VOZ_EN_SILENCIO)
    // durante la voz el piso rápido no se adapta; el percentil sí (con todo el historial), así
    // que un ruido que dura más de unos segundos sube el umbral y el segmento termina.
    // Si aun así llega al máximo, cerrar('maximo') recalibra el piso.
    if (this.silencio >= this.tramasFin || silencioSostenido) return this.cerrar('silencio')
    if (this.segmento.length >= this.tramasMax) return this.cerrar('maximo')
    return null
  }

  private cerrar(motivo: MotivoFin): EventoVad {
    let tramas = this.segmento
    if (motivo === 'silencio') {
      // recortar el silencio final, dejando una cola corta
      const sobrante = Math.max(0, this.silencio - this.tramasCola)
      tramas = tramas.slice(0, tramas.length - sobrante)
    }
    if (motivo === 'maximo') {
      // un segmento que llega al máximo suele ser ruido estacionario: subimos el piso
      const ultimos = this.dbSegmento.slice(-50).sort((a, b) => a - b)
      const mediana = ultimos[Math.floor(ultimos.length / 2)] ?? this.piso
      this.pisoRapido = Math.max(this.pisoRapido, mediana - 3)
    }
    const duracionMs = tramas.length * TRAMA_MS
    const vozSuficiente = this.tramasVoz >= this.tramasMinVoz
    this.enSegmento = false
    this.segmento = []
    this.dbSegmento = []
    this.silencio = 0
    this.ventanaFin = []
    this.vozEnVentana = 0
    this.tramasVoz = 0
    this.candidatas = 0
    this.preRoll = []
    if (!vozSuficiente) return { tipo: 'descartado', duracionMs }
    const audio = new Float32Array(tramas.length * this.tamTrama)
    tramas.forEach((t, k) => audio.set(t, k * this.tamTrama))
    return { tipo: 'fin', audio, duracionMs, motivo }
  }
}
