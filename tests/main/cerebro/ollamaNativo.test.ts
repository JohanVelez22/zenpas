import { describe, expect, it } from 'vitest'
import type { ChatMessage, ToolDefinition } from '@shared/types'
import { ToolNameMap } from '../../../src/main/cerebro/formatoHerramientas'
import { createOllamaProvider, toOllamaMessages } from '../../../src/main/cerebro/proveedores/ollama'
import type { FetchLike } from '../../../src/main/cerebro/tipos'
import { connRefused, jsonResponse, provider } from './utilidades'

const ndjson = (objs: unknown[], partir = false): Response => {
  const texto = objs.map((o) => JSON.stringify(o)).join('\n') + '\n'
  const enc = new TextEncoder()
  const trozos = partir ? texto.match(/[\s\S]{1,7}/g)! : [texto]
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const t of trozos) c.enqueue(enc.encode(t))
      c.close()
    }
  })
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } })
}

const tool: ToolDefinition = { name: 'mcp:fs.leer', description: 'Lee', parameters: { type: 'object', properties: { ruta: { type: 'string' } } }, risk: 'seguro', source: 'mcp', enabled: true }

function crear(resp: (body: any) => Response | Promise<Response>) {
  const peticiones: { url: string; body: any }[] = []
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(String(init?.body))
    peticiones.push({ url, body })
    return resp(body)
  }
  const p = createOllamaProvider({ config: provider('ollama', { model: 'qwen2.5-coder:latest' }), root: 'http://127.0.0.1:11434', fetch })
  return { p, peticiones }
}

const req = (tools: ToolDefinition[] = []) => ({
  system: 'sistema',
  messages: [{ id: '1', role: 'user', content: 'hola', createdAt: 0 }] as ChatMessage[],
  tools,
  signal: new AbortController().signal,
  onToken: (t: string) => tokens.push(t)
})
let tokens: string[] = []

describe('Ollama nativo (/api/chat)', () => {
  it('streaming NDJSON troceado, num_ctx y keep_alive', async () => {
    tokens = []
    const { p, peticiones } = crear(() => ndjson([{ message: { content: 'Hola ' } }, { message: { content: 'Johan.' } }, { done: true, done_reason: 'stop' }], true))
    const r = await p.chat(req())
    expect(r).toEqual({ text: 'Hola Johan.', toolCalls: [], stopReason: 'stop' })
    expect(tokens.join('')).toBe('Hola Johan.')
    expect(peticiones[0]!.url).toBe('http://127.0.0.1:11434/api/chat')
    expect(peticiones[0]!.body).toMatchObject({ model: 'qwen2.5-coder:latest', stream: true, options: { num_ctx: 8192 }, keep_alive: '30m' })
    expect(peticiones[0]!.body.messages[0]).toEqual({ role: 'system', content: 'sistema' })
    expect(p.maxHerramientas).toBe(10)
  })

  it('herramientas nativas: envía tools y devuelve tool_calls con el nombre original', async () => {
    tokens = []
    const { p, peticiones } = crear(() =>
      ndjson([{ message: { content: '', tool_calls: [{ function: { name: 'mcp_fs_leer', arguments: { ruta: 'C:/a.txt' } } }] } }, { done: true, done_reason: 'stop' }])
    )
    const r = await p.chat(req([tool]))
    expect(peticiones[0]!.body.tools[0].function.name).toBe('mcp_fs_leer')
    expect(r.toolCalls).toEqual([{ id: expect.any(String), name: 'mcp:fs.leer', arguments: { ruta: 'C:/a.txt' } }])
    expect(r.stopReason).toBe('tool_calls')
  })

  it('"does not support tools" → tools-unsupported', async () => {
    const { p } = crear(() => jsonResponse({ error: 'registry.ollama.ai/library/gemma2:latest does not support tools' }, 400))
    await expect(p.chat(req([tool]))).rejects.toMatchObject({ code: 'tools-unsupported' })
  })

  it('modelo inexistente → mensaje claro', async () => {
    const { p } = crear(() => jsonResponse({ error: "model 'qwen9' not found" }, 404))
    await expect(p.chat(req())).rejects.toMatchObject({ code: 'not-found', message: expect.stringMatching(/no está instalado en Ollama.*Ajustes > Cerebro/) })
  })

  it('error a mitad del stream', async () => {
    const { p } = crear(() => ndjson([{ message: { content: 'a' } }, { error: 'llama runner process has terminated' }]))
    await expect(p.chat(req())).rejects.toThrow(/llama runner/)
  })

  it('Ollama apagado → error de conectividad (permite arrancarlo o pasar a otro proveedor)', async () => {
    const p = createOllamaProvider({ config: provider('ollama', { model: 'x' }), root: 'http://127.0.0.1:11434', fetch: async () => Promise.reject(connRefused()) })
    await expect(p.chat(req())).rejects.toMatchObject({ isConnectivity: true })
  })

  it('done_reason length → stopReason length', async () => {
    const { p } = crear(() => ndjson([{ message: { content: 'x' } }, { done: true, done_reason: 'length' }]))
    expect((await p.chat(req())).stopReason).toBe('length')
  })

  it('toOllamaMessages: llamadas nativas y, sin herramientas, en formato <tool_call>', () => {
    const msgs: ChatMessage[] = [
      { id: '1', role: 'user', content: 'lee', createdAt: 1 },
      { id: '2', role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 'c1', name: 'mcp:fs.leer', arguments: { ruta: 'a' } }] },
      { id: '3', role: 'tool', content: 'contenido', createdAt: 3, toolCallId: 'c1', name: 'mcp:fs.leer' }
    ]
    const names = new ToolNameMap([tool])
    expect(toOllamaMessages('', msgs, names, true).slice(1)).toEqual([
      { role: 'assistant', content: '', tool_calls: [{ function: { name: 'mcp_fs_leer', arguments: { ruta: 'a' } } }] },
      { role: 'tool', content: 'contenido', tool_name: 'mcp_fs_leer' }
    ])
    const texto = toOllamaMessages('', msgs, names, false)
    expect(texto[1]!.content).toBe('<tool_call>{"name":"mcp:fs.leer","arguments":{"ruta":"a"}}</tool_call>')
    expect(texto[2]).toMatchObject({ role: 'user', content: expect.stringContaining('<tool_response>\nmcp:fs.leer: contenido') })
  })
})
