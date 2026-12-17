/**
 * Pruebas con un modelo REAL (GGUF) — se ejecutan solo si existe la variable ZENPAS_GGUF:
 *
 *   ZENPAS_GGUF=/ruta/Qwen3-0.6B-Q4_K_M.gguf npx vitest run tests/main/cerebro/real
 *
 * 1. Motor local embebido (node-llama-cpp) con herramientas nativas: saludo y acción.
 * 2. Servidor "tipo Ollama" (OpenAI-compatible, HTTP + SSE de verdad) que NO admite herramientas
 *    y devuelve el texto crudo del modelo, con su <think>: Zenpas debe pasar a modo texto,
 *    ejecutar la <tool_call> que escribe el modelo y no mostrar ni JSON ni razonamiento.
 */
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BrainEvent } from '@shared/types'
import { createLocalProvider, LocalEngine } from '../../../../src/main/cerebro/local/motor'
import { runTurn, type AgentDeps } from '../../../../src/main/cerebro/orquestador'
import { createOpenAiProvider } from '../../../../src/main/cerebro/proveedores/openai'
import type { ChatProvider } from '../../../../src/main/cerebro/tipos'
import { fakeTools, memConversations, memMemory, memSettings, provider } from '../utilidades'

const GGUF = process.env['ZENPAS_GGUF']

function herramientas() {
  return fakeTools(
    [
      {
        name: 'abrir_app',
        description: 'Abre una aplicación de Windows por su nombre (por ejemplo notepad, calc, chrome).',
        parameters: { type: 'object', properties: { nombre: { type: 'string', description: 'nombre de la aplicación' } }, required: ['nombre'] }
      },
      { name: 'hora_actual', description: 'Devuelve la hora actual del equipo.' }
    ],
    (call) => ({ ok: true, content: call.name === 'abrir_app' ? `Se abrió ${String(call.arguments['nombre'])}.` : 'Son las 10:30.' })
  )
}

async function turno(p: ChatProvider, texto: string, noTools = new Set<string>()) {
  const tools = herramientas()
  const conversations = memConversations()
  const events: BrainEvent[] = []
  const deps: AgentDeps = {
    tools,
    memory: memMemory(),
    conversations,
    getSettings: () => memSettings({ userName: 'Johan' }).get(),
    setOrb: () => undefined,
    emit: (e) => events.push(e),
    activeProvider: () => p,
    nextFallback: async () => null,
    noToolsModels: noTools
  }
  const id = conversations.create('t')
  conversations.append(id, { id: 'u', role: 'user', content: texto, createdAt: Date.now() })
  await runTurn(deps, { conversationId: id, userText: texto, signal: new AbortController().signal })
  const visible = events
    .filter((e): e is Extract<BrainEvent, { type: 'token' }> => e.type === 'token')
    .map((e) => e.text)
    .join('')
  const error = events.find((e): e is Extract<BrainEvent, { type: 'error' }> => e.type === 'error')?.error
  return { visible, error, llamadas: tools.calls, deps }
}

const sinBasura = (t: string): void => {
  expect(t).not.toMatch(/"name"\s*:/)
  expect(t).not.toContain('<tool_call>')
  expect(t).not.toContain('<think>')
  expect(t.trim().length).toBeGreaterThan(0)
}

