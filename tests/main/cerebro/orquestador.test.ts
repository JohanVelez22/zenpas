import { describe, expect, it } from 'vitest'
import type { BrainEvent, OrbState, ProviderConfig } from '@shared/types'
import { ProviderError } from '../../../src/main/cerebro/errores'
import { MAX_TOOL_STEPS, pideVariasConsultas, quitarCorchetes, runTurn, type AgentDeps } from '../../../src/main/cerebro/orquestador'
import type { ChatProvider, ChatRequest, ChatResponse } from '../../../src/main/cerebro/tipos'
import { fakeTools, memConversations, memMemory, memSettings, provider, tick } from './utilidades'

type Script = (req: ChatRequest, n: number) => Promise<ChatResponse> | ChatResponse

function fakeProvider(config: ProviderConfig, script: Script): ChatProvider & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = []
  return {
    config,
    requests,
    historyBudget: 10_000,
    resolveModel: async () => config.model,
    chat: async (req) => {
      requests.push({ ...req, messages: [...req.messages] })
      return script(req, requests.length)
    }
  }
}

function setup(opts: { active: ChatProvider; fallback?: ChatProvider | null; tools?: ReturnType<typeof fakeTools>; recover?: AgentDeps['recover'] }) {
  const conversations = memConversations()
  const events: BrainEvent[] = []
  const orb: OrbState[] = []
  const tools = opts.tools ?? fakeTools([], () => ({ ok: true, content: '' }))
  const memory = memMemory(['Le gusta el café solo'])
  const settings = memSettings({ userName: 'Johan' })
  const deps: AgentDeps = {
    tools,
    memory,
    conversations,
    getSettings: () => settings.get(),
    updateSettings: (p) => {
      settings.update(p)
    },
    setOrb: (s) => orb.push(s),
    emit: (e) => events.push(e),
    activeProvider: () => opts.active,
    nextFallback: async (tried) => (opts.fallback && !tried.has(opts.fallback.config.id) ? opts.fallback : null),
    recover: opts.recover,
    noToolsModels: new Set()
  }
  const id = conversations.create('t')
  const userText = 'abre el bloc de notas'
  conversations.append(id, { id: 'u1', role: 'user', content: userText, createdAt: 1 })
  return { deps, id, userText, events, orb, conversations, tools, memory, settings }
}

const tokensOf = (events: BrainEvent[]): string =>
  events
    .filter((e): e is Extract<BrainEvent, { type: 'token' }> => e.type === 'token')
    .map((e) => e.text)
    .join('')

