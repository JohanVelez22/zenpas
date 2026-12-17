import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrainEvent, OrbState } from '@shared/types'
import { createBrain } from '../../../src/main/cerebro'
import { LocalEngine } from '../../../src/main/cerebro/local/motor'
import type { ChatProvider } from '../../../src/main/cerebro/tipos'
import { connRefused, fakeTools, jsonResponse, memConversations, memMemory, memSettings, sseData, sseResponse, tick } from './utilidades'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function make(opts: { active?: string; keys?: Record<string, string>; fetch?: (url: string, init?: RequestInit) => Promise<Response>; providerFactory?: (c: any) => ChatProvider; files?: string[]; limites?: { primeraRespuestaMs: number; silencioMs: number } } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-cerebro-'))
  dirs.push(dataDir)
  if (opts.files) {
    mkdirSync(join(dataDir, 'modelos'), { recursive: true })
    for (const f of opts.files) writeFileSync(join(dataDir, 'modelos', f), 'gguf')
  }
  const settings = memSettings({ activeProviderId: opts.active ?? 'openai' }, opts.keys ?? {})
  ;(settings as { dataDir: string }).dataDir = dataDir
  const events: BrainEvent[] = []
  const orb: OrbState[] = []
  const conversations = memConversations()
  const engine = new LocalEngine({
    dataDir,
    emitProgress: () => {},
    loadModule: async () => {
      throw new Error('binario nativo no disponible en tests')
    }
  })
  const brain = createBrain(
    {
      settings,
      tools: fakeTools([], () => ({ ok: true, content: '' })),
      memory: memMemory(),
      conversations,
      setOrb: (s) => orb.push(s),
      emit: (e) => events.push(e),
      emitProgress: () => {}
    },
    { fetch: opts.fetch ?? (async () => { throw connRefused() }), localEngine: engine, providerFactory: opts.providerFactory, autoStartOllama: false, limites: opts.limites }
  )
  return { brain, events, orb, conversations, dataDir, settings }
}

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout esperando condición')
    await tick(5)
  }
}

