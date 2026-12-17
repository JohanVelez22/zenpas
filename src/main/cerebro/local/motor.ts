/**
 * Motor local embebido basado en node-llama-cpp: gestión de modelos GGUF (descarga, listado,
 * borrado) y generación con streaming y llamadas a funciones.
 *
 * node-llama-cpp se importa de forma dinámica para que un fallo al cargar el binario nativo
 * no impida arrancar la aplicación (el resto de proveedores siguen funcionando).
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import type { ChatModelFunctions, LlamaChat, LlamaContext, LlamaModel, Llama, ModelDownloader } from 'node-llama-cpp'
import type { DownloadProgress, LocalModelCatalogEntry, ProviderConfig, ToolCall } from '@shared/types'
import { catalogForRam, findCatalogEntry } from '../catalogo'
import { ProviderError } from '../errores'
import { toGbnfSchema, ToolNameMap } from '../formatoHerramientas'
import type { ChatProvider, ChatRequest, ChatResponse } from '../tipos'
import { toLlamaHistory } from './historial'

type LlamaModule = typeof import('node-llama-cpp')

export interface InstalledModel {
  id: string
  file: string
  sizeBytes: number
}

/** tamaño de contexto máximo que pedimos (se reduce automáticamente si no cabe) */
const MAX_CONTEXT = 8192

export interface LocalEngineOptions {
  dataDir: string
  emitProgress(p: DownloadProgress): void
  /** para tests: sustituye el import dinámico */
  loadModule?: () => Promise<LlamaModule>
  /** tiempo máximo para cargar un modelo y su contexto (por defecto 3 min) */
  tiempoCargaMs?: number
  /** tiempo máximo sin recibir texto del modelo (por defecto 4 min hasta el primero, 1 min entre trozos) */
  tiempoPrimerTokenMs?: number
  tiempoEntreTokensMs?: number
}

/** tras un cuelgue de la GPU, cuánto esperar antes de volver a probarla */
const REINTENTO_GPU_MS = 5 * 60_000

export class LocalEngine {
  readonly modelsDir: string
  private readonly indexFile: string
  private mod: LlamaModule | null = null
  private modError: Error | null = null
  private llama: Llama | null = null
  private model: LlamaModel | null = null
  private context: LlamaContext | null = null
  private chatSession: LlamaChat | null = null
  private loadedPath: string | null = null
  /** VRAM total de la GPU en GB (se conoce al iniciar el motor) */
  private vramGB: number | undefined
  /** la GPU se quedó sin memoria en esta sesión: se usa solo la CPU hasta reiniciar o cambiar de modelo */
  private soloCpu = false
  /** cuándo se pasó a la CPU porque la GPU se colgó (p. ej. tras hibernar); 0 = no fue por eso */
  private cpuPorCuelgueDesde = 0
  /** modelo que no cupo en la GPU (al elegir otro, se vuelve a probar la GPU) */
  private modeloSinVram: string | null = null
  /** capas en GPU fijadas tras quedarse sin VRAM (null = automático) */
  private capasGpu: number | null = null
  /** capas que se pusieron en la GPU en la última carga (-1: la carga falló y no se sabe) */
  private capasCargadas = -1
  /** modelo del que ya se avisó que va repartido entre GPU y CPU */
  private avisoParcial = ''
  private loading: Promise<LlamaChat> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private readonly downloads = new Map<string, { ctrl: AbortController; downloader?: ModelDownloader; promise: Promise<void> }>()

  constructor(private readonly opts: LocalEngineOptions) {
    this.modelsDir = join(opts.dataDir, 'modelos')
    this.indexFile = join(this.modelsDir, 'indice.json')
  }

  /* ───────────── Módulo nativo ───────────── */

  async module(): Promise<LlamaModule> {
    if (this.mod) return this.mod
    if (this.modError) throw this.modError
    try {
      this.mod = await (this.opts.loadModule ? this.opts.loadModule() : import('node-llama-cpp'))
      return this.mod
    } catch (e) {
      this.modError = new ProviderError(
        'config',
        `No se pudo cargar el motor local (node-llama-cpp): ${(e as Error).message}. Usa Ollama u otro proveedor mientras tanto.`,
        { cause: e }
      )
      throw this.modError
    }
  }

