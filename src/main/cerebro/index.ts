/**
 * Cerebro de Zenpas: proveedores de IA, motor local embebido, detección de servidores locales
 * y orquestador con herramientas.
 */
import { inventarioActual } from '../herramientas/integradas/inventarioApps'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { BrainEvent, DownloadProgress, LocalModelCatalogEntry, ModelInfo, OrbState, ProviderConfig } from '@shared/types'
import type { ConversationStore, MemoryStore, SettingsStore, ToolRegistry } from '../contratos'
import { autoTitle } from './contexto'
import { networkError, ProviderError, systemErrorCode, userMessage } from './errores'
import { LocalEngine, createLocalProvider } from './local/motor'
import { listProviderModels, needsKey } from './modelos'
import { descargarModeloOllama, detectLocalServers, isEmbeddingModel, isLmStudioUp, isOllamaUp, liberarModeloOllama, listOllamaTags, precargarModeloOllama, ollamaRoot, pickFirstChatModel, startOllama } from './ollama'
import { runTurn, type AgentDeps } from './orquestador'
import { esLocal, idAlternativo, idBase, ordenarCandidatos, type Candidato, type LimitesEspera } from './alternativas'
import { createAnthropicProvider } from './proveedores/anthropic'
import { createOllamaProvider, OLLAMA_KEEP_ALIVE, OLLAMA_NUM_CTX } from './proveedores/ollama'
import { createOpenAiProvider } from './proveedores/openai'
import { defaultFetch, type ChatProvider, type FetchLike } from './tipos'

export { startOllama, findOllamaExecutable } from './ollama'
export { LOCAL_CATALOG } from './catalogo'

export interface Brain {
  send(conversationId: string | null, text: string): Promise<{ conversationId: string }> // resuelve en cuanto empieza; la respuesta fluye por emit()
  stop(conversationId: string): void
  listModels(providerId: string): Promise<ModelInfo[]>
  /** descarga un modelo en el Ollama del proveedor; el progreso llega como DownloadProgress con id «ollama:<modelo>» */
  pullModel(providerId: string, model: string): Promise<void>
  testProvider(providerId: string): Promise<{ ok: boolean; message: string; latencyMs?: number }>
  local: {
    catalog(): Promise<LocalModelCatalogEntry[]>
    installed(): Promise<{ id: string; file: string; sizeBytes: number }[]>
    download(id: string): Promise<void>
    cancelDownload(id: string): Promise<void>
    remove(id: string): Promise<void>
  }
  detectServers(): Promise<{ ollama: boolean; lmstudio: boolean }>
  /** VRAM de la tarjeta gráfica dedicada en GB (undefined si no hay o no se sabe) */
  vramGB(): Promise<number | undefined>
  /**
   * Carga ya el modelo del cerebro activo (al arrancar, al cambiarlo y al oír la palabra de
   * activación) para que la respuesta no espere los 10-40 s de carga. No lanza errores.
   */
  precalentar(): Promise<void>
  /**
   * Si el cerebro es el motor local y la tarjeta gráfica es pequeña (≤ 8 GB), descarga su modelo para dejar
   * sitio al de visión de Ollama (caso real: 2.ª «¿qué ves?» sin respuesta con 5,6 de 6 GB ocupados).
   * La siguiente respuesta lo vuelve a cargar.
   */
  /** true si la GPU es pequeña y el cerebro es el motor local: el modelo de visión debe soltarla al acabar */
  liberarGpuParaVision(): Promise<boolean>
  dispose(): Promise<void>
}

export interface BrainDeps {
  settings: SettingsStore
  tools: ToolRegistry
  memory: MemoryStore
  conversations: ConversationStore
  setOrb(s: OrbState): void
  emit(e: BrainEvent): void
  emitProgress(p: DownloadProgress): void
}

/** Opciones internas para tests (fetch falso, motor local falso, etc.). */
export interface BrainInternals {
  fetch?: FetchLike
  localEngine?: LocalEngine
  /** sustituye la creación de proveedores (tests del orquestador) */
  providerFactory?: (config: ProviderConfig) => ChatProvider
  /** desactiva el arranque automático de Ollama */
  autoStartOllama?: boolean
  /** tiempos del vigilante de respuesta (tests) */
  limites?: LimitesEspera
}

