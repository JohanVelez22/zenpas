/**
 * Gestor de la huella vocal: guarda/lee la huella, carga el modelo bajo demanda y verifica.
 * Independiente de React y del micrófono (el motor de voz le pasa el audio).
 */
import { crearAlmacenHuella, guardarNoObedecerSiFalla, leerNoObedecerSiFalla, type AlmacenHuella } from './almacen'
import { ClienteHuella, type EventosExtractor } from './extractor'
import { analizarConsistencia, coseno, mediaNormalizada, normalizarL2, prepararAudio } from './matematicas'
import { MODELO_HUELLA, type EstadoHuella, type ExtractorHuella, type Huella, type ResultadoVerificacion } from './tipos'
import { VerificadorHablante, type AjustesVerificacion } from './verificador'

export interface DepsGestor {
  almacen?: AlmacenHuella
  crearExtractor?(eventos: EventosExtractor): ExtractorHuella
  ahora?(): number
  avisar?(mensaje: string): void
  /** espera máxima de una verificación (carga del modelo incluida) */
  esperaMaxMs?: number
}

export class GestorHuella {
  private est: EstadoHuella = {
    inicializada: false,
    registrada: false,
    modelo: MODELO_HUELLA,
    cargaModelo: 0,
    modeloListo: false,
    noObedecerSiFalla: leerNoObedecerSiFalla()
  }
  private huella: Huella | null = null
  private extractorInterno: ExtractorHuella | null = null
  private inicializando: Promise<void> | null = null
  private readonly almacen: AlmacenHuella
  private readonly verificador: VerificadorHablante
  private readonly oyentes = new Set<() => void>()

  constructor(private readonly deps: DepsGestor = {}) {
    this.almacen = deps.almacen ?? crearAlmacenHuella()
    this.verificador = new VerificadorHablante({
      extractor: () => this.extractor,
      huella: () => this.huella,
      noObedecerSiFalla: () => this.est.noObedecerSiFalla,
      ahora: deps.ahora,
      avisar: deps.avisar,
      esperaMaxMs: deps.esperaMaxMs
    })
  }

  get estado(): EstadoHuella {
    return this.est
  }

  /** hay huella y se puede verificar */
  get registrada(): boolean {
    return this.huella !== null
  }

  suscribir(cb: () => void): () => void {
    this.oyentes.add(cb)
    return () => this.oyentes.delete(cb)
  }

  private poner(parcial: Partial<EstadoHuella>): void {
    let cambia = false
    for (const k of Object.keys(parcial) as (keyof EstadoHuella)[]) if (this.est[k] !== parcial[k]) cambia = true
    if (!cambia) return
    this.est = { ...this.est, ...parcial }
    this.oyentes.forEach((cb) => cb())
  }

  private get extractor(): ExtractorHuella {
    if (!this.extractorInterno) {
      const eventos: EventosExtractor = {
        onProgreso: (p) => this.poner({ cargaModelo: p }),
        onListo: () => this.poner({ modeloListo: true, errorModelo: undefined, cargaModelo: 1 }),
        onErrorCarga: (m) => this.poner({ modeloListo: false, errorModelo: m })
      }
      this.extractorInterno = this.deps.crearExtractor ? this.deps.crearExtractor(eventos) : new ClienteHuella(eventos)
    }
    return this.extractorInterno
  }

  private aplicarHuella(h: Huella | null): void {
    this.huella = h
    this.poner({
      inicializada: true,
      registrada: !!h,
      creada: h?.creada,
      muestras: h?.muestras.length,
      consistencia: h?.consistencia
    })
  }

  /** Lee la huella guardada (una vez). */
  inicializar(): Promise<void> {
    this.inicializando ??= this.almacen
      .leer()
      .then((h) => this.aplicarHuella(h))
      .catch((e) => {
        ;(this.deps.avisar ?? console.warn)(`[zenpas/huella] No se pudo leer la huella guardada: ${(e as Error)?.message ?? e}`)
        this.aplicarHuella(null)
      })
    return this.inicializando
  }

  /** Empieza a descargar/cargar el modelo sin esperar. */
  prepararModelo(): void {
    this.extractor.cargar().catch(() => undefined /* notificado por onErrorCarga */)
  }

  /** Vector de hablante de un audio mono 16 kHz (se prepara: sin silencios, nivel normalizado). */
  async extraer(audio: Float32Array): Promise<Float32Array> {
    const { audio: preparado } = prepararAudio(audio)
    if (!preparado.length) throw new Error('No se oye voz en la grabación.')
    return this.extractor.extraer(preparado)
  }

  /** Guarda la huella a partir de los vectores de las frases del registro. */
  async guardar(vectores: Float32Array[]): Promise<void> {
    if (vectores.length < 2) throw new Error('Hacen falta al menos dos frases.')
    const muestras = vectores.map((v) => Array.from(normalizarL2(v)))
    const h: Huella = {
      version: 1,
      modelo: MODELO_HUELLA,
      media: Array.from(mediaNormalizada(vectores)),
      muestras,
      consistencia: analizarConsistencia(vectores).consistencia,
      creada: this.deps.ahora?.() ?? Date.now()
    }
    await this.almacen.guardar(h)
    this.verificador.ultima = null
    this.aplicarHuella(h)
  }

  async borrar(): Promise<void> {
    await this.almacen.borrar()
    this.verificador.ultima = null
    this.aplicarHuella(null)
  }

  /** Similitud de un audio con la huella (para «Probar»). */
  async comparar(audio: Float32Array): Promise<number> {
    if (!this.huella) throw new Error('Aún no has registrado tu voz.')
    return coseno(await this.extraer(audio), this.huella.media)
  }

  setNoObedecerSiFalla(valor: boolean): void {
    guardarNoObedecerSiFalla(valor)
    this.poner({ noObedecerSiFalla: valor })
  }

  /** Verificación de un comando (nunca lanza). */
  async verificar(audio: Float32Array, ajustes: AjustesVerificacion): Promise<ResultadoVerificacion> {
    if (!ajustes.enabled) return { tipo: 'omitida' }
    await this.inicializar()
    return this.verificador.verificar(audio, ajustes)
  }

  destruir(): void {
    this.extractorInterno?.destruir()
    this.extractorInterno = null
    this.poner({ modeloListo: false, cargaModelo: 0 })
  }
}