  private async getLlama(): Promise<Llama> {
    if (this.llama) return this.llama
    const mod = await this.module()
    if (this.soloCpu) {
      try {
        this.llama = await mod.getLlama({ gpu: false, build: 'never', logLevel: mod.LlamaLogLevel.error })
        return this.llama
      } catch (e) {
        throw new ProviderError('config', `El motor local no pudo iniciarse en la CPU: ${(e as Error).message}`, { cause: e })
      }
    }
    try {
      // gpu 'auto' prueba CUDA, Vulkan (y Metal en macOS) y si no, CPU. Nunca compilamos en el equipo del usuario.
      this.llama = await mod.getLlama({ gpu: 'auto', build: 'never', logLevel: mod.LlamaLogLevel.error })
    } catch (e) {
      try {
        this.llama = await mod.getLlama({ gpu: false, build: 'never', logLevel: mod.LlamaLogLevel.error })
      } catch {
        throw new ProviderError('config', `El motor local no pudo iniciarse en este equipo: ${(e as Error).message}`, { cause: e })
      }
    }
    return this.llama
  }

  /** ¿la GPU se quedó sin memoria y el motor pasó a la CPU? */
  get usandoSoloCpu(): boolean {
    return this.soloCpu
  }

  /** Descarta la GPU (sin VRAM libre) y prepara el motor para cargar el modelo en la CPU. */
  private async pasarACpu(modelPath?: string): Promise<void> {
    await this.unload()
    await this.llama?.dispose().catch(() => undefined)
    this.llama = null
    this.soloCpu = true
    this.modeloSinVram = modelPath ?? this.modeloSinVram
  }

  /**
   * Si el modo «solo CPU» lo provocó otro modelo (p. ej. el 8B no cupo en una GPU de 6 GB y el
   * usuario eligió después el 4B), se vuelve a la GPU: si no, el modelo nuevo iría igual de lento.
   */
  private async volverAGpuSiCambiaElModelo(modelPath: string): Promise<void> {
    if (this.capasGpu !== null && this.modeloSinVram && this.modeloSinVram !== modelPath) {
      this.capasGpu = null
      if (!this.soloCpu) this.modeloSinVram = null
    }
    if (!this.soloCpu || !this.modeloSinVram || this.modeloSinVram === modelPath) return
    await this.unload()
    await this.llama?.dispose().catch(() => undefined)
    this.llama = null
    this.soloCpu = false
    this.modeloSinVram = null
    this.capasGpu = null
  }

  /** número de capas del modelo (de la cabecera GGUF), 0 si no se puede leer */
  private async capasDelModelo(modelPath: string): Promise<number> {
    try {
      const mod = await this.module()
      const info = await mod.readGgufFileInfo(modelPath, { readTensorInfo: false, logWarnings: false })
      const n = Number((info.architectureMetadata as { block_count?: number } | undefined)?.block_count)
      return Number.isFinite(n) && n > 0 ? n + 1 : 0
    } catch {
      return 0
    }
  }

  /**
   * Tras quedarse sin VRAM: primero se prueba con la mitad de capas en la GPU (sigue siendo mucho
   * más rápido que la CPU) y, si tampoco cabe, solo CPU. Devuelve false si ya no queda a dónde bajar.
   */
  private async degradar(modelPath: string): Promise<boolean> {
    if (this.soloCpu) return false
    // si el modelo llegó a cargarse se parte de las capas que cupieron (con pocas, directamente CPU);
    // si falló al cargar no se sabe cuántas cupieron y se parte del total de capas del modelo
    let base = this.capasGpu ?? this.capasCargadas
    await this.unload()
    if (base < 0) base = await this.capasDelModelo(modelPath)
    if (base >= 8) {
      this.capasGpu = Math.floor(base / 2)
      this.modeloSinVram = modelPath
      console.warn(`[zenpas] La GPU se quedó sin memoria: reintento con ${this.capasGpu} capas en la GPU.`)
      return true
    }
    console.warn('[zenpas] La GPU no tiene memoria libre para el modelo: uso solo la CPU (irá más lento).')
    await this.pasarACpu(modelPath)
    return true
  }

