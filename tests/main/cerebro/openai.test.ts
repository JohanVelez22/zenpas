import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '@shared/types'
import { ToolNameMap } from '../../../src/main/cerebro/formatoHerramientas'
import { createOpenAiProvider, toOpenAiMessages, ToolCallAccumulator } from '../../../src/main/cerebro/proveedores/openai'
import { ProviderError } from '../../../src/main/cerebro/errores'
import { connRefused, jsonResponse, provider, sseData, sseResponse } from './utilidades'

const tool = {
  name: 'abrir_app',
  description: 'Abre una aplicación',
  parameters: { type: 'object' as const, properties: { nombre: { type: 'string' } }, required: ['nombre'] },
  risk: 'seguro' as const,
  source: 'integrada',
  enabled: true
}

describe('ToolCallAccumulator', () => {
  it('acumula argumentos troceados por índice', () => {
    const acc = new ToolCallAccumulator()
    acc.add([{ index: 0, id: 'call_1', type: 'function', function: { name: 'abrir_app', arguments: '' } }])
    acc.add([{ index: 0, function: { arguments: '{"nom' } }])
    acc.add([{ index: 1, id: 'call_2', function: { name: 'hora', arguments: '{}' } }])
    acc.add([{ index: 0, function: { arguments: 'bre":"Bloc de notas"}' } }])
    expect(acc.result()).toEqual([
      { id: 'call_1', name: 'abrir_app', arguments: { nombre: 'Bloc de notas' } },
      { id: 'call_2', name: 'hora', arguments: {} }
    ])
  })

  it('tolera deltas sin índice (Gemini) y argumentos como objeto', () => {
    const acc = new ToolCallAccumulator()
    acc.add([{ id: 'a', function: { name: 'uno', arguments: { x: 1 } } }])
    acc.add([{ id: 'b', function: { name: 'dos', arguments: '{"y":2}' } }])
    const r = acc.result()
    expect(r.map((c) => c.name)).toEqual(['uno', 'dos'])
    expect(r[0]!.arguments).toEqual({ x: 1 })
    expect(r[1]!.arguments).toEqual({ y: 2 })
  })

  it('genera id si el proveedor no lo envía y no rompe con JSON inválido', () => {
    const acc = new ToolCallAccumulator()
    acc.add([{ index: 0, function: { name: 'x', arguments: '{"a":' } }])
    const [c] = acc.result()
    expect(c!.id).toMatch(/^call_/)
    expect(c!.arguments).toHaveProperty('_argumentos_invalidos')
  })
})

describe('toOpenAiMessages', () => {
  const msgs: ChatMessage[] = [
    { id: '1', role: 'user', content: 'abre el bloc', createdAt: 1 },
    { id: '2', role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 'c1', name: 'mcp:fs.leer', arguments: { a: 1 } }] },
    { id: '3', role: 'tool', content: 'ok', createdAt: 3, toolCallId: 'c1', name: 'mcp:fs.leer' }
  ]

  it('mapea llamadas y resultados con nombres saneados', () => {
    const names = new ToolNameMap([])
    const out = toOpenAiMessages('sistema', msgs, names, true)
    expect(out[0]).toEqual({ role: 'system', content: 'sistema' })
    expect(out[2]!.tool_calls![0]!.function).toEqual({ name: 'mcp_fs_leer', arguments: '{"a":1}' })
    expect(out[2]!.content).toBeNull()
    expect(out[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'ok' })
    expect(names.original('mcp_fs_leer')).toBe('mcp:fs.leer')
  })

  it('sin herramientas convierte llamadas y resultados en texto', () => {
    const out = toOpenAiMessages('', msgs, new ToolNameMap([]), false)
    expect(out.some((m) => m.role === 'tool' || m.tool_calls)).toBe(false)
    expect(out[out.length - 1]!.content).toContain('<tool_response>\nmcp:fs.leer: ok')
    // la llamada del asistente va en el mismo formato que se pide al modelo
    expect(out.some((m) => m.role === 'assistant' && String(m.content).includes('<tool_call>{"name":"mcp:fs.leer"'))).toBe(true)
  })
})

