import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { autoTitle, buildSystemPrompt, estimateMessageTokens, sanitizeHistory, trimHistory } from '../../../src/main/cerebro/contexto'

let t = 0
const msg = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `id${++t}`,
  role,
  content,
  createdAt: t,
  ...extra
})

describe('trimHistory', () => {
  it('conserva los mensajes más recientes dentro del presupuesto y empieza por el usuario', () => {
    const history: ChatMessage[] = []
    for (let i = 0; i < 20; i++) {
      history.push(msg('user', `pregunta ${i} `.repeat(20)))
      history.push(msg('assistant', `respuesta ${i} `.repeat(20)))
    }
    const budget = 600
    const out = trimHistory(history, budget)
    expect(out.length).toBeLessThan(history.length)
    expect(out[0]!.role).toBe('user')
    expect(out.at(-1)).toBe(history.at(-1))
    expect(out.reduce((n, m) => n + estimateMessageTokens(m), 0)).toBeLessThanOrEqual(budget)
  })

  it('no separa una llamada a herramienta de sus resultados', () => {
    const history = [
      msg('user', 'x'.repeat(4000)),
      msg('assistant', '', { toolCalls: [{ id: 'c1', name: 'h', arguments: {} }] }),
      msg('tool', 'r'.repeat(300), { toolCallId: 'c1', name: 'h' }),
      msg('user', 'última')
    ]
    const out = trimHistory(history, 200)
    // el grupo assistant+tool no cabe junto al último usuario → se descarta entero, nunca queda un tool huérfano
    expect(out.some((m) => m.role === 'tool') && !out.some((m) => m.role === 'assistant')).toBe(false)
    expect(out.at(-1)!.content).toBe('última')
  })

  it('trunca el último mensaje si por sí solo supera el presupuesto', () => {
    const big = msg('user', 'a'.repeat(50_000))
    const out = trimHistory([big], 1000)
    expect(out).toHaveLength(1)
    expect(out[0]!.content.length).toBeLessThan(5000)
  })
})

describe('sanitizeHistory', () => {
  it('añade resultados sintéticos a llamadas sin resultado y quita huérfanos y sistema', () => {
    const out = sanitizeHistory([
      msg('system', 'viejo'),
      msg('tool', 'huérfano', { toolCallId: 'zz' }),
      msg('user', 'hola'),
      msg('assistant', '', { toolCalls: [{ id: 'c1', name: 'h', arguments: {} }] }),
      msg('user', 'otra')
    ])
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(out[2]).toMatchObject({ toolCallId: 'c1', content: expect.stringMatching(/cancel/) })
  })

  it('trunca resultados de herramientas enormes', () => {
    const out = sanitizeHistory([
      msg('user', 'hola'),
      msg('assistant', '', { toolCalls: [{ id: 'c1', name: 'h', arguments: {} }] }),
      msg('tool', 'z'.repeat(20_000), { toolCallId: 'c1' })
    ])
    expect(out[2]!.content.length).toBeLessThan(9000)
    expect(out[2]!.content).toContain('truncado')
  })
})

describe('buildSystemPrompt y autoTitle', () => {
  it('incluye nombre de usuario, fecha y omite la nota de herramientas si no hay', () => {
    const p = buildSystemPrompt({
      settings: { ...DEFAULT_SETTINGS, userName: 'Ana' },
      memories: [],
      tools: [],
      now: new Date('2026-12-05T10:30:00Z'),
      timeZone: 'Europe/Madrid'
    })
    expect(p).toContain('Ana')
    expect(p).toMatch(/2026/)
    expect(p).toContain('Europe/Madrid')
    expect(p).not.toMatch(/Tienes herramientas/)
  })

  it('omite recuerdos si la memoria está desactivada', () => {
    const p = buildSystemPrompt({
      settings: { ...DEFAULT_SETTINGS, memoryEnabled: false },
      memories: [{ id: '1', text: 'secreto', tags: [], createdAt: 0, hits: 0 }],
      tools: []
    })
    expect(p).not.toContain('secreto')
  })

  it('genera títulos con las primeras palabras', () => {
    expect(autoTitle('¿Qué hora es?')).toBe('¿Qué hora es?')
    expect(autoTitle('abre el bloc de notas y escribe una lista de la compra larga')).toBe('Abre el bloc de notas y escribe…')
    expect(autoTitle('   ')).toBe('Nueva conversación')
  })
})

describe('el prompt dice qué modelo responde de verdad', () => {
  it('local, Ollama y nube', async () => {
    const { fraseMotor, nombreModelo } = await import('../../../src/main/cerebro/contexto')
    expect(nombreModelo({ kind: 'local', model: 'C:\\Users\\J\\modelos\\Qwen3-4B-Instruct-2507-Q4_K_M.gguf' })).toBe('Qwen3 4B Instruct 2507')
    expect(nombreModelo({ kind: 'local', model: 'C:\\x\\hf_unsloth_Qwen3-4B-Instruct-2507-Q4_K_M.gguf' })).toBe('Qwen3 4B Instruct 2507')
    expect(nombreModelo({ kind: 'local', model: '/m/hf_bartowski_Llama-3.2-3B-Instruct-Q4_K_M.gguf' })).toBe('Llama 3.2 3B Instruct')
    expect(nombreModelo({ kind: 'local', model: 'gemma-3-4b-it.Q8_0.gguf' })).toBe('gemma 3 4b it')
    expect(fraseMotor({ kind: 'local', name: 'Zenpas Local', model: 'C:\\x\\hf_unsloth_Qwen3-4B-Instruct-2507-Q4_K_M.gguf' })).toContain('«Qwen3 4B Instruct 2507» a través de Zenpas Local')
    expect(fraseMotor({ kind: 'ollama', name: 'Ollama', model: 'qwen2.5:7b' })).toContain('«qwen2.5:7b» a través de Ollama, que corre en este mismo equipo')
    expect(fraseMotor({ kind: 'openai-compatible' as never, name: 'OpenRouter', model: 'meta-llama/llama-3.3-70b-instruct' })).toContain('en la nube')
    expect(fraseMotor({ kind: 'ollama', name: 'Ollama', model: '' })).toContain('elegido automáticamente')
  })
  it('va en el prompt de sistema', async () => {
    const { buildSystemPrompt } = await import('../../../src/main/cerebro/contexto')
    const p = buildSystemPrompt({ settings: { assistantName: 'Zenpas', userName: '', personality: 'Eres Zenpas.', language: 'es', memoryEnabled: false }, memories: [], tools: [], motor: { kind: 'ollama', name: 'Ollama', model: 'qwen3:4b' } })
    expect(p).toContain('«qwen3:4b»')
  })
})

describe('próximos días en el prompt (la carta decía «viernes 16» un miércoles 9)', () => {
  it('lista los 7 días siguientes en la zona del usuario', async () => {
    const { proximosDias } = await import('../../../src/main/cerebro/contexto')
    expect(proximosDias(new Date('2026-12-10T01:00:00Z'), 'America/Bogota')).toMatch(/^jueves 10, viernes 11, sábado 12, domingo 13, lunes 14, martes 15, miércoles 16$/)
  })
})