  /** tipo de aceleración en uso ('cuda', 'vulkan', 'metal' o false = CPU) */
  async gpuType(): Promise<string> {
    const l = await this.getLlama()
    return l.gpu ? String(l.gpu) : 'CPU'
  }

  /* ───────────── Modelos instalados ───────────── */

  private ensureDir(): void {
    mkdirSync(this.modelsDir, { recursive: true })
  }

  private async readIndex(): Promise<Record<string, string>> {
    try {
      return JSON.parse(await readFile(this.indexFile, 'utf8')) as Record<string, string>
    } catch {
      return {}
    }
  }

  private async writeIndex(index: Record<string, string>): Promise<void> {
    this.ensureDir()
    const tmp = `${this.indexFile}.tmp`
    await writeFile(tmp, JSON.stringify(index, null, 2), 'utf8')
    await rename(tmp, this.indexFile)
  }

  async installed(): Promise<InstalledModel[]> {
    if (!existsSync(this.modelsDir)) return []
    const index = await this.readIndex()
    const fileToId = new Map(Object.entries(index).map(([id, f]) => [f, id]))
    const out: InstalledModel[] = []
    for (const name of readdirSync(this.modelsDir)) {
      if (!name.toLowerCase().endsWith('.gguf')) continue
      // de los modelos partidos solo se lista la primera parte
      const part = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(name)
      if (part && part[1] !== '00001') continue
      if (this.isDownloadingFile(name, index)) continue
      try {
        const st = statSync(join(this.modelsDir, name))
        if (!st.isFile()) continue
        out.push({ id: fileToId.get(name) ?? name.replace(/\.gguf$/i, ''), file: join(this.modelsDir, name), sizeBytes: st.size })
      } catch {
        /* archivo desaparecido */
      }
    }
    return out
  }

  private isDownloadingFile(name: string, index: Record<string, string>): boolean {
    for (const [id, dl] of this.downloads) {
      if (index[id] === name) return true
      if (dl.downloader && basename(dl.downloader.entrypointFilePath) === name) return true
    }
    return false
  }

  /**
   * Resuelve el modelo configurado (ruta absoluta, nombre de archivo o id del catálogo) a una ruta.
   * Si está vacío, usa el recomendado instalado o el primero.
   */
  async resolveModelPath(configured: string): Promise<string> {
    const list = await this.installed()
    const c = configured.trim()
    if (c) {
      const hit = this.buscarConfigurado(c, list)
      if (hit) return hit
      console.warn(`[zenpas] el modelo local elegido («${c}») no está instalado; se usa otro de los descargados`)
    }
    if (!list.length) {
      throw new ProviderError(
        'config',
        'No hay ningún modelo local descargado. Ve a Ajustes → Cerebro → "Zenpas Local" y descarga uno del catálogo (por ejemplo, Qwen3 4B), o elige otro proveedor.'
      )
    }
    const recommended = this.catalog().filter((e) => e.recommended).map((e) => e.id)
    return (list.find((m) => recommended.includes(m.id)) ?? list[0]!).file
  }

  private buscarConfigurado(c: string, list: InstalledModel[]): string | null {
    if (isAbsolute(c) && existsSync(c)) return c
    return list.find((m) => m.id === c || basename(m.file) === c || m.file === c)?.file ?? null
  }

  /** ¿El modelo elegido en los ajustes sigue instalado? (vacío = automático, siempre vale) */
  async modeloConfiguradoDisponible(configured: string): Promise<boolean> {
    const c = configured.trim()
    return !c || this.buscarConfigurado(c, await this.installed()) !== null
  }

  /* ───────────── Descargas ───────────── */