describe('createBrain', () => {
  it('send crea la conversación con título automático y responde por eventos', async () => {
    const fetch = vi.fn(async () => sseResponse([sseData({ choices: [{ delta: { content: 'Hola, Johan.' } }] }), 'data: [DONE]\n\n']))
    const { brain, events, conversations, orb } = make({ keys: { openai: 'sk' }, fetch })
    const { conversationId } = await brain.send(null, 'Hola, ¿cómo estás hoy?')
    expect(conversations.get(conversationId)!.title).toBe('Hola, ¿cómo estás hoy?')
    await waitFor(() => events.some((e) => e.type === 'end'))
    expect(events[0]).toMatchObject({ type: 'start', conversationId })
    expect(conversations.get(conversationId)!.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Hola, ¿cómo estás hoy?'],
      ['assistant', 'Hola, Johan.']
    ])
    expect(orb).toEqual(['pensando', 'reposo'])
  })

  it('proveedor local sin modelos → error que explica cómo descargar uno', async () => {
    const { brain, events, orb } = make({ active: 'local' })
    await brain.send(null, 'hola')
    await waitFor(() => events.some((e) => e.type === 'error'))
    const err = events.find((e) => e.type === 'error') as Extract<BrainEvent, { type: 'error' }>
    expect(err.error).toMatch(/descarga uno del catálogo/i)
    expect(err.error).toMatch(/Ajustes/)
    expect(orb.at(-1)).toBe('error')
  })

  it('stop() detiene la respuesta en curso', async () => {
    let release: (() => void) | null = null
    const providerFactory = (config: any): ChatProvider => ({
      config,
      historyBudget: 1000,
      resolveModel: async () => 'm',
      chat: (req) =>
        new Promise((resolve) => {
          req.onToken('Pensando')
          release = () => resolve({ text: 'Pensando', toolCalls: [], stopReason: 'abort' })
          req.signal.addEventListener('abort', () => release?.())
        })
    })
    const { brain, events } = make({ providerFactory })
    const { conversationId } = await brain.send(null, 'cuenta hasta mil')
    await waitFor(() => release !== null)
    brain.stop(conversationId)
    await waitFor(() => events.some((e) => e.type === 'end'))
    expect((events.at(-1) as Extract<BrainEvent, { type: 'end' }>).message.content).toBe('Pensando')
  })

  it('testProvider: 401 → clave inválida, con latencia', async () => {
    const fetch = vi.fn(async () => jsonResponse({ error: { message: 'bad key' } }, 401))
    const { brain } = make({ keys: { openai: 'sk' }, fetch })
    const r = await brain.testProvider('openai')
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/clave API de OpenAI es inválida/)
    expect(typeof r.latencyMs).toBe('number')
  })

  it('testProvider: Ollama apagado → "Ollama no está en ejecución"', async () => {
    const { brain } = make()
    const r = await brain.testProvider('ollama')
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/Ollama no está en ejecución/) })
  })

  it('testProvider: OK con número de modelos', async () => {
    const fetch = vi.fn(async () => jsonResponse({ models: [{ name: 'qwen3:4b' }] }))
    const { brain } = make({ fetch })
    const r = await brain.testProvider('ollama')
    expect(r.ok).toBe(true)
    expect(r.message).toMatch(/1 modelo/)
  })

  it('testProvider: falta clave', async () => {
    const { brain } = make()
    expect((await brain.testProvider('groq')).message).toMatch(/Falta la clave API de Groq/)
  })

  it('Ollama sin modelo configurado usa el primero instalado', async () => {
    const bodies: any[] = []
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/tags')) return jsonResponse({ models: [{ name: 'nomic-embed-text' }, { name: 'llama3.2:3b' }] })
      bodies.push({ url, ...JSON.parse(init!.body as string) })
      return new Response(JSON.stringify({ message: { role: 'assistant', content: 'ok' }, done: true }) + '\n', { headers: { 'content-type': 'application/x-ndjson' } })
    })
    const { brain, events } = make({ active: 'ollama', fetch })
    await brain.send(null, 'hola')
    await waitFor(() => events.some((e) => e.type === 'end' || e.type === 'error'))
    expect(events.find((e) => e.type === 'error')).toBeUndefined()
    expect(bodies[0].model).toBe('llama3.2:3b')
    // API nativa con contexto amplio (el endpoint /v1 recortaba el prompt en silencio)
    expect(bodies[0].url).toBe('http://127.0.0.1:11434/api/chat')
    expect(bodies[0].options.num_ctx).toBe(8192)
    expect((events.at(-1) as Extract<BrainEvent, { type: 'end' }>).message.content).toBe('ok')
  })

  it('local.installed lista los .gguf de la carpeta de modelos', async () => {
    const { brain, dataDir } = make({ files: ['Qwen3-4B-Instruct-2507-Q4_K_M.gguf', 'notas.txt'] })
    const list = await brain.local.installed()
    expect(list).toEqual([{ id: 'Qwen3-4B-Instruct-2507-Q4_K_M', file: join(dataDir, 'modelos', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'), sizeBytes: 4 }])
    expect((await brain.local.catalog()).length).toBeGreaterThanOrEqual(3)
  })

  it('detectServers usa las URLs configuradas', async () => {
    const fetch = vi.fn(async (url: string) => (url.includes('11434') ? jsonResponse({ version: '1' }) : Promise.reject(connRefused())))
    const { brain } = make({ fetch })
    expect(await brain.detectServers()).toEqual({ ollama: true, lmstudio: false })
  })
})

describe('cambio de proveedor principal', () => {
  it('al pasar de Ollama al motor local, Ollama suelta su modelo de la VRAM', async () => {
    const urls: string[] = []
    const fetch = vi.fn(async (url: string) => {
      urls.push(url)
      if (url.endsWith('/api/ps')) return jsonResponse({ models: [{ name: 'qwen2.5-coder:latest' }] })
      return jsonResponse({})
    })
    const { settings } = make({ active: 'ollama', fetch })
    settings.update({ activeProviderId: 'local' })
    await waitFor(() => urls.some((u) => u.endsWith('/api/generate')))
    expect(urls).toContain('http://127.0.0.1:11434/api/ps')
  })
})

describe('modelo de respaldo', () => {
  const GB = 1024 ** 3
  const tags = { models: [{ name: 'qwen3:8b', size: 5 * GB }, { name: 'qwen3:4b', size: 2.5 * GB }, { name: 'qwen3:14b', size: 9 * GB }, { name: 'nomic-embed-text', size: GB / 4 }] }

  function conProveedores(opts: { keys?: Record<string, string>; falla: (id: string) => Error | null }) {
    const usados: string[] = []
    const m = make({
      active: 'ollama',
      keys: opts.keys,
      fetch: async (url) => {
        if (url.endsWith('/api/tags')) return jsonResponse(tags)
        if (url.endsWith('/api/version')) return jsonResponse({ version: '0.40.18' })
        throw connRefused()
      },
      providerFactory: (config) => ({
        config,
        historyBudget: 8000,
        resolveModel: async () => config.model,
        chat: async (req) => {
          usados.push(config.id)
          const e = opts.falla(config.id)
          if (e) throw e
          req.onToken(`soy ${config.id}`)
          return { text: `soy ${config.id}`, toolCalls: [], stopReason: 'stop' }
        }
      })
    })
    m.settings.update({
      providers: m.settings.get().providers.map((p) =>
        p.id === 'ollama' ? { ...p, enabled: true, model: 'qwen3:8b' } : p.id === 'anthropic' ? { ...p, enabled: true, model: 'claude-x' } : { ...p, enabled: p.kind === 'ollama' || p.kind === 'anthropic' }
      )
    })
    return { ...m, usados }
  }

  it('si el modelo de Ollama falla por memoria de vídeo, usa uno más pequeño instalado en el mismo Ollama', async () => {
    const { ProviderError } = await import('../../../src/main/cerebro/errores')
    const m = conProveedores({ falla: (id) => (id === 'ollama' ? new ProviderError('server', 'ErrorOutOfDeviceMemory', { status: 500 }) : null) })
    const { conversationId } = await m.brain.send(null, 'hola')
    await waitFor(() => m.events.some((e) => e.type === 'end' || e.type === 'error'))
    expect(m.usados).toEqual(['ollama', 'ollama#qwen3:4b'])
    expect(m.conversations.get(conversationId)!.messages.at(-1)!.content).toContain('soy ollama#qwen3:4b')
  })

  /** Ollama con qwen3:8b que tarda `tardaMs` en contestar; los demás contestan al momento */
  function conModeloLento(tardaMs: number) {
    const usados: string[] = []
    const generados: any[] = []
    const m = make({
      active: 'ollama',
      limites: { primeraRespuestaMs: 40, silencioMs: 1000 },
      fetch: async (url, init) => {
        if (url.endsWith('/api/tags')) return jsonResponse(tags)
        if (url.endsWith('/api/version')) return jsonResponse({ version: '0.40.18' })
        if (url.endsWith('/api/generate')) {
          generados.push(JSON.parse(String(init?.body)))
          return jsonResponse({ done: true })
        }
        throw connRefused()
      },
      providerFactory: (config) => ({
        config,
        historyBudget: 8000,
        resolveModel: async () => config.model,
        chat: async (req) => {
          usados.push(config.id)
          if (config.id === 'ollama')
            await new Promise<void>((r, f) => {
              const t = setTimeout(r, tardaMs)
              req.signal?.addEventListener('abort', () => (clearTimeout(t), f(new Error('abortado'))), { once: true })
            })
          if (req.signal?.aborted) throw new Error('abortado')
          req.onToken(`soy ${config.id}`)
          return { text: `soy ${config.id}`, toolCalls: [], stopReason: 'stop' }
        }
      })
    })
    m.settings.update({
      providers: m.settings.get().providers.map((p) => (p.id === 'ollama' ? { ...p, enabled: true, model: 'qwen3:8b' } : { ...p, enabled: p.kind === 'ollama' }))
    })
    return { ...m, usados, generados }
  }

  it('si el modelo de Ollama aún se está cargando, no carga otro local a la vez: espera (caso real 0.3.10)', async () => {
    const m = conModeloLento(250)
    await m.brain.send(null, 'hola')
    await waitFor(() => m.events.some((e) => e.type === 'end' || e.type === 'error'))
    expect(m.usados).toEqual(['ollama'])
  })

  it('con el modelo ya cargado y lento, libera su VRAM antes de pasar a uno más pequeño', async () => {
    const m = conModeloLento(5000)
    await m.brain.precalentar()
    await m.brain.send(null, 'hola')
    await waitFor(() => m.usados.includes('ollama#qwen3:4b'))
    expect(m.generados).toContainEqual({ model: 'qwen3:8b', keep_alive: 0 })
  })

  it('con una clave de la nube guardada, un modelo que tarda pasa primero a la nube', async () => {
    const { ProviderError } = await import('../../../src/main/cerebro/errores')
    const m = conProveedores({ keys: { anthropic: 'k' }, falla: (id) => (id === 'ollama' ? new ProviderError('timeout', 'tardó') : null) })
    await m.brain.send(null, 'hola')
    await waitFor(() => m.events.some((e) => e.type === 'end' || e.type === 'error'))
    expect(m.usados).toEqual(['ollama', 'anthropic'])
  })
})

describe('precalentar el cerebro', () => {
  it('con Ollama carga el modelo sin generar (keep_alive largo) y no lo repite enseguida', async () => {
    const pedidos: { url: string; body: any }[] = []
    const m = make({
      active: 'ollama',
      fetch: async (url, init) => {
        pedidos.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
        if (url.endsWith('/api/generate')) return jsonResponse({ done: true })
        throw connRefused()
      }
    })
    m.settings.update({ providers: m.settings.get().providers.map((p) => (p.id === 'ollama' ? { ...p, enabled: true, model: 'qwen3-vl:4b' } : p)) })
    await m.brain.precalentar()
    await m.brain.precalentar()
    const cargas = pedidos.filter((p) => p.url.endsWith('/api/generate'))
    expect(cargas).toHaveLength(1)
    expect(cargas[0]!.body).toEqual({ model: 'qwen3-vl:4b', keep_alive: '30m', options: { num_ctx: 8192 } })
    expect(cargas[0]!.body.prompt).toBeUndefined()
  })

  it('con un proveedor en la nube no hace nada y un fallo nunca lanza', async () => {
    const fetch = vi.fn(async () => {
      throw connRefused()
    })
    const nube = make({ active: 'openai', keys: { openai: 'k' }, fetch })
    await nube.brain.precalentar()
    expect(fetch).not.toHaveBeenCalled()
    const ollama = make({ active: 'ollama', fetch })
    ollama.settings.update({ providers: ollama.settings.get().providers.map((p) => (p.id === 'ollama' ? { ...p, enabled: true, model: 'qwen3:4b' } : p)) })
    await expect(ollama.brain.precalentar()).resolves.toBeUndefined()
  })
})
