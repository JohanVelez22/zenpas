import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
import { liberarModeloOllama } from '../../../src/main/cerebro/ollama'

describe('liberarModeloOllama', () => {
  it('descarga de la VRAM los modelos cargados (keep_alive 0)', async () => {
    const llamadas: Array<{ url: string; body?: string }> = []
    const fetchFn = (async (url: string, init?: RequestInit) => {
      llamadas.push({ url, body: init?.body as string | undefined })
      if (url.endsWith('/api/ps')) return new Response(JSON.stringify({ models: [{ name: 'qwen2.5-coder:latest', model: 'qwen2.5-coder:latest' }] }))
      return new Response('{}')
    }) as never
    await liberarModeloOllama('http://127.0.0.1:11434', '', fetchFn)
    expect(llamadas.map((l) => l.url)).toEqual(['http://127.0.0.1:11434/api/ps', 'http://127.0.0.1:11434/api/generate'])
    expect(JSON.parse(llamadas[1]!.body!)).toEqual({ model: 'qwen2.5-coder:latest', keep_alive: 0 })
  })
})