  /** Averigua la VRAM de la GPU (sin cargar ningún modelo) para afinar la recomendación. */
  async detectarVram(): Promise<number | undefined> {
    if (this.vramGB !== undefined) return this.vramGB
    try {
      const llama = await this.getLlama()
      if (!llama.gpu) return undefined
      const v = await llama.getVramState()
      if (v.unifiedSize > 0) return undefined
      this.vramGB = v.total / 1024 ** 3
    } catch {
      /* sin motor nativo: se recomienda solo por RAM */
    }
    return this.vramGB
  }

  /** catálogo con el modelo recomendado según la RAM y la VRAM de este equipo */
  catalog(): LocalModelCatalogEntry[] {
    return catalogForRam(totalmem() / 1024 ** 3, this.vramGB)
  }

  download(id: string): Promise<void> {
    const existing = this.downloads.get(id)
    if (existing) return existing.promise
    const entry = findCatalogEntry(id)
    if (!entry) return Promise.reject(new Error(`El modelo "${id}" no está en el catálogo.`))
    const ctrl = new AbortController()
    const record: { ctrl: AbortController; downloader?: ModelDownloader; promise: Promise<void> } = { ctrl, promise: Promise.resolve() }
    record.promise = this.runDownload(entry, record).finally(() => this.downloads.delete(id))
    this.downloads.set(id, record)
    return record.promise
  }

  private async runDownload(entry: LocalModelCatalogEntry, record: { ctrl: AbortController; downloader?: ModelDownloader }): Promise<void> {
    const emit = this.opts.emitProgress
    let lastEmit = 0
    let total = Math.round(entry.sizeGB * 1024 ** 3)
    let downloaded = 0
    emit({ id: entry.id, downloadedBytes: 0, totalBytes: total, done: false })
    try {
      this.ensureDir()
      const mod = await this.module()
      const downloader = await mod.createModelDownloader({
        modelUri: entry.uri,
        dirPath: this.modelsDir,
        showCliProgress: false,
        skipExisting: true,
        deleteTempFileOnCancel: false,
        parallelDownloads: 4,
        onProgress: ({ totalSize, downloadedSize }) => {
          total = totalSize || total
          downloaded = downloadedSize
          const now = Date.now()
          if (now - lastEmit >= 250) {
            lastEmit = now
            emit({ id: entry.id, downloadedBytes: downloadedSize, totalBytes: total, done: false })
          }
        }
      })
      record.downloader = downloader
      if (record.ctrl.signal.aborted) throw new DOMException('cancelado', 'AbortError')
      const path = await downloader.download({ signal: record.ctrl.signal })
      const index = await this.readIndex()
      index[entry.id] = basename(path)
      await this.writeIndex(index)
      const size = statSync(path).size
      emit({ id: entry.id, downloadedBytes: size, totalBytes: size, done: true })
    } catch (e) {
      if (record.ctrl.signal.aborted) {
        emit({ id: entry.id, downloadedBytes: downloaded, totalBytes: total, done: true, error: 'Descarga cancelada.' })
        return
      }
      const msg = friendlyDownloadError(e)
      emit({ id: entry.id, downloadedBytes: downloaded, totalBytes: total, done: true, error: msg })
      throw new Error(msg)
    }
  }

  async cancelDownload(id: string): Promise<void> {
    const d = this.downloads.get(id)
    if (!d) return
    d.ctrl.abort()
    try {
      await d.downloader?.cancel({ deleteTempFile: true })
    } catch {
      /* ya cancelado */
    }
    await d.promise.catch(() => undefined)
  }

