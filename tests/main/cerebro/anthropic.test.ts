import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '@shared/types'
import { ToolNameMap } from '../../../src/main/cerebro/formatoHerramientas'
import { createAnthropicProvider, toAnthropicMessages } from '../../../src/main/cerebro/proveedores/anthropic'
import { jsonResponse, provider, sseResponse } from './utilidades'

const ev = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

describe('toAnthropicMessages', () => {
  it('mueve el sistema, convierte tool_use/tool_result y fusiona turnos consecutivos', () => {
    const msgs: ChatMessage[] = [
      { id: '0', role: 'assistant', content: 'saludo previo huérfano', createdAt: 0 },
      { id: '1', role: 'user', content: '¿qué hora es y qué tiempo hace?', createdAt: 1 },
      {
        id: '2',
        role: 'assistant',
        content: 'Lo miro.',
        createdAt: 2,
        toolCalls: [
          { id: 't1', name: 'hora', arguments: {} },
          { id: 't2', name: 'mcp:clima.consultar', arguments: { ciudad: 'Madrid' } }
        ]
      },
      { id: '3', role: 'tool', content: '10:00', createdAt: 3, toolCallId: 't1', name: 'hora' },
      { id: '4', role: 'tool', content: 'Soleado', createdAt: 4, toolCallId: 't2', name: 'mcp:clima.consultar' },
      { id: '5', role: 'system', content: 'nota extra', createdAt: 5 }
    ]
    const r = toAnthropicMessages('Eres Zenpas', msgs, new ToolNameMap([]), true)
    expect(r.system).toBe('Eres Zenpas\n\nnota extra')
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(r.messages[1]!.content).toEqual([
      { type: 'text', text: 'Lo miro.' },
      { type: 'tool_use', id: 't1', name: 'hora', input: {} },
      { type: 'tool_use', id: 't2', name: 'mcp_clima_consultar', input: { ciudad: 'Madrid' } }
    ])
    expect(r.messages[2]!.content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', content: '10:00' },
      { type: 'tool_result', tool_use_id: 't2', content: 'Soleado' }
    ])
  })

  it('sin herramientas, convierte resultados en texto de usuario', () => {
    const msgs: ChatMessage[] = [
      { id: '1', role: 'user', content: 'hola', createdAt: 1 },
      { id: '2', role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 't1', name: 'hora', arguments: {} }] },
      { id: '3', role: 'tool', content: '10:00', createdAt: 3, toolCallId: 't1', name: 'hora' }
    ]
    const r = toAnthropicMessages('', msgs, new ToolNameMap([]), false)
    expect(JSON.stringify(r.messages)).not.toContain('tool_use')
    expect(r.messages[2]!.content[0]).toEqual({ type: 'text', text: '[Resultado de hora]: 10:00' })
  })
})

describe('createAnthropicProvider', () => {
  it('envía cabeceras correctas y procesa texto + tool_use en streaming', async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) =>
      sseResponse([
        ev('message_start', { type: 'message_start', message: { id: 'm' } }),
        ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
        ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ahora ' } }),
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"mismo."}}',
        '\n\n',
        ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
        ev('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'abrir_app', input: {} } }),
        ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"nombre": "cal' } }),
        ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'c"}' } }),
        ev('content_block_stop', { type: 'content_block_stop', index: 1 }),
        ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
        ev('message_stop', { type: 'message_stop' })
      ])
    )
    const p = createAnthropicProvider({ config: provider('anthropic'), apiKey: 'sk-ant', fetch })
    const tokens: string[] = []
    const r = await p.chat({
      system: 'sis',
      messages: [{ id: '1', role: 'user', content: 'abre la calculadora', createdAt: 0 }],
      tools: [{ name: 'abrir_app', description: 'abre', parameters: { type: 'object', properties: { nombre: { type: 'string' } } }, risk: 'seguro', source: 'integrada', enabled: true }],
      signal: new AbortController().signal,
      onToken: (t) => tokens.push(t)
    })
    expect(tokens.join('')).toBe('Ahora mismo.')
    expect(r.toolCalls).toEqual([{ id: 'toolu_1', name: 'abrir_app', arguments: { nombre: 'calc' } }])
    expect(r.stopReason).toBe('tool_calls')
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    const h = init!.headers as Record<string, string>
    expect(h['anthropic-version']).toBe('2023-06-01')
    expect(h['x-api-key']).toBe('sk-ant')
    const body = JSON.parse(init!.body as string)
    expect(body.system).toBe('sis')
    expect(body.max_tokens).toBeGreaterThan(0)
    expect(body.tools[0]).toMatchObject({ name: 'abrir_app', input_schema: { type: 'object' } })
  })

  it('error de streaming "overloaded" → error de servidor reintentable', async () => {
    const fetch = vi.fn(async () => sseResponse([ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })]))
    const p = createAnthropicProvider({ config: provider('anthropic'), apiKey: 'k', fetch })
    const err = await p
      .chat({ system: '', messages: [{ id: '1', role: 'user', content: 'hola', createdAt: 0 }], tools: [], signal: new AbortController().signal, onToken: () => {} })
      .catch((e) => e)
    expect(err.code).toBe('server')
    expect(err.isConnectivity).toBe(true)
  })

  it('sin clave → error de configuración claro', async () => {
    const p = createAnthropicProvider({ config: provider('anthropic'), apiKey: null, fetch: vi.fn() })
    await expect(p.chat({ system: '', messages: [], tools: [], signal: new AbortController().signal, onToken: () => {} })).rejects.toThrow(/Falta la clave API de Anthropic/)
  })

  it('401 → clave inválida', async () => {
    const fetch = vi.fn(async () => jsonResponse({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401))
    const p = createAnthropicProvider({ config: provider('anthropic'), apiKey: 'k', fetch })
    await expect(
      p.chat({ system: '', messages: [{ id: '1', role: 'user', content: 'hola', createdAt: 0 }], tools: [], signal: new AbortController().signal, onToken: () => {} })
    ).rejects.toMatchObject({ code: 'auth' })
  })
})
