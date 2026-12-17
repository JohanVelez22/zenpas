/**
 * Cliente del worker de Piper: descargas con progreso, estado de las voces guardadas,
 * precarga y síntesis. No reproduce audio (eso lo hace el Locutor).
 */
import { MENSAJE_CANCELADO, type PeticionPiper, type RespuestaPiper } from './mensajesPiper'
import { archivosModelo, buscarVozNeural, VOCES_NEURALES, type VozNeural } from './vocesNeurales'

export interface EstadoVozNeural {
  id: string
  nombre: string
  acento: string
  genero: VozNeural['genero']
  calidad: VozNeural['calidad']
  tamanoMB: number
  descargada: boolean
  recomendada?: VozNeural['recomendada']
  descripcion: string
}

export interface AudioNeural {
  pcm: Float32Array
  frecuencia: number
}

export interface EventosVozNeural {
  /** progreso 0..1 de la descarga/carga de la voz en curso */
  onCarga(p: number): void
  /** lista de voces con su estado de descarga */
  onVoces(voces: EstadoVozNeural[]): void
}

/** Construye la lista pública de voces a partir de los modelos guardados. */
export function estadoVoces(modelosGuardados: Iterable<string>): EstadoVozNeural[] {
  const guardados = new Set(modelosGuardados)
  return VOCES_NEURALES.map((v) => ({
    id: v.id,
    nombre: v.nombre,
    acento: v.acento,
    genero: v.genero,
    calidad: v.calidad,
    tamanoMB: v.tamanoMB,
    descargada: guardados.has(v.modelo),
    recomendada: v.recomendada,
    descripcion: v.descripcion
  }))
}

interface Pendiente {
  resolver(r: RespuestaPiper): void
  rechazar(e: Error): void
  onProgreso?(p: number): void
}

export class ErrorCancelado extends Error {
  readonly cancelado = true
  constructor() {
    super(MENSAJE_CANCELADO)
  }
}

/** Petición sin id (Omit distributivo sobre la unión). */
type SinId<T> = T extends { id: number } ? Omit<T, 'id'> : never

export const esCancelacion = (e: unknown): boolean => Boolean((e as { cancelado?: boolean })?.cancelado)

/** Fábrica del worker (inyectable en pruebas). */
export type CrearWorker = () => Worker

const crearWorkerPiper: CrearWorker = () =>
  new Worker(new URL('./piper.worker.ts', import.meta.url), { type: 'module', name: 'zenpas-piper' })

export class ClienteVozNeural {
  private worker: Worker | null = null
  private pendientes = new Map<number, Pendiente>()
  private siguienteId = 1
  private guardados = new Set<string>()
  /** modelo cargado (sesión lista) en el worker */
  private cargado = ''
  private cargando: { modelo: string; promesa: Promise<void> } | null = null
  /** descargas en curso por modelo (para mostrar un único progreso) */
  private descargas = new Map<string, Promise<void>>()

  constructor(
    private readonly eventos: EventosVozNeural,
    private readonly crearWorker: CrearWorker = crearWorkerPiper
  ) {}

  /** Lista actual (también se emite por onVoces cuando cambia). */
  get voces(): EstadoVozNeural[] {
    return estadoVoces(this.guardados)
  }

  get modeloCargado(): string {
    return this.cargado
  }

  private asegurarWorker(): Worker {
    if (this.worker) return this.worker
    const w = this.crearWorker()
    w.onmessage = (e: MessageEvent<RespuestaPiper>) => this.recibir(e.data)
    w.onerror = (e) => {
      e.preventDefault?.()
      const m = `El proceso de voz neural falló: ${e.message || 'error desconocido'}`
      this.reiniciar(m)
    }
    this.worker = w
    return w
  }

  private reiniciar(motivo: string): void {
    this.worker?.terminate()
    this.worker = null
    this.cargado = ''
    this.cargando = null
    const err = new Error(motivo)
    for (const p of this.pendientes.values()) p.rechazar(err)
    this.pendientes.clear()
  }

  private recibir(r: RespuestaPiper): void {
    const p = this.pendientes.get(r.id)
    if (!p) return
    if (r.tipo === 'progreso') {
      p.onProgreso?.(r.progreso)
      return
    }
    this.pendientes.delete(r.id)
    if (r.tipo === 'error') p.rechazar(r.cancelado ? new ErrorCancelado() : new Error(r.mensaje))
    else p.resolver(r)
  }