  async remove(id: string): Promise<void> {
    await this.cancelDownload(id)
    const list = await this.installed()
    const target = list.find((m) => m.id === id || basename(m.file) === id)
    if (!target) return
    // por la cola: si el modelo está respondiendo, se espera a que termine antes de liberarlo
    if (this.loadedPath === target.file) await this.serialize(async () => (this.loadedPath === target.file ? this.unload() : undefined))
    const name = basename(target.file)
    const part = /^(.*)-00001-of-(\d{5})\.gguf$/i.exec(name)
    if (part) {
      for (const f of readdirSync(this.modelsDir)) {
        if (f.startsWith(`${part[1]}-`) && f.toLowerCase().endsWith('.gguf')) await rm(join(this.modelsDir, f), { force: true })
      }
    } else {
      await rm(target.file, { force: true })
    }
    const index = await this.readIndex()
    for (const [k, v] of Object.entries(index)) if (v === name) delete index[k]
    await this.writeIndex(index)
  }

  /* ───────────── Inferencia ───────────── */

  private async ensureChat(modelPath: string): Promise<LlamaChat> {
    if (this.chatSession && this.loadedPath === modelPath && !this.chatSession.disposed) return this.chatSession
    if (this.loading) {
      const c = await this.loading.catch(() => null)
      if (c && this.loadedPath === modelPath) return c
    }
    this.loading = (async () => {
      await this.unload()
      await this.volverAGpuSiCambiaElModelo(modelPath)
      const mod = await this.module()
      for (;;) {
        try {
          const llama = await this.getLlama()
          await conTiempo(this.cargar(llama, modelPath), this.opts.tiempoCargaMs ?? 180_000, 'cargar el modelo')
          break
        } catch (e) {
          if (e instanceof TiempoAgotado) {
            // el motor nativo se quedó colgado (visto con Vulkan sin memoria): se abandona y se usa la CPU
            this.abandonar()
            if (this.soloCpu) throw new ProviderError('config', 'El modelo local tardó demasiado en cargar. Prueba con un modelo más pequeño en Ajustes → Cerebro.', { cause: e })
            console.warn('[zenpas] El motor local no terminó de cargar en la GPU: uso solo la CPU (irá más lento).')
            this.soloCpu = true
            this.cpuPorCuelgueDesde = Date.now()
            this.modeloSinVram = modelPath
            continue
          }
          await this.unload()
          const memoria = e instanceof mod.InsufficientMemoryError || esErrorDeMemoria(e)
          if (!memoria) throw new ProviderError('config', `No se pudo cargar el modelo local (${basename(modelPath)}): ${(e as Error).message}`, { cause: e })
          // la tarjeta gráfica no tiene VRAM suficiente: menos capas en la GPU y, si no, CPU
          if (!(await this.degradar(modelPath))) {
            throw new ProviderError('config', 'El modelo local no cabe ni en la tarjeta gráfica ni en la memoria de este equipo. Descarga uno más pequeño en Ajustes → Cerebro.', { cause: e })
          }
        }
      }
      const model = this.model as LlamaModel | null
      const context = this.context as LlamaContext | null
      if (!model || !context) throw new ProviderError('config', `No se pudo cargar el modelo local (${basename(modelPath)}).`)
      let wrapper: ReturnType<typeof mod.resolveChatWrapper> | 'auto' = 'auto'
      try {
        // en Qwen3 desactivamos el "pensamiento" largo: para voz importa la latencia
        wrapper = mod.resolveChatWrapper(model, { customWrapperSettings: { qwen: { thoughts: 'discourage' } } })
      } catch {
        wrapper = 'auto'
      }
      this.chatSession = new mod.LlamaChat({ contextSequence: context.getSequence(), chatWrapper: wrapper ?? 'auto' })
      this.loadedPath = modelPath
      return this.chatSession
    })()
    try {
      return await this.loading
    } finally {
      this.loading = null
    }
  }

