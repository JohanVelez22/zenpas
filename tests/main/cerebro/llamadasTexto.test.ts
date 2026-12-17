/**
 * Llamadas a herramientas escritas como texto por modelos locales (fallo de la 0.3.0: con
 * qwen2.5-coder en Ollama aparecía `{"name": "navegador_leer", "arguments": {}}` como respuesta).
 */
import { describe, expect, it } from 'vitest'
import type { BrainEvent, ChatMessage, ToolDefinition } from '@shared/types'
import { buildSystemPrompt } from '../../../src/main/cerebro/contexto'
import { catalogoHerramientasTexto, extraerLlamadasTexto, FiltroLlamadas, FiltroPensamiento, FiltroRol, finJson, limpiarEcos, quitarPensamiento } from '../../../src/main/cerebro/llamadasTexto'
import { runTurn, type AgentDeps } from '../../../src/main/cerebro/orquestador'
import { createOpenAiProvider } from '../../../src/main/cerebro/proveedores/openai'
import type { FetchLike } from '../../../src/main/cerebro/tipos'
import { fakeTools, jsonResponse, memConversations, memMemory, memSettings, provider, sseData, sseResponse } from './utilidades'

const HERRAMIENTAS: ToolDefinition[] = [
  { name: 'navegador_leer', description: 'Lee la página abierta.', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  {
    name: 'abrir_app',
    description: 'Abre una aplicación. Úsala cuando el usuario lo pida.',
    parameters: { type: 'object', properties: { nombre: { type: 'string' } }, required: ['nombre'] },
    risk: 'seguro',
    source: 'integrada',
    enabled: true
  },
  { name: 'mcp:github.crear_issue', description: 'Crea un issue.', parameters: { type: 'object', properties: {} }, risk: 'moderado', source: 'mcp', enabled: true }
]

describe('extraerLlamadasTexto', () => {
  it('detecta el JSON suelto que devolvió qwen2.5-coder (el fallo reportado)', () => {
    const r = extraerLlamadasTexto('{"name": "navegador_leer", "arguments": {}}', HERRAMIENTAS)
    expect(r?.llamadas).toEqual([{ id: expect.stringMatching(/^txt_/), name: 'navegador_leer', arguments: {} }])
    expect(r?.texto).toBe('')
  })

  it.each([
    ['<tool_call>\n{"name": "abrir_app", "arguments": {"nombre": "notepad"}}\n</tool_call>', 'Hermes/Qwen'],
    ['<tool_call>{"name": "abrir_app", "arguments": {"nombre": "notepad"}}', 'Qwen sin cerrar'],
    ['<function=abrir_app>{"nombre": "notepad"}</function>', 'Llama 3.1'],
    ['[TOOL_CALLS] [{"name": "abrir_app", "arguments": {"nombre": "notepad"}}]', 'Mistral'],
    ['<|python_tag|>{"name": "abrir_app", "parameters": {"nombre": "notepad"}}', 'Llama 3.2 python_tag'],
    ['```json\n{"name": "abrir_app", "arguments": {"nombre": "notepad"}}\n```', 'bloque de código'],
    ['{"type": "function", "function": {"name": "abrir_app", "arguments": "{\\"nombre\\": \\"notepad\\"}"}}', 'formato OpenAI con argumentos en cadena'],
    ['{"name": "abrir_app", "parameters": {"nombre": "notepad"}}', 'parameters en vez de arguments (Llama)'],
    ['{"name": "ABRIR_APP", "arguments": {"nombre": "notepad"}', 'mayúsculas y JSON truncado']
  ])('formato %s (%s)', (texto) => {
    const r = extraerLlamadasTexto(texto, HERRAMIENTAS)
    expect(r?.llamadas).toHaveLength(1)
    expect(r?.llamadas[0]).toMatchObject({ name: 'abrir_app', arguments: { nombre: 'notepad' } })
    expect(r?.texto).toBe('')
  })

  it('conserva el texto alrededor y admite varias llamadas', () => {
    const r = extraerLlamadasTexto(
      'Claro, lo hago.\n<tool_call>{"name": "abrir_app", "arguments": {"nombre": "notepad"}}</tool_call>\n<tool_call>{"name": "navegador_leer", "arguments": {}}</tool_call>',
      HERRAMIENTAS
    )
    expect(r?.llamadas.map((c) => c.name)).toEqual(['abrir_app', 'navegador_leer'])
    expect(r?.texto).toBe('Claro, lo hago.')
  })

  it('traduce nombres saneados al original (mcp:github.crear_issue)', () => {
    const r = extraerLlamadasTexto('{"name": "mcp_github_crear_issue", "arguments": {}}', HERRAMIENTAS)
    expect(r?.llamadas[0]?.name).toBe('mcp:github.crear_issue')
  })

  it('no confunde con llamadas el texto normal ni un JSON cualquiera', () => {
    expect(extraerLlamadasTexto('Hola, sí te escucho perfectamente.', HERRAMIENTAS)).toBeNull()
    expect(extraerLlamadasTexto('Aquí tienes: {"nombre": "Johan", "edad": 30}', HERRAMIENTAS)).toBeNull()
    // un objeto con "name" pero que no es una herramienta ni tiene forma de llamada
    expect(extraerLlamadasTexto('El JSON sería {"name": "Johan", "ciudad": "Cali"}', HERRAMIENTAS)).toBeNull()
    expect(extraerLlamadasTexto('```js\nconst x = {"name": "a", "b": 1}; f(x)\n```', HERRAMIENTAS)).toBeNull()
  })

  it('finJson respeta cadenas con llaves', () => {
    const t = '{"a": "}{", "b": [1, {"c": 2}]} resto'
    expect(t.slice(0, finJson(t, 0))).toBe('{"a": "}{", "b": [1, {"c": 2}]}')
    expect(finJson('{"a": 1', 0)).toBe(-1)
  })
})

describe('FiltroLlamadas (streaming)', () => {
  const filtrar = (trozos: string[]): { emitido: string; retenido: string } => {
    let emitido = ''
    const f = new FiltroLlamadas((t) => (emitido += t))
    for (const t of trozos) f.push(t)
    return { emitido, retenido: f.terminar() }
  }

  it('retiene una llamada JSON troceada desde el primer carácter', () => {
    const r = filtrar(['{"', 'name', '": "navegador', '_leer", "arguments": {}}'])
    expect(r.emitido).toBe('')
    expect(r.retenido).toBe('{"name": "navegador_leer", "arguments": {}}')
  })

  it('deja pasar el texto normal en cuanto se emite', () => {
    let emitido = ''
    const f = new FiltroLlamadas((t) => (emitido += t))
    f.push('Hola, ')
    expect(emitido).toBe('Hola, ')
    f.push('sí te escucho.')
    expect(emitido).toBe('Hola, sí te escucho.')
    expect(f.terminar()).toBe('')
  })

  it('emite el texto previo y retiene desde <tool_call> aunque la marca llegue partida', () => {
    const r = filtrar(['Voy a abrirlo. <to', 'ol_call>{"name": "abrir_app"', ', "arguments": {"nombre": "x"}}</tool_call>'])
    expect(r.emitido).toBe('Voy a abrirlo. ')
    expect(r.retenido).toContain('<tool_call>')
  })

  it('no retiene un "<" o una llave normal a mitad de frase', () => {
    expect(filtrar(['Si a < b entonces ', 'sigue.']).emitido).toBe('Si a < b entonces sigue.')
    expect(filtrar(['El conjunto {1, 2} ', 'tiene dos.']).emitido).toBe('El conjunto {1, 2} tiene dos.')
  })

  it('retiene JSON con forma de llamada a mitad de texto', () => {
    const r = filtrar(['Leo la página: {"na', 'me": "navegador_leer", "arguments": {}}'])
    expect(r.emitido).toBe('Leo la página: ')
    expect(r.retenido).toBe('{"name": "navegador_leer", "arguments": {}}')
  })
})

describe('FiltroPensamiento (<think> de DeepSeek-R1 / Qwen3)', () => {
  const pasar = (trozos: string[]): string => {
    let out = ''
    const f = new FiltroPensamiento((t) => (out += t))
    for (const t of trozos) f.push(t)
    f.terminar()
    return out
  }
  it('quita el bloque aunque las marcas lleguen partidas', () => {
    expect(pasar(['<thi', 'nk>Debo saludar…</th', 'ink>\n\nHola Johan.'])).toBe('Hola Johan.')
    expect(pasar(['Hola ', '<think>x</think>', 'qué tal'])).toBe('Hola qué tal')
  })
  it('deja pasar texto con "<" normal y un bloque sin cerrar no se muestra', () => {
    expect(pasar(['a < b y ', 'c <t'])).toBe('a < b y c <t')
    expect(pasar(['<think>pensando sin fin'])).toBe('')
  })
  it('quitarPensamiento sobre texto completo', () => {
    expect(quitarPensamiento('<think>\nhmm\n</think>\n\nRespuesta')).toBe('Respuesta')
  })
})

describe('catálogo para modelos sin herramientas nativas', () => {
  it('describe herramientas, parámetros y el formato <tool_call>', () => {
    const c = catalogoHerramientasTexto(HERRAMIENTAS)
    expect(c).toContain('<tool_call>')
    expect(c).toContain('- abrir_app {nombre: string}: Abre una aplicación.')
    expect(c).toContain('- navegador_leer {}')
  })

  it('el prompt incluye el catálogo solo en modo texto', () => {
    const settings = memSettings().get()
    expect(buildSystemPrompt({ settings, memories: [], tools: [], herramientasTexto: HERRAMIENTAS })).toContain('<tool_call>')
    expect(buildSystemPrompt({ settings, memories: [], tools: HERRAMIENTAS })).not.toContain('<tool_call>')
  })
})

/* ───── Integración: orquestador + proveedor OpenAI-compatible (Ollama) con fetch simulado ───── */

interface Peticion {
  body: { messages: { role: string; content: string | null }[]; tools?: unknown[] }
}

function escenario(respuestas: ((p: Peticion) => Response)[]) {
  const peticiones: Peticion[] = []
  const fetchFalso: FetchLike = async (_url, init) => {
    const p: Peticion = { body: JSON.parse(String(init?.body)) }
    peticiones.push(p)
    const r = respuestas[peticiones.length - 1]
    if (!r) throw new Error('petición inesperada')
    return r(p)
  }
  const ollama = createOpenAiProvider({
    config: provider('ollama', { model: 'qwen2.5-coder:latest', baseUrl: 'http://127.0.0.1:11434/v1' }),
    apiKey: null,
    fetch: fetchFalso
  })
  const tools = fakeTools(
    [
      { name: 'navegador_leer', description: 'Lee la página abierta.' },
      { name: 'abrir_app', description: 'Abre una aplicación.', parameters: { type: 'object', properties: { nombre: { type: 'string' } } } }
    ],
    (call) => ({ ok: true, content: call.name === 'abrir_app' ? `Abierto ${String(call.arguments['nombre'])}` : 'Título: Google' })
  )
  const conversations = memConversations()
  const events: BrainEvent[] = []
  const deps: AgentDeps = {
    tools,
    memory: memMemory(),
    conversations,
    getSettings: () => memSettings().get(),
    setOrb: () => undefined,
    emit: (e) => events.push(e),
    activeProvider: () => ollama,
    nextFallback: async () => null,
    noToolsModels: new Set()
  }
  const id = conversations.create('t')
  const enviar = async (texto: string): Promise<void> => {
    conversations.append(id, { id: `u${Date.now()}`, role: 'user', content: texto, createdAt: Date.now() })
    await runTurn(deps, { conversationId: id, userText: texto, signal: new AbortController().signal })
  }
  const visible = (): string =>
    events
      .filter((e): e is Extract<BrainEvent, { type: 'token' }> => e.type === 'token')
      .map((e) => e.text)
      .join('')
  const fin = (): ChatMessage => (events.filter((e) => e.type === 'end').at(-1) as Extract<BrainEvent, { type: 'end' }>).message
  return { peticiones, tools, events, enviar, visible, fin, deps, conversations, id }
}

const contenidoSse = (trozos: string[]): Response =>
  sseResponse([...trozos.map((t) => sseData({ choices: [{ delta: { content: t } }] })), sseData({ choices: [{ delta: {}, finish_reason: 'stop' }] }), 'data: [DONE]\n\n'])

describe('integración con Ollama (qwen2.5-coder)', () => {
  it('ejecuta la llamada que el modelo escribió como texto y nunca muestra el JSON', async () => {
    const s = escenario([
      () => contenidoSse(['{"name": "nav', 'egador_leer", "arguments": {}}']),
      (p) => {
        // la segunda petición lleva la llamada nativa y su resultado
        const roles = p.body.messages.map((m) => m.role)
        expect(roles.slice(-2)).toEqual(['assistant', 'tool'])
        return contenidoSse(['La página abierta ', 'es Google.'])
      }
    ])
    await s.enviar('lee la página que tengo abierta')
    expect(s.tools.calls.map((c) => c.name)).toEqual(['navegador_leer'])
    expect(s.visible()).not.toContain('"name"')
    expect(s.visible()).toContain('La página abierta es Google.')
    expect(s.fin().content).not.toContain('{')
    expect(s.events.some((e) => e.type === 'error')).toBe(false)
  })

  it('un saludo normal se muestra tal cual', async () => {
    const s = escenario([() => contenidoSse(['Hola Johan, ', 'sí te escucho.'])])
    await s.enviar('hola me escuchas')
    expect(s.visible()).toBe('Hola Johan, sí te escucho.')
    expect(s.tools.calls).toHaveLength(0)
  })

  it('modelo sin herramientas (Ollama responde "does not support tools"): reintenta con el catálogo en el prompt y ejecuta <tool_call>', async () => {
    const s = escenario([
      () => jsonResponse({ error: { message: 'registry.ollama.ai/library/gemma2:latest does not support tools', type: 'api_error' } }, 400),
      (p) => {
        expect(p.body.tools).toBeUndefined()
        expect(p.body.messages[0]!.content).toContain('<tool_call>')
        expect(p.body.messages[0]!.content).toContain('abrir_app')
        return contenidoSse(['<tool_call>{"name": "abrir_app", ', '"arguments": {"nombre": "notepad"}}</tool_call>'])
      },
      (p) => {
        // sin herramientas nativas, el resultado vuelve como texto
        expect(p.body.messages.at(-1)!.content).toContain('<tool_response>\nabrir_app: Abierto notepad')
        expect(p.body.messages.at(-2)!.content).toBe('<tool_call>{"name":"abrir_app","arguments":{"nombre":"notepad"}}</tool_call>')
        return contenidoSse(['Listo, abrí el bloc de notas.'])
      }
    ])
    await s.enviar('abre el bloc de notas')
    expect(s.tools.calls).toEqual([expect.objectContaining({ name: 'abrir_app', arguments: { nombre: 'notepad' } })])
    expect(s.visible()).toBe('Listo, abrí el bloc de notas.')
    expect(s.deps.noToolsModels.has('ollama:qwen2.5-coder:latest')).toBe(true)

  })

  it('tras saber que el modelo no admite herramientas, el siguiente turno va directo en modo texto', async () => {
    const s = escenario([
      (p) => {
        expect(p.body.tools).toBeUndefined()
        return contenidoSse(['Hola, aquí estoy.'])
      }
    ])
    s.deps.noToolsModels.add('ollama:qwen2.5-coder:latest')
    await s.enviar('hola')
    expect(s.peticiones).toHaveLength(1)
    expect(s.visible()).toBe('Hola, aquí estoy.')
  })

  it('respuesta no streaming (JSON completo) con la llamada en el contenido', async () => {
    const s = escenario([
      () => jsonResponse({ choices: [{ message: { content: '{"name": "abrir_app", "arguments": {"nombre": "calc"}}' }, finish_reason: 'stop' }] }),
      () => jsonResponse({ choices: [{ message: { content: 'Abrí la calculadora.' }, finish_reason: 'stop' }] })
    ])
    await s.enviar('abre la calculadora')
    expect(s.tools.calls.map((c) => c.arguments)).toEqual([{ nombre: 'calc' }])
    expect(s.visible()).toBe('Abrí la calculadora.')
  })

  it('no muestra ecos del formato interno ([Usé: …], <tool_response>)', async () => {
    const s = escenario([() => contenidoSse(['Listo. ', '[Usé: abrir_app]'])])
    await s.enviar('x')
    expect(s.visible()).toBe('Listo. ')
  })

  it('no muestra el razonamiento <think> de un modelo de Ollama', async () => {
    const s = escenario([() => contenidoSse(['<think>El usuario saluda', '.</think>\n\n', 'Hola, te escucho.'])])
    await s.enviar('hola')
    expect(s.visible()).toBe('Hola, te escucho.')
  })

  it('el historial guardado no contiene el JSON crudo', async () => {
    const s = escenario([() => contenidoSse(['Voy. {"name": "abrir_app", "arguments": {"nombre": "x"}}']), () => contenidoSse(['Hecho.'])])
    await s.enviar('abre x')
    const msgs = s.conversations.get(s.id)!.messages
    const conLlamada = msgs.find((m) => m.toolCalls?.length)!
    expect(conLlamada.content).toBe('Voy.')
    expect(msgs.every((m) => !m.content.includes('"arguments"'))).toBe(true)
  })
})

describe('FiltroRol (etiqueta «assistant» filtrada al principio)', () => {
  const pasar = (trozos: string[]): string => {
    let out = ''
    const f = new FiltroRol((t) => (out += t))
    for (const t of trozos) f.push(t)
    f.terminar()
    return out
  }
  it('quita «assistant» suelto, partido entre fragmentos', () => {
    expect(pasar(['assi', 'stant', '\n', 'Uso Qwen3 4B.'])).toBe('Uso Qwen3 4B.')
    expect(pasar(['assistant ', 'Hola'])).toBe('Hola')
    expect(pasar(['<|im_start|>', 'assistant\n', 'Listo.'])).toBe('Listo.')
    expect(pasar(['Assistant: ', 'Hecho.'])).toBe('Hecho.')
    expect(pasar(['assistant'])).toBe('')
  })
  it('no toca respuestas normales', () => {
    expect(pasar(['As', 'í es, ', 'listo.'])).toBe('Así es, listo.')
    expect(pasar(['Asistente de voz activado.'])).toBe('Asistente de voz activado.')
    expect(pasar(['Hola, ', 'assistant es una palabra.'])).toBe('Hola, assistant es una palabra.')
    expect(pasar(['assistants ', 'x'])).toBe('assistants x')
    expect(pasar(['  ', 'Son las 8.'])).toBe('  Son las 8.')
  })
  it('limpiarEcos quita restos de plantilla', () => {
    expect(limpiarEcos('assistant\nSon las 8.')).toBe('Son las 8.')
    expect(limpiarEcos('Hecho.<|im_end|>')).toBe('Hecho.')
  })
})