  private pedir<T extends RespuestaPiper>(
    peticion: SinId<PeticionPiper>,
    onProgreso?: (p: number) => void
  ): Promise<T> {
    const id = this.siguienteId++
    return new Promise<T>((resolver, rechazar) => {
      this.pendientes.set(id, { resolver: resolver as (r: RespuestaPiper) => void, rechazar, onProgreso })
      try {
        this.asegurarWorker().postMessage({ ...peticion, id } as PeticionPiper)
      } catch (e) {
        this.pendientes.delete(id)
        rechazar(e as Error)
      }
    })
  }

  private actualizarGuardados(modelos: string[] | undefined): void {
    if (!modelos) return
    const nuevo = new Set(modelos)
    const igual = nuevo.size === this.guardados.size && [...nuevo].every((m) => this.guardados.has(m))
    if (igual) return
    this.guardados = nuevo
    this.eventos.onVoces(this.voces)
  }

  private voz(id: string): VozNeural {
    const v = buscarVozNeural(id)
    if (!v) throw new Error(`La voz neural «${id}» no existe.`)
    return v
  }

  /** Consulta qué voces están guardadas. */
  async refrescar(): Promise<EstadoVozNeural[]> {
    const r = await this.pedir<Extract<RespuestaPiper, { tipo: 'ok' }>>({ tipo: 'listar' })
    this.actualizarGuardados(r.modelos)
    return this.voces
  }

  /** Descarga y guarda una voz (sin cargarla). */
  descargar(id: string): Promise<void> {
    const v = this.voz(id)
    const enCurso = this.descargas.get(v.modelo)
    if (enCurso) return enCurso
    this.eventos.onCarga(0)
    const p = this.pedir<Extract<RespuestaPiper, { tipo: 'ok' }>>(
      { tipo: 'descargar', archivos: archivosModelo(v) },
      (x) => this.eventos.onCarga(x)
    )
      .then((r) => {
        this.actualizarGuardados(r.modelos)
        this.eventos.onCarga(1)
      })
      .finally(() => this.descargas.delete(v.modelo))
    this.descargas.set(v.modelo, p)
    return p
  }

  /** Borra una voz guardada (y la descarga de memoria si estaba cargada). */
  async borrar(id: string): Promise<void> {
    const v = this.voz(id)
    const r = await this.pedir<Extract<RespuestaPiper, { tipo: 'ok' }>>({ tipo: 'borrar', modelo: v.modelo })
    if (this.cargado === v.modelo) this.cargado = ''
    this.actualizarGuardados(r.modelos)
  }

  /** Descarga si hace falta y deja el modelo listo para sintetizar. */
  cargar(id: string): Promise<void> {
    const v = this.voz(id)
    if (this.cargado === v.modelo) return Promise.resolve()
    if (this.cargando?.modelo === v.modelo) return this.cargando.promesa
    this.eventos.onCarga(0)
    const promesa = this.pedir<Extract<RespuestaPiper, { tipo: 'ok' }>>(
      { tipo: 'cargar', archivos: archivosModelo(v) },
      (x) => this.eventos.onCarga(x)
    )
      .then((r) => {
        this.cargado = v.modelo
        this.actualizarGuardados(r.modelos)
        this.eventos.onCarga(1)
      })
      .finally(() => {
        if (this.cargando?.promesa === promesa) this.cargando = null
      })
    this.cargando = { modelo: v.modelo, promesa }
    return promesa
  }

  /** Sintetiza un trozo de texto. `escalaLongitud` = 1 / velocidad (ver parametrosSintesis). */
  async sintetizar(id: string, texto: string, escalaLongitud: number): Promise<AudioNeural> {
    const v = this.voz(id)
    const r = await this.pedir<Extract<RespuestaPiper, { tipo: 'audio' }>>(
      { tipo: 'sintetizar', archivos: archivosModelo(v), texto, escalaLongitud, locutor: v.locutor },
      (x) => this.eventos.onCarga(x)
    )
    this.cargado = v.modelo
    if (!this.guardados.has(v.modelo)) void this.refrescar().catch(() => undefined)
    return { pcm: r.pcm, frecuencia: r.frecuencia }
  }

  /** Descarta las síntesis en cola (al callar). */
  cancelar(): void {
    this.worker?.postMessage({ tipo: 'cancelar' } satisfies PeticionPiper)
  }

  /** Diagnóstico del worker (almacenamiento, ONNX). Solo para pruebas y soporte. */
  async diagnostico(modeloPrueba?: ArrayBuffer): Promise<Record<string, unknown>> {
    const r = await this.pedir<Extract<RespuestaPiper, { tipo: 'ok' }>>({ tipo: 'diagnostico', modeloPrueba })
    return r.info ?? {}
  }

  destruir(): void {
    this.reiniciar('La voz neural se ha cerrado.')
  }
}