  private async cargar(llama: Llama, modelPath: string): Promise<void> {
    // en automático se reserva VRAM para el contexto completo: si no, los pesos llenan la GPU y luego
    // no caben los búferes de cálculo (caso real en una RTX 4050 de 6 GB con Qwen3 8B)
    const gpuLayers = this.soloCpu ? 0 : (this.capasGpu ?? { fitContext: { contextSize: MAX_CONTEXT } })
    this.capasCargadas = -1
    this.model = await llama.loadModel({ modelPath, gpuLayers })
    this.capasCargadas = this.model.gpuLayers
    // con la GPU justa, un contexto más pequeño deja margen para los búferes de cálculo
    const max = this.capasGpu !== null ? Math.min(4096, MAX_CONTEXT) : MAX_CONTEXT
    this.context = await this.model.createContext({ contextSize: { max } })
    // avisar (una vez por modelo) si no cabe entero en la GPU: así se entiende por qué va más lento
    if (!this.soloCpu && this.capasCargadas >= 0 && this.avisoParcial !== modelPath) {
      const total = await this.capasDelModelo(modelPath).catch(() => -1)
      if (total > 0 && this.capasCargadas < total) {
        this.avisoParcial = modelPath
        console.warn(
          `[zenpas] El modelo ${basename(modelPath)} no cabe entero en la tarjeta gráfica: ${this.capasCargadas} de ${total} capas van en la GPU y el resto en la CPU (responderá más lento). Un modelo más pequeño irá más rápido.`
        )
      }
    }
  }

  /**
   * Libera la tarjeta gráfica (para que quepa el modelo de visión de Ollama en GPUs de 6 GB) esperando
   * a que termine la respuesta en curso. Devuelve true si había un modelo cargado.
   */
  async liberarGpu(): Promise<boolean> {
    if (!this.model) return false
    await this.serialize(() => this.unload())
    return true
  }

  async unload(): Promise<void> {
    const chat = this.chatSession
    const ctx = this.context
    const model = this.model
    this.chatSession = null
    this.context = null
    this.model = null
    this.loadedPath = null
    try {
      chat?.dispose()
    } catch {
      /* ignorar */
    }
    // con un motor nativo colgado, dispose() puede no terminar nunca: no se espera más de 10 s
    await conTiempo(ctx?.dispose() ?? Promise.resolve(), 10_000, 'liberar el contexto').catch(() => undefined)
    await conTiempo(model?.dispose() ?? Promise.resolve(), 10_000, 'liberar el modelo').catch(() => undefined)
  }

  /** Suelta un motor colgado sin esperarlo: la próxima carga crea uno nuevo. */
  private abandonar(): void {
    const { chatSession: chat, context: ctx, model } = this
    const llama = this.llama
    this.chatSession = null
    this.context = null
    this.model = null
    this.loadedPath = null
    this.llama = null
    this.loading = null
    try {
      chat?.dispose()
    } catch {
      /* ignorar */
    }
    void ctx?.dispose().catch(() => undefined)
    void model?.dispose().catch(() => undefined)
    void llama?.dispose().catch(() => undefined)
  }

  async dispose(): Promise<void> {
    for (const id of [...this.downloads.keys()]) await this.cancelDownload(id)
    await this.unload()
    await this.llama?.dispose().catch(() => undefined)
    this.llama = null
  }

  /**
   * Si se pasó a la CPU porque la GPU se colgó (pasa al volver de hibernar), a los 5 min se prueba
   * otra vez la GPU: si no, el motor quedaba lento para siempre hasta reiniciar Zenpas.
   */
  private async reintentarGpuTrasCuelgue(): Promise<void> {
    if (!this.soloCpu || !this.cpuPorCuelgueDesde || Date.now() - this.cpuPorCuelgueDesde < REINTENTO_GPU_MS) return
    console.warn('[zenpas] Vuelvo a probar el motor local en la GPU (antes se había colgado).')
    await this.unload()
    await this.llama?.dispose().catch(() => undefined)
    this.llama = null
    this.soloCpu = false
    this.modeloSinVram = null
    this.capasGpu = null
    this.cpuPorCuelgueDesde = 0
  }

  /** Carga el modelo (si no lo está) sin generar nada, para que la primera orden no espere. */
  async precalentar(configured: string): Promise<void> {
    const modelPath = await this.resolveModelPath(configured)
    if (this.chatSession && this.loadedPath === modelPath && !this.chatSession.disposed) return
    await this.serialize(async () => {
      await this.ensureChat(modelPath)
    })
  }