describe('runTurn (orquestador)', () => {
  it('ejecuta herramientas, guarda los mensajes y termina con la respuesta final', async () => {
    const tools = fakeTools([{ name: 'abrir_app' }], (call) => ({ ok: true, content: `abierto ${String(call.arguments['nombre'])}` }))
    const active = fakeProvider(provider('openai'), (req, n) => {
      if (n === 1) {
        req.onToken('Voy.')
        return { text: 'Voy.', toolCalls: [{ id: 'c1', name: 'abrir_app', arguments: { nombre: 'notepad' } }], stopReason: 'tool_calls' }
      }
      req.onToken('Listo, ya está abierto.')
      return { text: 'Listo, ya está abierto.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })

    expect(s.events.map((e) => e.type)).toEqual(['start', 'token', 'tool-start', 'tool-end', 'token', 'token', 'end'])
    expect(tokensOf(s.events)).toBe('Voy.\n\nListo, ya está abierto.')
    const end = s.events.at(-1) as Extract<BrainEvent, { type: 'end' }>
    expect(end.message.content).toBe('Voy.\n\nListo, ya está abierto.')
    // confirm siempre devuelve true: la confirmación real es responsabilidad del ToolRegistry
    expect(await s.tools.contexts[0]!.confirm({ tool: 'abrir_app', risk: 'peligroso', summary: '', arguments: {} })).toBe(true)
    expect(s.tools.contexts[0]!.conversationId).toBe(s.id)
    const roles = s.conversations.get(s.id)!.messages.map((m) => m.role)
    expect(roles).toEqual(['user', 'assistant', 'tool', 'assistant'])
    const toolMsg = s.conversations.get(s.id)!.messages[2]!
    expect(toolMsg).toMatchObject({ toolCallId: 'c1', name: 'abrir_app', content: 'abierto notepad' })
    // segunda llamada al modelo incluye el resultado de la herramienta
    expect(active.requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool'])
    expect(s.orb).toEqual(['pensando', 'ejecutando', 'pensando', 'reposo'])
    expect(s.orb).not.toContain('hablando')
  })

  it('construye el prompt de sistema con personalidad, usuario, fecha, recuerdos y nota de herramientas', async () => {
    const tools = fakeTools([{ name: 'hora' }], () => ({ ok: true, content: '' }))
    const active = fakeProvider(provider('openai'), () => ({ text: 'hola', toolCalls: [], stopReason: 'stop' }))
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    const sys = active.requests[0]!.system
    expect(sys).toContain('JARVIS')
    expect(sys).toContain('Johan')
    expect(sys).toContain('Fecha local')
    expect(sys).not.toMatch(/\d{1,2}:\d{2}/)
    expect(sys).toContain('Le gusta el café solo')
    expect(sys).toMatch(/herramientas/)
    expect(s.memory.queries).toEqual([s.userText])
  })

  it('limita el bucle a MAX_TOOL_STEPS y fuerza una respuesta final sin herramientas', async () => {
    const nombres = Array.from({ length: MAX_TOOL_STEPS + 2 }, (_, i) => `h${i}`)
    const tools = fakeTools(nombres.map((name) => ({ name })), () => ({ ok: true, content: 'otra vez' }))
    const active = fakeProvider(provider('openai'), (req, n) =>
      req.tools.length ? { text: '', toolCalls: [{ id: `c${n}`, name: nombres[n % nombres.length]!, arguments: {} }], stopReason: 'tool_calls' } : { text: 'Me rindo.', toolCalls: [], stopReason: 'stop' }
    )
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    expect(s.tools.calls).toHaveLength(MAX_TOOL_STEPS)
    expect(active.requests).toHaveLength(MAX_TOOL_STEPS + 1)
    expect(active.requests.at(-1)!.tools).toHaveLength(0)
    expect((s.events.at(-1) as Extract<BrainEvent, { type: 'end' }>).message.content).toContain('Me rindo.')
  })

  it('la misma herramienta con argumentos distintos: como mucho 3 veces por turno', async () => {
    const tools = fakeTools([{ name: 'bucle' }], () => ({ ok: true, content: 'otra vez' }))
    const active = fakeProvider(provider('openai'), (req, n) =>
      req.tools.length ? { text: '', toolCalls: [{ id: `c${n}`, name: 'bucle', arguments: { n } }], stopReason: 'tool_calls' } : { text: 'Me rindo.', toolCalls: [], stopReason: 'stop' }
    )
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    expect(s.tools.calls).toHaveLength(3)
    expect(active.requests.at(-1)!.tools).toHaveLength(0)
    expect((s.events.at(-1) as Extract<BrainEvent, { type: 'end' }>).message.content).toContain('Me rindo.')
  })

  it('reintenta sin herramientas si el modelo no las admite', async () => {
    const tools = fakeTools([{ name: 'x' }], () => ({ ok: true, content: '' }))
    const active = fakeProvider(provider('ollama', { model: 'gemma:2b' }), (req) => {
      if (req.tools.length) throw new ProviderError('tools-unsupported', 'no tools')
      return { text: 'Sin herramientas va bien.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    expect(active.requests.map((r) => r.tools.length)).toEqual([1, 0])
    expect(s.deps.noToolsModels.has('ollama:gemma:2b')).toBe(true)
    expect(s.events.at(-1)!.type).toBe('end')
  })

  it('si el proveedor falla por red, usa el siguiente disponible y lo indica en el texto', async () => {
    const active = fakeProvider(provider('openrouter'), () => {
      throw new ProviderError('network', 'Sin conexión a internet')
    })
    const fallback = fakeProvider(provider('local', { name: 'Zenpas Local' }), (req) => {
      req.onToken('Hola desde local.')
      return { text: 'Hola desde local.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, fallback })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    const text = tokensOf(s.events)
    expect(text).toMatch(/OpenRouter no está disponible.*Zenpas Local/)
    expect(text).toContain('Hola desde local.')
    expect(s.events.at(-1)!.type).toBe('end')
    expect(s.orb.at(-1)).toBe('reposo')
  })

  it('intenta recuperar el proveedor (arrancar Ollama) antes del fallback', async () => {
    let up = false
    const active = fakeProvider(provider('ollama', { model: 'q' }), () => {
      if (!up) throw new ProviderError('network', 'Ollama no está en ejecución')
      return { text: 'ok', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({
      active,
      recover: async () => {
        up = true
        return true
      }
    })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    expect(active.requests).toHaveLength(2)
    expect(s.events.at(-1)!.type).toBe('end')
  })

  it('emite error claro y pone el orbe en error si no hay alternativa', async () => {
    const active = fakeProvider(provider('openai'), () => {
      throw new ProviderError('auth', 'La clave API de OpenAI es inválida')
    })
    const s = setup({ active, fallback: null })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    expect(s.events.at(-1)).toEqual({ type: 'error', conversationId: s.id, error: 'La clave API de OpenAI es inválida' })
    expect(s.orb.at(-1)).toBe('error')
  })

  it('los errores de herramientas se devuelven al modelo sin romper el turno', async () => {
    const tools = fakeTools([{ name: 'falla' }], () => {
      throw new Error('disco lleno')
    })
    const active = fakeProvider(provider('openai'), (_req, n) =>
      n === 1 ? { text: '', toolCalls: [{ id: 'c1', name: 'falla', arguments: {} }], stopReason: 'tool_calls' } : { text: 'No pude.', toolCalls: [], stopReason: 'stop' }
    )
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: new AbortController().signal })
    const toolEnd = s.events.find((e) => e.type === 'tool-end') as Extract<BrainEvent, { type: 'tool-end' }>
    expect(toolEnd.ok).toBe(false)
    expect(toolEnd.result).toContain('disco lleno')
    expect(s.events.at(-1)!.type).toBe('end')
  })

  it('al detener, termina con el texto parcial y vuelve a reposo', async () => {
    const ctrl = new AbortController()
    const active = fakeProvider(provider('openai'), (req) => {
      req.onToken('Empiezo a')
      ctrl.abort()
      return { text: 'Empiezo a', toolCalls: [], stopReason: 'abort' }
    })
    const s = setup({ active })
    await runTurn(s.deps, { conversationId: s.id, userText: s.userText, signal: ctrl.signal })
    const end = s.events.at(-1) as Extract<BrainEvent, { type: 'end' }>
    expect(end.type).toBe('end')
    expect(end.message.content).toBe('Empiezo a')
    expect(s.orb.at(-1)).toBe('reposo')
  })
})

describe('negativas de modelos locales', () => {
  const herramientas = () => fakeTools([{ name: 'buscar_web' }], () => ({ ok: true, content: 'Busqué en youtube.' }))

  it('si el modelo dice que no puede teniendo la herramienta, no se muestra y se reintenta recordándosela', async () => {
    const active = Object.assign(
      fakeProvider(provider('ollama'), (req, n) => {
        const t =
          n === 1
            ? 'Mis disculpas, pero como asistente de escritura, no tengo la capacidad de interactuar con YouTube.'
            : n === 2
              ? ''
              : 'Listo, busqué el canal en YouTube.'
        if (t) req.onToken(t)
        if (n === 2) return { text: '', toolCalls: [{ id: 'c1', name: 'buscar_web', arguments: { consulta: 'la cueva de zen-pas', motor: 'youtube' } }], stopReason: 'tool_calls' }
        return { text: t, toolCalls: [], stopReason: 'stop' }
      }),
      { maxHerramientas: 10 }
    )
    const s = setup({ active, tools: herramientas() })
    const warn = console.warn
    console.warn = () => undefined
    try {
      await runTurn(s.deps, { conversationId: s.id, userText: 'busca en youtube el canal la cueva de zen-pas', signal: new AbortController().signal })
    } finally {
      console.warn = warn
    }
    expect(tokensOf(s.events)).toBe('Listo, busqué el canal en YouTube.')
    expect(s.tools.calls.map((c) => c.name)).toEqual(['buscar_web'])
    // el reintento lleva el recordatorio con las herramientas, que no queda guardado
    const ultimo = active.requests[1]!.messages.at(-1)!
    expect(ultimo.role).toBe('user')
    expect(ultimo.content).toMatch(/buscar_web/)
    expect(s.conversations.get(s.id)!.messages.some((m) => /Recordatorio del sistema/.test(m.content))).toBe(false)
  })

  it('solo reintenta una vez: si se vuelve a negar, se muestra la respuesta', async () => {
    const active = Object.assign(
      fakeProvider(provider('ollama'), (req) => {
        req.onToken('No puedo acceder a internet.')
        return { text: 'No puedo acceder a internet.', toolCalls: [], stopReason: 'stop' }
      }),
      { maxHerramientas: 10 }
    )
    const s = setup({ active, tools: herramientas() })
    const warn = console.warn
    console.warn = () => undefined
    try {
      await runTurn(s.deps, { conversationId: s.id, userText: 'busca en youtube algo', signal: new AbortController().signal })
    } finally {
      console.warn = warn
    }
    expect(active.requests).toHaveLength(2)
    expect(tokensOf(s.events)).toBe('No puedo acceder a internet.')
  })

  it('«Abriendo Word...» sin herramienta no se da por hecho: reintenta y, si sigue igual, lo dice', async () => {
    const active = Object.assign(
      fakeProvider(provider('ollama'), (req) => {
        req.onToken('Abriendo Word...')
        return { text: 'Abriendo Word...', toolCalls: [], stopReason: 'stop' }
      }),
      { maxHerramientas: 10 }
    )
    const s = setup({ active, tools: herramientas() })
    const warn = console.warn
    console.warn = () => undefined
    try {
      await runTurn(s.deps, { conversationId: s.id, userText: 'abre Word y escribe una carta para Ana', signal: new AbortController().signal })
    } finally {
      console.warn = warn
    }
    expect(active.requests).toHaveLength(2)
    expect(tokensOf(s.events)).toMatch(/^No llegué a hacerlo/)
    expect(tokensOf(s.events)).not.toContain('Abriendo')
  })

  it('una pregunta respondida no se toma por una acción fingida', async () => {
    const active = Object.assign(
      fakeProvider(provider('ollama'), (req) => {
        req.onToken('Abro los ojos a las seis, como tú.')
        return { text: 'Abro los ojos a las seis, como tú.', toolCalls: [], stopReason: 'stop' }
      }),
      { maxHerramientas: 10 }
    )
    const s = setup({ active, tools: herramientas() })
    await runTurn(s.deps, { conversationId: s.id, userText: '¿a qué hora te despiertas?', signal: new AbortController().signal })
    expect(active.requests).toHaveLength(1)
  })

  it('una respuesta normal de un modelo local con herramientas se entrega igual (retenida hasta el final)', async () => {
    const active = Object.assign(
      fakeProvider(provider('ollama'), (req) => {
        req.onToken('Son las ')
        req.onToken('cinco.')
        return { text: 'Son las cinco.', toolCalls: [], stopReason: 'stop' }
      }),
      { maxHerramientas: 10 }
    )
    const s = setup({ active, tools: herramientas() })
    await runTurn(s.deps, { conversationId: s.id, userText: 'busca la hora', signal: new AbortController().signal })
    expect(active.requests).toHaveLength(1)
    expect(tokensOf(s.events)).toBe('Son las cinco.')
    expect((s.events.at(-1) as Extract<BrainEvent, { type: 'end' }>).message.content).toBe('Son las cinco.')
  })

  it('con una primera frase que no es negativa, el texto sigue en streaming (la voz empieza antes)', async () => {
    let tokensAntesDeTerminar = 0
    const s0 = { events: [] as BrainEvent[] }
    const active = Object.assign(
      fakeProvider(provider('ollama'), (req) => {
        req.onToken('Claro, ahora mismo te busco el canal en YouTube. ')
        tokensAntesDeTerminar = s0.events.filter((e) => e.type === 'token').length
        req.onToken('Un momento.')
        return { text: '', toolCalls: [], stopReason: 'stop' }
      }),
      { maxHerramientas: 10 }
    )
    const s = setup({ active, tools: herramientas() })
    s0.events = s.events
    await runTurn(s.deps, { conversationId: s.id, userText: 'busca en youtube algo', signal: new AbortController().signal })
    expect(tokensAntesDeTerminar).toBe(1)
    expect(tokensOf(s.events)).toBe('Claro, ahora mismo te busco el canal en YouTube. Un momento.')
  })
})

describe('llamadas repetidas (caso real: hora_fecha 4 veces, precio_divisa 8 veces)', () => {
  it('no vuelve a ejecutar la misma llamada y fuerza la respuesta con el resultado', async () => {
    const ejecuciones: string[] = []
    const tools = fakeTools([{ name: 'hora_fecha' }], (c) => {
      ejecuciones.push(c.name)
      return { ok: true, content: 'Es miércoles, 9 de diciembre de 2026, 03:32.' }
    })
    let pasos = 0
    const sinHerramientas: boolean[] = []
    const active = fakeProvider(provider('openai'), (req) => {
      pasos++
      sinHerramientas.push(req.tools.length === 0)
      if (req.tools.length) return { text: '', toolCalls: [{ id: `c${pasos}`, name: 'hora_fecha', arguments: {} }], stopReason: 'tool_calls' }
      return { text: 'Son las 3:32.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'consulta la hora y dime si ya es tarde', signal: new AbortController().signal })
    expect(ejecuciones).toEqual(['hora_fecha'])
    expect(pasos).toBe(3)
    expect(sinHerramientas).toEqual([false, false, true])
    const ultimo = active.requests[2]!.messages.at(-1)!
    expect(ultimo.content).toMatch(/03:32/)
    const msgs = s.conversations.get(s.id)!.messages
    expect(msgs.at(-1)!.content).toBe('Son las 3:32.')
  })

  it('una acción con confirmación (abrir_aplicacion) no se repite aunque cambien mayúsculas', async () => {
    const ejecuciones: unknown[] = []
    const tools = fakeTools([{ name: 'abrir_aplicacion' }], (c) => {
      ejecuciones.push(c.arguments)
      return { ok: true, content: 'Abierta calculadora.' }
    })
    let n = 0
    const active = fakeProvider(provider('openai'), (req) => {
      n++
      if (req.tools.length) return { text: '', toolCalls: [{ id: `c${n}`, name: 'abrir_aplicacion', arguments: { nombre: n === 1 ? 'calculadora' : 'Calculadora ' } }], stopReason: 'tool_calls' }
      return { text: '', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'abre la calculadora y avísame', signal: new AbortController().signal })
    expect(ejecuciones).toHaveLength(1)
    // sin texto final: se muestra el resultado de la acción en vez de «Hecho.»
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Abierta calculadora.')
  })
  it('una consulta ya resuelta no se repite con otros argumentos (hora_fecha con zona)', async () => {
    const ejecuciones: unknown[] = []
    const tools = fakeTools([{ name: 'hora_fecha' }], (c) => {
      ejecuciones.push(c.arguments)
      return { ok: true, content: 'Son las 04:17.' }
    })
    let n = 0
    const active = fakeProvider(provider('openai'), (req) => {
      n++
      if (req.tools.length) return { text: '', toolCalls: [{ id: `c${n}`, name: 'hora_fecha', arguments: n === 1 ? {} : { zona: 'America/Bogota' } }], stopReason: 'tool_calls' }
      return { text: 'Son las 04:17.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: '¿qué hora es?', signal: new AbortController().signal })
    expect(ejecuciones).toHaveLength(1)
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Son las 04:17.')
  })

  it('tras poner música no «reanuda» otra app en el mismo paso, y no renombra dos veces', async () => {
    const ejecuciones: string[] = []
    const tools = fakeTools([{ name: 'reproducir_musica' }, { name: 'control_multimedia' }, { name: 'renombrar_archivo' }], (c) => {
      ejecuciones.push(c.name)
      return { ok: true, content: 'Hecho' }
    })
    let n = 0
    const active = fakeProvider(provider('openai'), (req) => {
      n++
      if (n === 1)
        return {
          text: '',
          toolCalls: [
            { id: 'a', name: 'reproducir_musica', arguments: { consulta: 'Despacito', servicio: 'youtube' } },
            { id: 'b', name: 'control_multimedia', arguments: { accion: 'reanudar' } }
          ],
          stopReason: 'tool_calls'
        }
      if (n === 2) return { text: '', toolCalls: [{ id: 'c', name: 'reproducir_musica', arguments: { consulta: 'despacito' } }], stopReason: 'tool_calls' }
      return { text: 'Sonando.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'pon Despacito en YouTube', signal: new AbortController().signal })
    expect(ejecuciones).toEqual(['reproducir_musica'])
  })

  it('no muestra el JSON de una llamada escrita en el texto junto a una llamada nativa', async () => {
    const tools = fakeTools([{ name: 'eliminar_archivo' }], () => ({ ok: true, content: 'Lo mandé a la papelera.' }))
    let n = 0
    const active = fakeProvider(provider('openai'), () => {
      n++
      if (n === 1)
        return { text: 'Voy. {"name": "eliminar_archivo", "arguments": {"nombre": "nota final"}}', toolCalls: [{ id: 'x', name: 'eliminar_archivo', arguments: { nombre: 'nota final' } }], stopReason: 'tool_calls' }
      return { text: 'Lo mandé a la papelera.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'borra nota final', signal: new AbortController().signal })
    const textos = s.conversations.get(s.id)!.messages.map((m) => m.content).join(' ')
    expect(textos).not.toContain('"arguments"')
  })

  it('si se piden varias consultas a la vez, sí se repite la herramienta', async () => {
    const ejecuciones: unknown[] = []
    const tools = fakeTools([{ name: 'hora_fecha' }], (c) => {
      ejecuciones.push(c.arguments)
      return { ok: true, content: 'ok' }
    })
    let n = 0
    const active = fakeProvider(provider('openai'), (req) => {
      n++
      if (req.tools.length && n <= 2) return { text: '', toolCalls: [{ id: `c${n}`, name: 'hora_fecha', arguments: { zona: n === 1 ? 'Europe/Madrid' : 'Asia/Tokyo' } }], stopReason: 'tool_calls' }
      return { text: 'Listo.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'qué hora es en Madrid y en Tokio', signal: new AbortController().signal })
    expect(ejecuciones).toHaveLength(2)
  })

  it('pideVariasConsultas distingue una consulta de varias', () => {
    expect(pideVariasConsultas('¿qué hora es?')).toBe(false)
    expect(pideVariasConsultas('¿en cuánto está el dólar?')).toBe(false)
    expect(pideVariasConsultas('el dólar y el euro')).toBe(true)
    expect(pideVariasConsultas('Madrid, Tokio')).toBe(true)
  })
  it('quita los corchetes que envuelven toda la respuesta', () => {
    expect(quitarCorchetes('[Ya abrí la calculadora.]')).toBe('Ya abrí la calculadora.')
    expect(quitarCorchetes('Mira [esto] aquí')).toBe('Mira [esto] aquí')
    expect(quitarCorchetes('[a] y [b]')).toBe('[a] y [b]')
  })

  it('una respuesta final entre corchetes se muestra y se guarda sin ellos', async () => {
    const active = fakeProvider(provider('openai'), () => ({ text: '[Ya abrí la calculadora.]', toolCalls: [], stopReason: 'stop' }))
    const s = setup({ active })
    await runTurn(s.deps, { conversationId: s.id, userText: 'abre la calculadora', signal: new AbortController().signal })
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Ya abrí la calculadora.')
  })

  it('si el modelo no responde nada, se reintenta una vez con un recordatorio', async () => {
    const ejecuciones: unknown[] = []
    const tools = fakeTools([{ name: 'abrir_aplicacion' }], (c) => {
      ejecuciones.push(c.arguments)
      return { ok: true, content: 'Abrí la Calculadora.' }
    })
    let n = 0
    const active = fakeProvider(provider('openai'), (req) => {
      n++
      if (n === 1) return { text: '', toolCalls: [], stopReason: 'stop' }
      const ultimo = req.messages.at(-1)
      if (req.tools.length && ultimo?.role === 'user' && /no respondiste nada/.test(ultimo.content)) {
        return { text: '', toolCalls: [{ id: 'c2', name: 'abrir_aplicacion', arguments: { nombre: 'calculadora' } }], stopReason: 'tool_calls' }
      }
      return { text: 'Listo, abierta.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'abre la calculadora y avísame', signal: new AbortController().signal })
    expect(ejecuciones).toHaveLength(1)
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Listo, abierta.')
  })
  it('una orden rápida se ejecuta sin llamar al modelo', async () => {
    const ejecuciones: unknown[] = []
    const tools = fakeTools([{ name: 'control_volumen' }], (c) => {
      ejecuciones.push(c.arguments)
      return { ok: true, content: 'Volumen: 60 %' }
    })
    let llamadasModelo = 0
    const active = fakeProvider(provider('openai'), () => {
      llamadasModelo++
      return { text: 'no', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'Sube el volumen', signal: new AbortController().signal })
    expect(llamadasModelo).toBe(0)
    expect(ejecuciones).toEqual([{ accion: 'subir' }])
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Volumen: 60 %')
  })

  it('«me llamo…» se aprende, cambia el nombre de los ajustes y no usa herramientas', async () => {
    const tools = fakeTools([{ name: 'reproducir_musica' }], () => ({ ok: true, content: 'sonando' }))
    const active = fakeProvider(provider('openai'), (req) => {
      req.onToken('Encantado, Pascal.')
      return { text: 'Encantado, Pascal.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    s.settings.update({ userName: 'Johan' })
    await runTurn(s.deps, { conversationId: s.id, userText: 'me llamo Pascal y me gusta el rock', signal: new AbortController().signal })
    expect(s.settings.get().userName).toBe('Pascal')
    expect(s.memory.list().map((m) => m.text)).toContain('El usuario se llama Pascal.')
    expect(active.requests[0]!.tools ?? []).toHaveLength(0)
    expect(active.requests[0]!.system).toContain('El usuario se llama Pascal')
  })
})

describe('vigilante de respuesta (modelo colgado o lento)', () => {
  const limites = { primeraRespuestaMs: 30, silencioMs: 30 }
  /** proveedor que no responde nunca hasta que lo cortan */
  const colgado = (config: ProviderConfig) =>
    fakeProvider(
      config,
      (req) =>
        new Promise<ChatResponse>((_, reject) => {
          req.signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })))
        })
    )

  it('si no responde a tiempo y hay alternativa, cambia a ella y lo recuerda', async () => {
    const active = colgado(provider('ollama', { name: 'Ollama' }))
    const fallback = fakeProvider(provider('openai', { name: 'OpenAI' }), (req) => {
      req.onToken('Hola desde la nube.')
      return { text: 'Hola desde la nube.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, fallback })
    const lentos: string[] = []
    const motivos: (string | undefined)[] = []
    s.deps.limites = () => limites
    s.deps.marcarLento = (id) => lentos.push(id)
    const base = s.deps.nextFallback
    s.deps.nextFallback = (tried, motivo, actual) => {
      motivos.push(motivo)
      return base(tried, motivo, actual)
    }
    await runTurn(s.deps, { conversationId: s.id, userText: 'hola', signal: new AbortController().signal })
    expect(tokensOf(s.events)).toBe('(Ollama está tardando demasiado; sigo con OpenAI.)\n\nHola desde la nube.')
    expect(lentos).toEqual(['ollama'])
    expect(motivos[0]).toBe('lento')
  })

  it('si no hay alternativa, sigue esperando al modelo lento', async () => {
    const active = fakeProvider(provider('local'), async (req) => {
      await tick(100)
      req.onToken('Respuesta lenta.')
      return { text: 'Respuesta lenta.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, fallback: null })
    s.deps.limites = () => limites
    await runTurn(s.deps, { conversationId: s.id, userText: 'hola', signal: new AbortController().signal })
    expect(tokensOf(s.events)).toBe('Respuesta lenta.')
  })

  it('si se calla a mitad de la respuesta, se queda lo dicho sin repetir con otro modelo', async () => {
    const active = fakeProvider(
      provider('ollama'),
      (req) =>
        new Promise<ChatResponse>((_, reject) => {
          req.onToken('Te cuento que')
          req.signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })))
        })
    )
    const fallback = fakeProvider(provider('openai'), () => ({ text: 'otra', toolCalls: [], stopReason: 'stop' }))
    const s = setup({ active, fallback })
    s.deps.limites = () => limites
    await runTurn(s.deps, { conversationId: s.id, userText: 'hola', signal: new AbortController().signal })
    expect(tokensOf(s.events)).toBe('Te cuento que')
    expect(fallback.requests).toHaveLength(0)
    expect(s.events.at(-1)?.type).toBe('end')
  })

  it('un modelo que se colgó hace poco no se usa al empezar el siguiente turno', async () => {
    const active = colgado(provider('ollama'))
    const fallback = fakeProvider(provider('openai'), (req) => {
      req.onToken('Directo.')
      return { text: 'Directo.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, fallback })
    s.deps.esLento = (id) => id === 'ollama'
    await runTurn(s.deps, { conversationId: s.id, userText: 'hola', signal: new AbortController().signal })
    expect(tokensOf(s.events)).toBe('Directo.')
    expect(active.requests).toHaveLength(0)
  })

  it('si el modelo falla (clave caducada, sin créditos…) prueba con otro', async () => {
    const active = fakeProvider(provider('openai', { name: 'OpenAI' }), () => {
      throw new ProviderError('payment', 'Sin créditos')
    })
    const fallback = fakeProvider(provider('local', { name: 'Zenpas Local' }), (req) => {
      req.onToken('Aquí estoy.')
      return { text: 'Aquí estoy.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, fallback })
    await runTurn(s.deps, { conversationId: s.id, userText: 'hola', signal: new AbortController().signal })
    expect(tokensOf(s.events)).toBe('(OpenAI ha fallado; respondo con Zenpas Local.)\n\nAquí estoy.')
  })

  it('el usuario puede cancelar mientras el vigilante espera', async () => {
    const active = colgado(provider('ollama'))
    const s = setup({ active, fallback: null })
    s.deps.limites = () => limites
    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(), 80)
    await runTurn(s.deps, { conversationId: s.id, userText: 'hola', signal: ctrl.signal })
    expect(s.events.some((e) => e.type === 'error')).toBe(false)
  })
})

describe('permiso denegado o caducado', () => {
  it('responde «De acuerdo, no lo hago.» sin volver al modelo (no lee la nota interna)', async () => {
    const tools = fakeTools([{ name: 'ver_pantalla' }], () => ({
      ok: false,
      content: 'El usuario no autorizó esta acción esta vez. No la repitas en esta respuesta; si más adelante la vuelve a pedir, hazla de nuevo (se le volverá a preguntar).'
    }))
    const active = fakeProvider(provider('openai'), (req, n) => {
      if (n === 1) return { text: '', toolCalls: [{ id: 'c1', name: 'ver_pantalla', arguments: {} }], stopReason: 'tool_calls' }
      req.onToken('El usuario no autorizó esta acción esta vez.')
      return { text: 'El usuario no autorizó esta acción esta vez.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'analiza mi pantalla y dime si hay algún error', signal: new AbortController().signal })
    expect(active.requests).toHaveLength(1)
    expect(tokensOf(s.events)).toBe('De acuerdo, no lo hago.')
    expect(tokensOf(s.events)).not.toMatch(/no autorizó/)
  })
})

describe('una pregunta no encadena acciones (caso real: tras listar las apps las abrió)', () => {
  it('tras una ronda de herramientas, el siguiente paso va sin herramientas', async () => {
    const ejecuciones: string[] = []
    const tools = fakeTools([{ name: 'aplicaciones_instaladas' }, { name: 'abrir_aplicacion' }], (call) => {
      ejecuciones.push(call.name)
      return { ok: true, content: 'Hay 3 aplicaciones instaladas.' }
    })
    const sinHerramientas: boolean[] = []
    const active = fakeProvider(provider('openai'), (req) => {
      sinHerramientas.push(req.tools.length === 0)
      if (req.tools.length && sinHerramientas.length === 1) return { text: '', toolCalls: [{ id: 'c1', name: 'aplicaciones_instaladas', arguments: {} }], stopReason: 'tool_calls' }
      if (req.tools.length) return { text: '', toolCalls: [{ id: 'c2', name: 'abrir_aplicacion', arguments: { nombre: 'Brave' } }], stopReason: 'tool_calls' }
      return { text: 'Tienes 3 aplicaciones.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'cuántas cosas hay en mi equipo', signal: new AbortController().signal })
    expect(ejecuciones).toEqual(['aplicaciones_instaladas'])
    expect(sinHerramientas).toEqual([false, true])
  })
  it('el informe de una rutina sin «pedir» no ofrece herramientas', async () => {
    const sinHerramientas: boolean[] = []
    const tools = fakeTools([{ name: 'abrir_aplicacion' }], () => ({ ok: true, content: 'x' }))
    const active = fakeProvider(provider('openai'), (req) => {
      sinHerramientas.push(req.tools.length === 0)
      return { text: 'Modo trabajo activado; VS Code no está instalado.', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'Ejecuté la rutina «Modo trabajo». Resultados:\n1. abrir_aplicacion (falló): no está', signal: new AbortController().signal })
    expect(sinHerramientas).toEqual([true])
  })
})

describe('acciones terminales e identidad (QA en el PC de Johan)', () => {
  it('tras poner música responde con el resultado y no vuelve a llamar al modelo', async () => {
    const ejecuciones: string[] = []
    const tools = fakeTools([{ name: 'reproducir_musica' }, { name: 'control_multimedia' }], (call) => {
      ejecuciones.push(call.name)
      return { ok: true, content: 'Reproduciendo «Queen - Bohemian Rhapsody» en Spotify.' }
    })
    let pasos = 0
    const active = fakeProvider(provider('openai'), () => {
      pasos++
      if (pasos === 1) return { text: '', toolCalls: [{ id: 'c1', name: 'reproducir_musica', arguments: { consulta: 'Bohemian Rhapsody' } }], stopReason: 'tool_calls' }
      return { text: '', toolCalls: [{ id: 'c2', name: 'control_multimedia', arguments: { accion: 'reanudar' } }], stopReason: 'tool_calls' }
    })
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'pon bohemian rhapsody en spotify', signal: new AbortController().signal })
    expect(pasos).toBe(1)
    expect(ejecuciones).toEqual(['reproducir_musica'])
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Reproduciendo «Queen - Bohemian Rhapsody» en Spotify.')
  })
  it('«¿qué modelo usas?» se responde sin modelo ni herramientas', async () => {
    let pasos = 0
    const active = fakeProvider(provider('local', { name: 'Zenpas Local', model: 'C:\\m\\hf_unsloth_Qwen3-4B-Instruct-2507-Q4_K_M.gguf' }), () => {
      pasos++
      return { text: 'x', toolCalls: [], stopReason: 'stop' }
    })
    const s = setup({ active, tools: fakeTools([{ name: 'leer_pantalla' }], () => ({ ok: true, content: '' })) })
    await runTurn(s.deps, { conversationId: s.id, userText: '¿Qué modelo de IA usas?', signal: new AbortController().signal })
    expect(pasos).toBe(0)
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Ahora mismo pienso con Qwen3 4B Instruct 2507, a través de Zenpas Local, aquí mismo, en tu equipo.')
  })
})

describe('una acción terminal en el paso descarta lo demás', () => {
  it('dictado + crear_nota en el mismo paso: solo se dicta', async () => {
    const ejecuciones: string[] = []
    const tools = fakeTools([{ name: 'escribir_en_aplicacion' }, { name: 'crear_nota' }], (call) => {
      ejecuciones.push(call.name)
      return { ok: true, content: 'Escribí el texto en el Bloc de notas (20 caracteres).' }
    })
    const active = fakeProvider(provider('openai'), () => ({
      text: '',
      toolCalls: [
        { id: 'c1', name: 'escribir_en_aplicacion', arguments: { aplicacion: 'bloc de notas', texto: 'lista' } },
        { id: 'c2', name: 'crear_nota', arguments: { titulo: 'lista', contenido: 'lista' } }
      ],
      stopReason: 'tool_calls'
    }))
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'escribe en el bloc de notas: lista', signal: new AbortController().signal })
    expect(ejecuciones).toEqual(['escribir_en_aplicacion'])
    expect(s.conversations.get(s.id)!.messages.at(-1)!.content).toBe('Escribí el texto en el Bloc de notas.')
  })

  it('dictado literal: se escribe tal cual y no se guarda si no lo pidió', async () => {
    const args: Record<string, unknown>[] = []
    const tools = fakeTools([{ name: 'escribir_en_aplicacion' }], (call) => {
      args.push(call.arguments)
      return { ok: true, content: 'Escribí el texto en el Bloc de notas (21 caracteres).' }
    })
    const active = fakeProvider(provider('openai'), () => ({
      text: '',
      toolCalls: [
        {
          id: 'c1',
          name: 'escribir_en_aplicacion',
          arguments: { aplicacion: 'bloc de notas', texto: 'Idea para el proyecto: una aplicación que…(500 caracteres)', guardar_como: 'idea proyecto' }
        }
      ],
      stopReason: 'tool_calls'
    }))
    const s = setup({ active, tools })
    await runTurn(s.deps, { conversationId: s.id, userText: 'escribe en el bloc de notas: idea para el proyecto', signal: new AbortController().signal })
    expect(args).toEqual([{ aplicacion: 'bloc de notas', texto: 'Idea para el proyecto' }])
  })
})