describe('createOpenAiProvider', () => {
  it('hace streaming de texto y acumula tool_calls; añade cabeceras de OpenRouter', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      sseResponse([
        sseData({ choices: [{ delta: { content: 'Abro ' } }] }),
        'data: {"choices":[{"delta":{"content":"el bloc."}}]}\n',
        '\n',
        sseData({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'abrir_app', arguments: '{"nombre":' } }] } }] }),
        sseData({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"notepad"}' } }] }, finish_reason: 'tool_calls' }] }),
        'data: [DONE]\n\n'
      ])
    )
    const p = createOpenAiProvider({ config: provider('openrouter'), apiKey: 'sk-1', fetch })
    const tokens: string[] = []
    const r = await p.chat({ system: 's', messages: [{ id: '1', role: 'user', content: 'hola', createdAt: 0 }], tools: [tool], signal: new AbortController().signal, onToken: (t) => tokens.push(t) })
    expect(tokens.join('')).toBe('Abro el bloc.')
    expect(r.toolCalls).toEqual([{ id: 'c1', name: 'abrir_app', arguments: { nombre: 'notepad' } }])
    expect(r.stopReason).toBe('tool_calls')
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    const headers = init!.headers as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer sk-1')
    expect(headers['X-Title']).toBe('Zenpas')
    expect(headers['HTTP-Referer']).toBeTruthy()
    const body = JSON.parse(init!.body as string)
    expect(body.stream).toBe(true)
    expect(body.tools[0].function.name).toBe('abrir_app')
  })

  it('401 → mensaje de clave inválida', async () => {
    const fetch = vi.fn(async () => jsonResponse({ error: { message: 'Invalid API key' } }, 401))
    const p = createOpenAiProvider({ config: provider('openai'), apiKey: 'x', fetch })
    await expect(p.chat({ system: '', messages: [], tools: [], signal: new AbortController().signal, onToken: () => {} })).rejects.toMatchObject({
      code: 'auth',
      message: expect.stringMatching(/clave API de OpenAI es inválida/)
    })
  })

  it('detecta modelos que no admiten herramientas', async () => {
    const fetch = vi.fn(async () => jsonResponse({ error: { message: 'registry.ollama.ai/library/gemma:2b does not support tools' } }, 400))
    const p = createOpenAiProvider({ config: provider('ollama', { model: 'gemma:2b' }), apiKey: null, fetch })
    const err = await p.chat({ system: '', messages: [], tools: [tool], signal: new AbortController().signal, onToken: () => {} }).catch((e) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect(err.code).toBe('tools-unsupported')
  })

  it('ECONNREFUSED en Ollama → "Ollama no está en ejecución"', async () => {
    const fetch = vi.fn(async () => {
      throw connRefused()
    })
    const p = createOpenAiProvider({ config: provider('ollama', { model: 'qwen3' }), apiKey: null, fetch })
    const err = await p.chat({ system: '', messages: [], tools: [], signal: new AbortController().signal, onToken: () => {} }).catch((e) => e)
    expect(err.code).toBe('network')
    expect(err.isConnectivity).toBe(true)
    expect(err.message).toMatch(/Ollama no está en ejecución/)
  })

  it('acepta respuestas no-stream (JSON) de servidores que ignoran stream:true', async () => {
    const fetch = vi.fn(async () => jsonResponse({ choices: [{ message: { content: 'hola' }, finish_reason: 'stop' }] }))
    const p = createOpenAiProvider({ config: provider('lmstudio', { model: 'm' }), apiKey: null, fetch })
    const r = await p.chat({ system: '', messages: [], tools: [], signal: new AbortController().signal, onToken: () => {} })
    expect(r).toEqual({ text: 'hola', toolCalls: [], stopReason: 'stop' })
  })

  it('stop() (abort) devuelve el texto parcial con stopReason abort', async () => {
    const ctrl = new AbortController()
    const enc = new TextEncoder()
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(enc.encode(sseData({ choices: [{ delta: { content: 'Hola' } }] })))
          init?.signal?.addEventListener('abort', () => c.error(new DOMException('abortado', 'AbortError')))
        }
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    })
    const p = createOpenAiProvider({ config: provider('openai'), apiKey: 'k', fetch })
    const r = await p.chat({
      system: '',
      messages: [],
      tools: [],
      signal: ctrl.signal,
      onToken: () => ctrl.abort()
    })
    expect(r.stopReason).toBe('abort')
    expect(r.text).toBe('Hola')
  })

  it('usa el modelo automático cuando no hay modelo configurado', async () => {
    const fetch = vi.fn(async () => sseResponse([sseData({ choices: [{ delta: { content: 'ok' } }] })]))
    const p = createOpenAiProvider({ config: provider('ollama', { model: '' }), apiKey: null, fetch, autoModel: async () => 'llama3.2' })
    await p.chat({ system: '', messages: [], tools: [], signal: new AbortController().signal, onToken: () => {} })
    expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).model).toBe('llama3.2')
  })
})