  /** Ejecuta las generaciones de una en una (el contexto tiene una sola secuencia). */
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  async generate(config: ProviderConfig, req: ChatRequest): Promise<ChatResponse> {
    const modelPath = await this.resolveModelPath(config.model)
    return this.serialize(async () => {
      if (req.signal.aborted) return { text: '', toolCalls: [], stopReason: 'abort' as const }
      await this.reintentarGpuTrasCuelgue()
      try {
        return await this.generarUnaVez(modelPath, config, req)
      } catch (e) {
        const fallo = e instanceof FalloGeneracion ? e : null
        if (!fallo) throw e
        if (req.signal.aborted) return { text: fallo.texto, toolCalls: [], stopReason: 'abort' }
        if (fallo.cause instanceof TiempoAgotado) {
          // el modelo dejó de responder (orbe «Pensando» para siempre): se abandona el motor y, si iba
          // por la GPU y aún no dijo nada, se reintenta una vez en la CPU
          this.abandonar()
          if (!this.soloCpu && !fallo.texto) {
            console.warn('[zenpas] El motor local dejó de responder en la GPU: reintento solo con la CPU.')
            this.soloCpu = true
            this.cpuPorCuelgueDesde = Date.now()
            this.modeloSinVram = modelPath
            try {
              return await this.generarUnaVez(modelPath, config, req)
            } catch (e2) {
              if (e2 instanceof FalloGeneracion) this.abandonar()
              if (req.signal.aborted) return { text: e2 instanceof FalloGeneracion ? e2.texto : '', toolCalls: [], stopReason: 'abort' }
              throw e2 instanceof FalloGeneracion ? new ProviderError('unknown', 'El motor local dejó de responder. Prueba con un modelo más pequeño en Ajustes → Cerebro.', { cause: e2.cause }) : e2
            }
          }
          throw new ProviderError('unknown', 'El motor local dejó de responder. Prueba con un modelo más pequeño en Ajustes → Cerebro.', { cause: fallo.cause })
        }
        // tras un fallo el contexto puede quedar con la caché KV a medias ("Eval has failed" en
        // todas las órdenes siguientes): se descarta y la próxima generación lo crea de nuevo
        await this.unload()
        let ultimo = fallo
        // sin VRAM al evaluar: se reintenta con menos capas en la GPU y, si no, en la CPU
        while (esErrorDeMemoria(ultimo.cause) && !ultimo.texto && (await this.degradar(modelPath))) {
          try {
            return await this.generarUnaVez(modelPath, config, req)
          } catch (e2) {
            if (!(e2 instanceof FalloGeneracion)) throw e2
            await this.unload()
            if (req.signal.aborted) return { text: e2.texto, toolCalls: [], stopReason: 'abort' }
            ultimo = e2
          }
        }
        if (ultimo !== fallo) {
          throw new ProviderError('unknown', `El motor local falló al generar: ${(ultimo.cause as Error)?.message ?? ultimo.message}`, { cause: ultimo.cause })
        }
        throw new ProviderError('unknown', `El motor local falló al generar: ${(fallo.cause as Error)?.message ?? fallo.message}`, { cause: fallo.cause })
      }
    })
  }