describe.skipIf(!GGUF)('modelo real (GGUF)', () => {
  let motor: LocalEngine
  let servidor: Server
  let base = ''
  const peticiones: { tools: boolean; system: string }[] = []

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zenpas-real-'))
    mkdirSync(join(dir, 'modelos'), { recursive: true })
    try {
      symlinkSync(GGUF!, join(dir, 'modelos', 'qwen3-0.6b.gguf'))
    } catch {
      copyFileSync(GGUF!, join(dir, 'modelos', 'qwen3-0.6b.gguf'))
    }
    motor = new LocalEngine({ dataDir: dir, emitProgress: () => undefined })

    // servidor tipo Ollama sin soporte de herramientas, con el texto crudo del modelo
    const { getLlama, LlamaChatSession } = await import('node-llama-cpp')
    const llama = await getLlama({ gpu: false, build: 'never' })
    const modelo = await llama.loadModel({ modelPath: GGUF! })
    const ctx = await modelo.createContext({ contextSize: 4096 })
    let cola: Promise<unknown> = Promise.resolve()
    servidor = createServer((req, res) => {
      let cuerpo = ''
      req.on('data', (d) => (cuerpo += d))
      req.on('end', () => {
        const b = JSON.parse(cuerpo) as { messages: { role: string; content: string }[]; tools?: unknown[] }
        peticiones.push({ tools: Boolean(b.tools?.length), system: b.messages[0]?.content ?? '' })
        if (b.tools?.length) {
          res.writeHead(400, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ error: { message: 'registry.ollama.ai/library/qwen3:0.6b does not support tools', type: 'api_error' } }))
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const enviar = (t: string): void => void res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`)
        cola = cola.then(async () => {
          const seq = ctx.getSequence()
          const sesion = new LlamaChatSession({ contextSequence: seq, systemPrompt: b.messages[0]?.content ?? '' })
          const hist = b.messages.slice(1, -1)
          sesion.setChatHistory([
            { type: 'system', text: b.messages[0]?.content ?? '' },
            ...hist.map((m) => (m.role === 'assistant' ? { type: 'model' as const, response: [m.content] } : { type: 'user' as const, text: m.content }))
          ])
          let enPensamiento = false
          await sesion.prompt(b.messages.at(-1)!.content, {
            maxTokens: 700,
            temperature: 0.2,
            onResponseChunk: (c) => {
              // como Ollama antiguo: el razonamiento llega dentro del contenido entre <think>
              const esPensamiento = c.type === 'segment' && c.segmentType === 'thought'
              if (esPensamiento && !enPensamiento) enviar('<think>')
              if (!esPensamiento && enPensamiento) enviar('</think>\n\n')
              enPensamiento = esPensamiento
              enviar(c.text)
            }
          })
          if (enPensamiento) enviar('</think>')
          sesion.dispose()
          seq.dispose()
          res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
        })
      })
    })
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()))
    const dir2 = servidor.address()
    base = `http://127.0.0.1:${typeof dir2 === 'object' && dir2 ? dir2.port : 0}/v1`
  }, 120_000)

  afterAll(async () => {
    servidor?.close()
    await motor?.dispose()
  })

  it('motor local: un saludo se responde con texto, sin herramientas ni JSON', async () => {
    const r = await turno(createLocalProvider(provider('local', { model: '' }), motor), 'hola, ¿me escuchas?')
    expect(r.error).toBeUndefined()
    sinBasura(r.visible)
    console.info('[real] saludo local →', JSON.stringify([r.visible]))
  }, 240_000)

  it('motor local: "abre el bloc de notas" ejecuta abrir_app', async () => {
    const r = await turno(createLocalProvider(provider('local', { model: '' }), motor), 'Abre el bloc de notas (notepad), por favor.')
    expect(r.error).toBeUndefined()
    expect(r.llamadas.map((c) => c.name)).toContain('abrir_app')
    sinBasura(r.visible)
    console.info('[real] acción local →', JSON.stringify([r.llamadas, r.visible]))
  }, 240_000)

  it('servidor tipo Ollama sin herramientas: pasa a modo texto y ejecuta la <tool_call> real del modelo', async () => {
    const p = createOpenAiProvider({ config: provider('ollama', { model: 'qwen3:0.6b', baseUrl: base }), apiKey: null, fetch: (u, i) => fetch(u, i) })
    const noTools = new Set<string>()
    const r = await turno(p, 'Abre la aplicación notepad.', noTools)
    expect(r.error).toBeUndefined()
    expect(peticiones[0]?.tools).toBe(true) // primero se ofrecieron herramientas nativas…
    expect(peticiones[1]?.tools).toBe(false) // …y tras el rechazo, el catálogo va en el prompt
    expect(peticiones[1]?.system).toContain('<tool_call>')
    expect(noTools.has('ollama:qwen3:0.6b')).toBe(true)
    expect(r.llamadas.map((c) => c.name)).toContain('abrir_app')
    sinBasura(r.visible)
    console.info('[real] Ollama modo texto →', JSON.stringify([r.llamadas, r.visible]))
  }, 300_000)

  it('servidor tipo Ollama: un saludo no muestra <think> ni JSON', async () => {
    const p = createOpenAiProvider({ config: provider('ollama', { model: 'qwen3:0.6b', baseUrl: base }), apiKey: null, fetch: (u, i) => fetch(u, i) })
    const r = await turno(p, 'hola me escuchas', new Set(['ollama:qwen3:0.6b']))
    expect(r.error).toBeUndefined()
    expect(r.llamadas).toHaveLength(0)
    sinBasura(r.visible)
    console.info('[real] saludo Ollama →', JSON.stringify([r.visible]))
  }, 240_000)
})
