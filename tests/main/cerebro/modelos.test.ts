import { describe, expect, it, vi } from 'vitest'
import { catalogForRam, LOCAL_CATALOG } from '../../../src/main/cerebro/catalogo'
import { toGbnfSchema } from '../../../src/main/cerebro/formatoHerramientas'
import { toLlamaHistory } from '../../../src/main/cerebro/local/historial'
import { listProviderModels, mapOpenRouterModels } from '../../../src/main/cerebro/modelos'
import { jsonResponse, provider } from './utilidades'

describe('listProviderModels', () => {
  it('OpenRouter: marca gratis según precios y los ordena primero', () => {
    const out = mapOpenRouterModels([
      { id: 'openai/gpt-4o', name: 'GPT-4o', pricing: { prompt: '0.0000025', completion: '0.00001' }, context_length: 128000 },
      { id: 'meta/llama:free', name: 'Llama gratis', pricing: { prompt: '0', completion: '0' } },
      { id: 'x/y', name: 'Cero', pricing: { prompt: '0', completion: '0' } }
    ])
    expect(out.map((m) => [m.id, m.free])).toEqual([
      ['x/y', true],
      ['meta/llama:free', true],
      ['openai/gpt-4o', false]
    ])
    expect(out[2]!.description).toContain('2.50')
  })

  it('Ollama: usa /api/tags', async () => {
    const fetch = vi.fn(async (url: string) => {
      expect(url).toBe('http://127.0.0.1:11434/api/tags')
      return jsonResponse({ models: [{ name: 'qwen3:4b', size: 2_500_000_000, details: { parameter_size: '4B', quantization_level: 'Q4_K_M' } }] })
    })
    const out = await listProviderModels(provider('ollama'), { fetch, apiKey: null })
    expect(out[0]).toMatchObject({ id: 'qwen3:4b', sizeBytes: 2_500_000_000, description: '4B · Q4_K_M' })
  })

  it('LM Studio: usa /v1/models', async () => {
    const fetch = vi.fn(async (url: string) => {
      expect(url).toBe('http://127.0.0.1:1234/v1/models')
      return jsonResponse({ data: [{ id: 'qwen2.5-7b-instruct' }] })
    })
    expect((await listProviderModels(provider('lmstudio'), { fetch, apiKey: null }))[0]!.id).toBe('qwen2.5-7b-instruct')
  })

  it('Anthropic: usa /v1/models con cabeceras propias', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('https://api.anthropic.com/v1/models')
      expect((init!.headers as Record<string, string>)['x-api-key']).toBe('k')
      return jsonResponse({ data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet' }] })
    })
    expect(await listProviderModels(provider('anthropic'), { fetch, apiKey: 'k' })).toEqual([{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet' }])
  })

  it('Gemini: quita el prefijo models/', async () => {
    const fetch = vi.fn(async () => jsonResponse({ data: [{ id: 'models/gemini-2.5-flash' }, { id: 'models/text-embedding-004' }] }))
    const out = await listProviderModels(provider('gemini'), { fetch, apiKey: 'k' })
    expect(out.map((m) => m.id)).toEqual(['gemini-2.5-flash'])
  })

  it('sin clave en un proveedor de nube → error claro sin llamar a la red', async () => {
    const fetch = vi.fn()
    await expect(listProviderModels(provider('groq'), { fetch, apiKey: null })).rejects.toThrow(/Falta la clave API de Groq/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('catálogo local', () => {
  it('solo modelos capaces (Qwen3) con URIs hf: válidas', () => {
    expect(LOCAL_CATALOG.length).toBeGreaterThanOrEqual(3)
    expect(LOCAL_CATALOG.every((e) => e.supportsTools && e.id.startsWith('qwen3'))).toBe(true)
    for (const e of LOCAL_CATALOG) expect(e.uri).toMatch(/^hf:[\w.-]+\/[\w.-]+-GGUF:Q4_K_M$/)
    expect(new Set(LOCAL_CATALOG.map((e) => e.id)).size).toBe(LOCAL_CATALOG.length)
  })

  it('recomienda según la RAM', () => {
    expect(catalogForRam(4).filter((e) => e.recommended).map((e) => e.id)).toEqual(['qwen3-1.7b'])
    expect(catalogForRam(8).find((e) => e.recommended)!.id).toBe('qwen3-4b-2507')
    expect(catalogForRam(32).find((e) => e.recommended)!.id).toBe('qwen3-4b-2507')
    // RTX 4050 portátil (6 GB): el 8B no cabe con holgura → 4B
    expect(catalogForRam(32, 6).find((e) => e.recommended)!.id).toBe('qwen3-4b-2507')
    expect(catalogForRam(32, 12).find((e) => e.recommended)!.id).toBe('qwen3-8b')
  })
})

describe('motor local: historial y esquemas', () => {
  it('convierte el historial a ChatHistoryItem con llamadas y resultados', () => {
    const h = toLlamaHistory(
      'sistema',
      [
        { id: '1', role: 'user', content: 'hora?', createdAt: 1 },
        { id: '2', role: 'assistant', content: 'Miro.', createdAt: 2, toolCalls: [{ id: 'c1', name: 'hora', arguments: {} }] },
        { id: '3', role: 'tool', content: '10:00', createdAt: 3, toolCallId: 'c1', name: 'hora' }
      ],
      true
    )
    expect(h[0]).toEqual({ type: 'system', text: 'sistema' })
    expect(h[1]).toEqual({ type: 'user', text: 'hora?' })
    expect(h[2]).toEqual({ type: 'model', response: ['Miro.', { type: 'functionCall', name: 'hora', params: {}, result: '10:00' }] })
    expect(h).toHaveLength(3)
  })

  it('añade un turno de modelo vacío al final para generar', () => {
    const h = toLlamaHistory('', [{ id: '1', role: 'user', content: 'hola', createdAt: 1 }], false)
    expect(h.at(-1)).toEqual({ type: 'model', response: [] })
  })

  it('simplifica esquemas JSON al subconjunto GBNF', () => {
    const s = toGbnfSchema({
      type: 'object',
      properties: { n: { type: 'integer', minimum: 1, default: 3 }, modo: { type: 'string', enum: ['a', 'b'] }, x: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
      required: ['n', 'inexistente'],
      additionalProperties: false
    })
    expect(s).toEqual({
      type: 'object',
      properties: { n: { type: 'integer' }, modo: { enum: ['a', 'b'] }, x: { oneOf: [{ type: 'string' }, { type: 'null' }] } },
      required: ['n']
    })
  })
})