  private async generarUnaVez(modelPath: string, config: ProviderConfig, req: ChatRequest): Promise<ChatResponse> {
    const chat = await this.ensureChat(modelPath)
    const withTools = req.tools.length > 0
    const names = new ToolNameMap(req.tools)
    const functions: Record<string, { description: string; params: unknown }> = {}
    for (const t of req.tools) functions[names.safe(t.name)] = { description: t.description, params: toGbnfSchema(t.parameters) }
    const history = toLlamaHistory(req.system, req.messages.map((m) => (m.toolCalls ? { ...m, toolCalls: m.toolCalls.map((c) => ({ ...c, name: names.safe(c.name) })) } : m)), withTools)
    let text = ''
    let vigilante: ReturnType<typeof setTimeout> | undefined
    let rechazar: (e: Error) => void = () => undefined
    const atasco = new Promise<never>((_, reject) => {
      rechazar = reject
    })
    const vigilar = (ms: number): void => {
      clearTimeout(vigilante)
      vigilante = setTimeout(() => rechazar(new TiempoAgotado('generar la respuesta')), ms)
    }
    vigilar(this.opts.tiempoPrimerTokenMs ?? 240_000)
    try {
      const res = await Promise.race([atasco, chat.generateResponse(history, {
        ...(withTools ? { functions: functions as unknown as ChatModelFunctions, maxParallelFunctionCalls: 4 } : {}),
        signal: req.signal,
        stopOnAbortSignal: true,
        // sin «pensamiento» (Qwen3 y similares): en voz cada segundo de razonamiento oculto es un
        // segundo con el orbe «pensando» y sin respuesta
        budgets: { thoughtTokens: 0 },
        temperature: config.temperature ?? 0.7,
        maxTokens: config.maxTokens || 1024,
        onTextChunk: (chunk: string) => {
          text += chunk
          vigilar(this.opts.tiempoEntreTokensMs ?? 60_000)
          req.onToken(chunk)
        },
        // las llamadas a herramientas no emiten texto: también cuentan como progreso
        onFunctionCallParamsChunk: () => vigilar(this.opts.tiempoEntreTokensMs ?? 60_000)
      })])
      const calls: ToolCall[] = (res.functionCalls ?? []).map((fc, i) => ({
        id: `local_${Date.now().toString(36)}_${i}`,
        name: names.original(fc.functionName),
        arguments: (fc.params && typeof fc.params === 'object' ? fc.params : {}) as Record<string, unknown>
      }))
      const reason = res.metadata.stopReason
      return {
        text: res.response || text,
        toolCalls: calls,
        stopReason: calls.length ? 'tool_calls' : reason === 'abort' ? 'abort' : reason === 'maxTokens' ? 'length' : 'stop'
      }
    } catch (e) {
      throw new FalloGeneracion(text, e)
    } finally {
      clearTimeout(vigilante)
    }
  }
}

/** Una operación del motor nativo no terminó a tiempo (se considera colgada). */
export class TiempoAgotado extends Error {
  constructor(que: string) {
    super(`El motor local no respondió a tiempo al ${que}.`)
    this.name = 'TiempoAgotado'
  }
}

function conTiempo<T>(p: Promise<T>, ms: number, que: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new TiempoAgotado(que)), ms)
    })
  ]).finally(() => clearTimeout(t))
}

/** Error al generar, con el texto que llegó a emitirse antes del fallo. */
class FalloGeneracion extends Error {
  constructor(
    readonly texto: string,
    cause: unknown
  ) {
    super((cause as Error)?.message ?? String(cause), { cause })
  }
}

/** ¿El error es por falta de memoria (VRAM de la GPU o RAM)? */
export function esErrorDeMemoria(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e)
  return /OutOfDeviceMemory|OutOfHostMemory|out of (device |host )?memory|InsufficientMemory|failed to allocate|compute buffers|VRAM|cudaMalloc|insufficient memory/i.test(msg)
}

function friendlyDownloadError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/ENOSPC/i.test(msg)) return 'No queda espacio en disco para descargar el modelo.'
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|fetch failed|network/i.test(msg)) return 'No se pudo conectar con Hugging Face. Revisa tu conexión a internet.'
  if (/401|403|gated|token/i.test(msg)) return 'Hugging Face denegó la descarga (modelo restringido). Prueba otro modelo del catálogo.'
  if (/404|not found/i.test(msg)) return 'El archivo del modelo ya no existe en Hugging Face. Prueba otro modelo del catálogo.'
  return `La descarga falló: ${msg}`
}

/** Proveedor ChatProvider que usa el motor local. */
export function createLocalProvider(config: ProviderConfig, engine: LocalEngine): ChatProvider {
  return {
    config,
    historyBudget: 4_500,
    maxHerramientas: 8,
    resolveModel: async () => basename(await engine.resolveModelPath(config.model)),
    chat: (req) => engine.generate(config, req)
  }
}