export function createBrain(deps: BrainDeps, internals: BrainInternals = {}): Brain {
  const fetchFn: FetchLike = internals.fetch ?? defaultFetch
  const engine = internals.localEngine ?? new LocalEngine({ dataDir: deps.settings.dataDir, emitProgress: deps.emitProgress })
  const running = new Map<string, AbortController>()
  const noToolsModels = new Set<string>()
  /** modelo elegido automáticamente para Ollama / LM Studio cuando el usuario no eligió ninguno */
  const autoModels = new Map<string, string>()

  const providerConfig = (id: string): ProviderConfig => {
    const p = deps.settings.getProvider(id) ?? deps.settings.get().providers.find((x) => x.id === id)
    if (!p) throw new ProviderError('config', `No existe el proveedor "${id}".`)
    return p
  }

  const autoModelFor = (config: ProviderConfig) => async (signal?: AbortSignal): Promise<string> => {
    const cached = autoModels.get(config.id)
    if (cached) return cached
    let model: string | null = null
    if (config.kind === 'ollama') {
      let tags
      try {
        tags = await listOllamaTags(ollamaRoot(config.baseUrl), fetchFn, signal)
      } catch (e) {
        throw networkError(e, config)
      }
      model = pickFirstChatModel(tags)
      if (!model) {
        throw new ProviderError('config', 'Ollama está en marcha pero no tiene modelos. Descarga uno, por ejemplo con "ollama pull qwen3:4b", o elige otro proveedor.')
      }
    } else {
      const list = await listProviderModels(config, { fetch: fetchFn, apiKey: deps.settings.getApiKey(config.id), signal })
      model = list.find((m) => !/embed/i.test(m.id))?.id ?? null
      if (!model) throw new ProviderError('config', `${config.name} no tiene ningún modelo cargado. Carga uno y vuelve a intentarlo.`)
    }
    autoModels.set(config.id, model)
    return model
  }

  const createProvider = (config: ProviderConfig): ChatProvider => {
    if (internals.providerFactory) return internals.providerFactory(config)
    const apiKey = deps.settings.getApiKey(config.id)
    switch (config.kind) {
      case 'local':
        return createLocalProvider(config, engine)
      case 'anthropic':
        return createAnthropicProvider({ config, apiKey, fetch: fetchFn })
      default: {
        if (needsKey(config) && !apiKey) {
          // devolvemos un proveedor que falla con un mensaje claro
          return {
            config,
            historyBudget: 0,
            resolveModel: async () => config.model,
            chat: async () => {
              throw new ProviderError('config', `Falta la clave API de ${config.name}. Añádela en Ajustes → Cerebro o elige otro proveedor.`)
            }
          }
        }
        if (config.kind === 'ollama') {
          // API nativa: permite fijar el tamaño de contexto (el endpoint /v1 recorta el prompt en silencio)
          const root = ollamaRoot(config.baseUrl)
          const cfgOllama = { ...config, baseUrl: `${root}/v1` }
          return createOllamaProvider({ config: cfgOllama, root, fetch: fetchFn, autoModel: autoModelFor(cfgOllama) })
        }
        const baseUrl = config.baseUrl
        const cfg = { ...config, baseUrl }
        return createOpenAiProvider({
          config: cfg,
          apiKey,
          fetch: fetchFn,
          autoModel: config.kind === 'lmstudio' ? autoModelFor(cfg) : undefined
        })
      }
    }
  }

  /** ¿Se puede usar este proveedor como alternativa ahora mismo? */
  const isAvailable = async (p: ProviderConfig): Promise<boolean> => {
    if (!p.enabled) return false
    try {
      switch (p.kind) {
        case 'local':
          return (await engine.installed()).length > 0 && (await engine.module().then(() => true, () => false))
        case 'ollama':
          if (!(await isOllamaUp({ fetch: fetchFn, ollamaBaseUrl: p.baseUrl }))) return false
          return Boolean(p.model) || pickFirstChatModel(await listOllamaTags(ollamaRoot(p.baseUrl), fetchFn)) !== null
        case 'lmstudio':
          return isLmStudioUp({ fetch: fetchFn, lmstudioBaseUrl: p.baseUrl })
        case 'omniroute':
        case 'custom':
          return Boolean(p.model && p.baseUrl)
        default:
          return Boolean(p.model) && Boolean(deps.settings.getApiKey(p.id))
      }
    } catch {
      return false
    }
  }

  /** modelos que se colgaron o tardaron demasiado hace poco: los siguientes turnos empiezan con otro */
  const lentos = new Map<string, number>()
  const LENTO_MS = 10 * 60_000

  /** modelo real de un proveedor (el elegido o el que se eligió solo) */
  const modeloDe = (c: ProviderConfig): string => c.model || autoModels.get(c.id) || ''

  /** Modelos de chat instalados en el Ollama de un proveedor, con su tamaño (vacío si no responde). */
  const modelosOllama = async (c: ProviderConfig): Promise<{ name: string; size?: number }[]> => {
    try {
      const tags = await listOllamaTags(ollamaRoot(c.baseUrl), fetchFn)
      return tags.filter((t) => !isEmbeddingModel(t.name, t.details?.families)).map((t) => ({ name: t.name, size: t.size }))
    } catch {
      return []
    }
  }

  const nextFallback: AgentDeps['nextFallback'] = async (tried, motivo = 'caido', actual) => {
    const providers = deps.settings.get().providers.filter((p) => p.enabled)
    const candidatos: Candidato[] = []
    let candidatoActual: Candidato | undefined
    for (const p of providers) {
      const esActual = actual && idBase(actual.config.id) === p.id
      if (p.kind === 'ollama' && motivo !== 'caido') {
        // además del modelo configurado, cualquier otro modelo instalado en ese Ollama
        const modelos = await modelosOllama(p)
        const elegido = esActual ? modeloDe(actual.config) : modeloDe(p)
        for (const m of modelos) {
          const config = m.name === p.model || (!p.model && m.name === elegido && !esActual) ? p : { ...p, id: idAlternativo(p.id, m.name), model: m.name, name: `${p.name} (${m.name})` }
          if (esActual && m.name === elegido) candidatoActual = { config: actual.config, tamano: m.size }
          else candidatos.push({ config, tamano: m.size })
        }
        if (!modelos.length && !esActual && (await isAvailable(p))) candidatos.push({ config: p })
        continue
      }
      if (esActual) continue
      candidatos.push({ config: p })
    }
    // el modelo local aún se está cargando en la tarjeta gráfica: cargar otro modelo local a la vez la
    // deja sin memoria y ninguno responde (caso real 0.3.10: qwen3.5 cargando + motor local + qwen3-vl,
    // un «hola» sin respuesta 6 minutos). Mientras carga, solo vale la nube; si no hay, se sigue esperando.
    const cargandoLocal = motivo === 'lento' && Boolean(actual) && esLocal(actual!.config) && (calentando !== null || !calentado.clave)
    const orden = ordenarCandidatos(
      candidatos.filter((c) => !tried.has(c.config.id) && !(cargandoLocal && esLocal(c.config))),
      motivo,
      candidatoActual ?? (actual ? { config: actual.config } : undefined)
    )
    const elegir = async (c: Candidato): Promise<ChatProvider> => {
      // antes de cargar otro modelo local, se libera el que se colgó (comparten la tarjeta gráfica)
      if (motivo === 'lento' && actual?.config.kind === 'ollama' && esLocal(c.config)) {
        await liberarModeloOllama(ollamaRoot(actual.config.baseUrl), modeloDe(actual.config), fetchFn).catch(() => undefined)
      }
      return createProvider(c.config)
    }
    for (const c of orden) {
      // los que ya se probaron o se colgaron hace poco van al final de la cola
      if (lentoReciente(c.config.id)) continue
      if (c.config.id.includes('#') || (await isAvailable(c.config))) return elegir(c)
    }
    for (const c of orden) if (lentoReciente(c.config.id) && (c.config.id.includes('#') || (await isAvailable(c.config)))) return elegir(c)
    return null
  }

  const lentoReciente = (id: string): boolean => {
    const t = lentos.get(id)
    if (t === undefined) return false
    if (Date.now() - t > LENTO_MS) {
      lentos.delete(id)
      return false
    }
    return true
  }

  const agentDeps: AgentDeps = {
    tools: deps.tools,
    memory: deps.memory,
    conversations: deps.conversations,
    getSettings: () => deps.settings.get(),
    updateSettings: (patch) => {
      deps.settings.update(patch)
    },
    setOrb: deps.setOrb,
    emit: deps.emit,
    noToolsModels,
    appsInstaladas: () => inventarioActual()?.destacadas() ?? [],
    activeProvider: () => {
      const s = deps.settings.get()
      return createProvider(providerConfig(s.activeProviderId || 'local'))
    },
    nextFallback,
    ...(internals.limites ? { limites: () => internals.limites! } : {}),
    marcarLento: (id) => {
      lentos.set(id, Date.now())
    },
    esLento: lentoReciente,
    recover: async (provider) => {
      if (internals.autoStartOllama === false || provider.config.kind !== 'ollama') return false
      const r = await startOllama({ baseUrl: provider.config.baseUrl, fetch: fetchFn })
      if (!r.ok) console.warn('[zenpas]', r.message)
      return r.ok
    }
  }

  const send: Brain['send'] = async (conversationId, text) => {
    const clean = text.trim()
    let id = conversationId && deps.conversations.get(conversationId) ? conversationId : null
    if (!id) id = deps.conversations.create(autoTitle(clean))
    if (!clean) {
      deps.emit({ type: 'error', conversationId: id, error: 'El mensaje está vacío.' })
      return { conversationId: id }
    }
    // si ya había una respuesta en curso en esta conversación, la detenemos
    running.get(id)?.abort()
    const ctrl = new AbortController()
    running.set(id, ctrl)
    deps.conversations.append(id, { id: randomUUID(), role: 'user', content: clean, createdAt: Date.now() })
    const convId = id
    void runTurn(agentDeps, { conversationId: convId, userText: clean, signal: ctrl.signal })
      .catch((e) => {
        deps.emit({ type: 'error', conversationId: convId, error: userMessage(e) })
        deps.setOrb('error')
      })
      .finally(() => {
        if (running.get(convId) === ctrl) running.delete(convId)
      })
    return { conversationId: convId }
  }

  const stop: Brain['stop'] = (conversationId) => {
    running.get(conversationId)?.abort()
    running.delete(conversationId)
  }

  /** con Ollama apagado se intenta arrancar antes de decir que no está («Probar conexión», lista de modelos) */
  const asegurarOllama = async (config: ProviderConfig): Promise<void> => {
    if (config.kind !== 'ollama' || internals.autoStartOllama === false) return
    if (await isOllamaUp({ fetch: fetchFn, ollamaBaseUrl: config.baseUrl }).catch(() => false)) return
    const r = await startOllama({ baseUrl: config.baseUrl, fetch: fetchFn }).catch(() => null)
    if (r && !r.ok) throw new Error(r.message)
  }

  const listModels: Brain['listModels'] = async (providerId) => {
    const config = providerConfig(providerId)
    if (config.kind === 'local') {
      const installed = await engine.installed()
      const catalog = engine.catalog()
      return installed.map((m) => {
        const entry = catalog.find((c) => c.id === m.id)
        const info: ModelInfo = { id: m.id, name: entry?.name ?? m.id, sizeBytes: m.sizeBytes, free: true }
        if (entry?.description) info.description = entry.description
        return info
      })
    }
    await asegurarOllama(config)
    try {
      const vram = config.kind === 'ollama' ? await engine.detectarVram().catch(() => undefined) : undefined
      return await listProviderModels(config, { fetch: fetchFn, apiKey: deps.settings.getApiKey(config.id), vramGB: vram })
    } catch (e) {
      throw new Error(userMessage(e))
    }
  }

  const pullModel: Brain['pullModel'] = async (providerId, model) => {
    const config = providerConfig(providerId)
    if (config.kind !== 'ollama') throw new Error('Solo se pueden descargar modelos en Ollama.')
    const id = `ollama:${model}`
    let ultimo = 0
    try {
      await descargarModeloOllama(
        ollamaRoot(config.baseUrl),
        model,
        (hecho, total) => {
          const ahora = Date.now()
          if (ahora - ultimo < 250) return
          ultimo = ahora
          deps.emitProgress({ id, downloadedBytes: hecho, totalBytes: total, done: false })
        },
        fetchFn
      )
      deps.emitProgress({ id, downloadedBytes: 1, totalBytes: 1, done: true })
    } catch (e) {
      // un fallo de conexión («fetch failed») se explica: Ollama apagado, sin red…
      const error = e instanceof TypeError || systemErrorCode(e) ? userMessage(networkError(e, config)) : userMessage(e)
      deps.emitProgress({ id, downloadedBytes: 0, totalBytes: 0, done: true, error })
      throw new Error(error)
    }
  }

  const testProvider: Brain['testProvider'] = async (providerId) => {
    const started = Date.now()
    let config: ProviderConfig
    try {
      config = providerConfig(providerId)
    } catch (e) {
      return { ok: false, message: userMessage(e) }
    }
    try {
      if (config.kind === 'local') {
        const installed = await engine.installed()
        await engine.module()
        let gpu = ''
        try {
          gpu = await engine.gpuType()
        } catch {
          gpu = ''
        }
        const accel = gpu ? ` Aceleración: ${gpu === 'CPU' ? 'solo CPU' : gpu.toUpperCase()}.` : ''
        if (!installed.length) {
          return { ok: false, message: `El motor local funciona, pero no hay modelos descargados. Descarga uno del catálogo.${accel}`, latencyMs: Date.now() - started }
        }
        // qué modelo se usará de verdad: si el elegido se borró, se avisa (antes se usaba otro en silencio)
        const usado = basename(await engine.resolveModelPath(config.model))
        const aviso = (await engine.modeloConfiguradoDisponible(config.model))
          ? ''
          : ` Atención: el modelo elegido («${basename(config.model)}») ya no está descargado; elige otro en Motor local.`
        return {
          ok: !aviso,
          message: `Motor local listo con ${installed.length} modelo(s) instalado(s). Modelo en uso: ${usado}.${accel}${aviso}`,
          latencyMs: Date.now() - started
        }
      }
      if (needsKey(config) && !deps.settings.getApiKey(config.id)) {
        return { ok: false, message: `Falta la clave API de ${config.name}. Añádela y vuelve a probar.` }
      }
      await asegurarOllama(config)
      const models = await listProviderModels(config, { fetch: fetchFn, apiKey: deps.settings.getApiKey(config.id) })
      const latencyMs = Date.now() - started
      if ((config.kind === 'ollama' || config.kind === 'lmstudio') && !models.length) {
        const hint = config.kind === 'ollama' ? ' Descarga uno con "ollama pull qwen3:4b".' : ' Carga un modelo en LM Studio.'
        return { ok: false, message: `${config.name} responde, pero no tiene modelos.${hint}`, latencyMs }
      }
      let warning = ''
      if (config.model && models.length && !models.some((m) => m.id === config.model) && config.model !== 'openrouter/auto') {
        warning = ` Atención: el modelo "${config.model}" no aparece en la lista.`
      }
      return { ok: true, message: `Conectado a ${config.name}: ${models.length} modelo(s) disponibles.${warning}`, latencyMs }
    } catch (e) {
      return { ok: false, message: userMessage(e), latencyMs: Date.now() - started }
    }
  }

  const vramGB: Brain['vramGB'] = () => engine.detectarVram().catch(() => undefined)

  const liberarGpuParaVision: Brain['liberarGpuParaVision'] = async () => {
    try {
      const s = deps.settings.get()
      if (providerConfig(s.activeProviderId || 'local').kind !== 'local') return false
      const vram = await vramGB()
      if (vram !== undefined && vram > 8) return false
      if (await engine.liberarGpu()) {
        calentado = { clave: '', ts: 0 }
        console.info('[zenpas] visión: descargo el motor local para dejar la tarjeta gráfica al modelo de visión')
      }
      return true
    } catch {
      /* no es grave: la visión lo intenta igual */
      return false
    }
  }

  const detectServers: Brain['detectServers'] = async () => {
    const s = deps.settings.get()
    return detectLocalServers({
      fetch: fetchFn,
      ollamaBaseUrl: s.providers.find((p) => p.kind === 'ollama')?.baseUrl,
      lmstudioBaseUrl: s.providers.find((p) => p.kind === 'lmstudio')?.baseUrl
    })
  }

  /** clave del último modelo precalentado y cuándo (para no repetirlo en cada palabra de activación) */
  let calentado = { clave: '', ts: 0 }
  let calentando: Promise<void> | null = null
  /** Ollama descarga el modelo tras OLLAMA_KEEP_ALIVE sin uso: se recarga si pasó más de 25 min */
  const VIGENCIA_CALENTADO_MS = 25 * 60_000
  const precalentar: Brain['precalentar'] = async () => {
    if (calentando) return calentando
    calentando = (async () => {
      try {
        const s = deps.settings.get()
        const config = providerConfig(s.activeProviderId || 'local')
        if (config.kind !== 'local' && config.kind !== 'ollama') return // la nube no necesita cargar nada
        const clave = `${config.id}|${config.kind}|${config.model}|${config.baseUrl ?? ''}`
        if (calentado.clave === clave && Date.now() - calentado.ts < VIGENCIA_CALENTADO_MS) return
        const t0 = Date.now()
        let modelo = config.model
        if (config.kind === 'local') {
          await engine.precalentar(config.model)
          modelo = basename(await engine.resolveModelPath(config.model))
        } else {
          await asegurarOllama(config)
          const root = ollamaRoot(config.baseUrl)
          modelo = config.model || (await autoModelFor({ ...config, baseUrl: `${root}/v1` })())
          await precargarModeloOllama(root, modelo, fetchFn, OLLAMA_KEEP_ALIVE, undefined, OLLAMA_NUM_CTX)
        }
        calentado = { clave, ts: Date.now() }
        const ms = Date.now() - t0
        if (ms > 1500) console.info(`[zenpas] Cerebro listo: ${config.name} cargó ${modelo} en ${(ms / 1000).toFixed(1)} s`)
      } catch (e) {
        console.warn('[zenpas] No pude precargar el modelo del cerebro:', (e as Error)?.message ?? e)
      }
    })().finally(() => {
      calentando = null
    })
    return calentando
  }

  // si cambian los ajustes de un proveedor, olvidamos el modelo elegido automáticamente
  let principalAnterior = deps.settings.get().providers.find((p) => p.id === deps.settings.get().activeProviderId)
  const unsubscribe = deps.settings.onChange((s) => {
    autoModels.clear()
    const principal = s.providers.find((p) => p.id === s.activeProviderId)
    const antes = principalAnterior
    principalAnterior = principal
    // otro modelo en el mismo proveedor: se carga ya (si no, la primera orden espera la carga)
    if (principal && principal.id === antes?.id && principal.model !== antes.model && internals.autoStartOllama !== false) {
      setTimeout(() => void precalentar(), 300)
    }
    if (!principal || principal.id === antes?.id) return
    // al dejar Ollama, que suelte su modelo de la VRAM (si no, lo retiene ~5-15 min y el motor local no cabe)
    if (antes?.kind === 'ollama') {
      void liberarModeloOllama(ollamaRoot(antes.baseUrl), '', fetchFn).catch(() => undefined)
    }
    // al elegir Ollama como principal se arranca ya (y no con el primer mensaje, que fallaba por tiempo)
    if (principal.kind === 'ollama' && internals.autoStartOllama !== false) {
      void (async () => {
        if (!(await isOllamaUp({ fetch: fetchFn, ollamaBaseUrl: principal.baseUrl }).catch(() => false))) {
          await startOllama({ baseUrl: principal.baseUrl, fetch: fetchFn }).catch(() => undefined)
        }
      })()
    }
    // y se carga el modelo del nuevo principal (tras soltar el anterior de la VRAM)
    if (internals.autoStartOllama !== false) setTimeout(() => void precalentar(), 1500)
  })

  return {
    send,
    stop,
    listModels,
    pullModel,
    testProvider,
    local: {
      catalog: async () => {
        await engine.detectarVram()
        return engine.catalog()
      },
      installed: () => engine.installed(),
      download: (id) => engine.download(id),
      cancelDownload: (id) => engine.cancelDownload(id),
      remove: (id) => engine.remove(id)
    },
    detectServers,
    vramGB,
    precalentar,
    liberarGpuParaVision,
    async dispose() {
      unsubscribe()
      for (const c of running.values()) c.abort()
      running.clear()
      await engine.dispose()
    }
  }
}
