import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) }
}))

import {
  createVisionService,
  elegirModeloVisionOllama,
  esModeloVisionOllama,
  pareceSinVision,
  PROMPT_SISTEMA_VISION
} from '../../../src/main/vision/servicio'
import { prepararImagen } from '../../../src/main/vision/imagen'
import { ajustesConClaves, fetchFalso, PNG_MINIMO, procesadorFalso } from './ayudas'

const B64 = PNG_MINIMO.toString('base64')
const env = {} as NodeJS.ProcessEnv

function servicio(settings: ReturnType<typeof ajustesConClaves>, f: typeof fetch) {
  return createVisionService({
    settings,
    fetch: f,
    env,
    procesarImagen: procesadorFalso,
    capturarCamara: async () => PNG_MINIMO,
    capturarPantalla: async () => PNG_MINIMO
  })
}

describe('createVisionService: peticiones por proveedor', () => {
  it('OpenAI-compatible (OpenRouter): data URL en image_url y cabeceras de OpenRouter', async () => {
    const settings = ajustesConClaves(
      { activeProviderId: 'local', vision: { providerId: 'openrouter', model: 'google/gemma-3-27b-it:free', cameraEnabled: true } },
      { openrouter: 'sk-or-123' }
    )
    const { fetch, llamadas } = fetchFalso({
      'openrouter.ai/api/v1/chat/completions': () => ({ json: { choices: [{ message: { content: 'Un gato naranja.' } }] } })
    })
    const r = await servicio(settings, fetch).describir(PNG_MINIMO, '¿Qué animal es?')
    expect(r).toBe('Un gato naranja.')
    expect(llamadas).toHaveLength(1)
    const l = llamadas[0]!
    expect(l.method).toBe('POST')
    expect(l.headers['Authorization']).toBe('Bearer sk-or-123')
    expect(l.headers['X-Title']).toBe('Zenpas')
    expect(l.body.model).toBe('google/gemma-3-27b-it:free')
    expect(l.body.messages[0]).toEqual({ role: 'system', content: PROMPT_SISTEMA_VISION })
    expect(l.body.messages[1].content).toEqual([
      { type: 'text', text: '¿Qué animal es?' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${B64}` } }
    ])
  })

  it('usa el proveedor activo y su modelo si Visión está vacío (Gemini)', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'gemini' }, { gemini: 'g-key' })
    const { fetch, llamadas } = fetchFalso({
      'generativelanguage.googleapis.com/v1beta/openai/chat/completions': () => ({
        json: { choices: [{ message: { content: [{ type: 'text', text: 'Hola' }] } }] }
      })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, '')).toBe('Hola')
    expect(llamadas[0]!.body.model).toBe('gemini-2.5-flash')
    expect(llamadas[0]!.body.messages[1].content[0].text).toMatch(/Describe/)
  })

  it('Anthropic: bloque image base64 y cabeceras propias', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'anthropic', model: '', cameraEnabled: true } }, { anthropic: 'sk-ant' })
    const { fetch, llamadas } = fetchFalso({
      'api.anthropic.com/v1/messages': () => ({ json: { content: [{ type: 'text', text: 'Una factura.' }] } })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, 'qué es')).toBe('Una factura.')
    const l = llamadas[0]!
    expect(l.headers['x-api-key']).toBe('sk-ant')
    expect(l.headers['anthropic-version']).toBeTruthy()
    expect(l.body.model).toBe('claude-sonnet-5-5')
    expect(l.body.system).toBe(PROMPT_SISTEMA_VISION)
    expect(l.body.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: B64 } })
    expect(l.body.messages[0].content[1]).toEqual({ type: 'text', text: 'qué es' })
  })

  it('Ollama nativo: /api/chat sin /v1, images en base64 y modelo de visión elegido automáticamente', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'ollama', model: '', cameraEnabled: true } })
    const { fetch, llamadas } = fetchFalso({
      '127.0.0.1:11434/api/tags': () => ({ json: { models: [{ name: 'qwen3:4b' }, { name: 'llava:7b' }, { name: 'qwen2.5vl:7b' }] } }),
      '127.0.0.1:11434/api/chat': () => ({ json: { message: { content: 'Una mesa.' } } })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, 'qué hay')).toBe('Una mesa.')
    const chat = llamadas.find((l) => l.url.endsWith('/api/chat'))!
    expect(chat.url).toBe('http://127.0.0.1:11434/api/chat')
    expect(chat.body.model).toBe('qwen2.5vl:7b')
    expect(chat.body.stream).toBe(false)
    expect(chat.body.messages[1]).toEqual({ role: 'user', content: 'qué hay', images: [B64] })
    // sin razonamiento largo y cargado 10 min (qwen3-vl tardaba 84 s en el PC de Johan)
    expect(chat.body.think).toBe(false)
    expect(chat.body.keep_alive).toBe('10m')
  })

  it('si Ollama rechaza «think», repite la petición sin él', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'ollama', model: 'llava:7b', cameraEnabled: true } })
    let n = 0
    const { fetch, llamadas } = fetchFalso({
      '127.0.0.1:11434/api/tags': () => ({ json: { models: [{ name: 'llava:7b' }] } }),
      '127.0.0.1:11434/api/chat': () => (++n === 1 ? { status: 400, json: { error: '"llava:7b" does not support thinking' } } : { json: { message: { content: 'Un gato.' } } })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, 'qué hay')).toBe('Un gato.')
    const chats = llamadas.filter((l) => l.url.endsWith('/api/chat'))
    expect(chats).toHaveLength(2)
    expect(chats[1]!.body.think).toBeUndefined()
  })
})

describe('createVisionService: alternativa y errores claros', () => {
  it('motor local sin visión → usa Ollama si hay un modelo de visión instalado', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'local' })
    const { fetch, llamadas } = fetchFalso({
      '/api/tags': () => ({ json: { models: [{ name: 'gemma3:4b' }] } }),
      '/api/chat': () => ({ json: { message: { content: 'Veo un perro.' } } })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, 'x')).toBe('Veo un perro.')
    expect(llamadas.find((l) => l.url.endsWith('/api/chat'))!.body.model).toBe('gemma3:4b')
  })

  it('motor local sin Ollama → error en español que dice qué configurar', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'local' })
    const { fetch } = fetchFalso({})
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, 'x')).rejects.toThrow(/Ajustes > Visión.*OpenRouter.*ollama pull qwen2\.5vl/s)
  })

  it('Ollama sin modelos de visión → error claro', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'local' })
    const { fetch } = fetchFalso({ '/api/tags': () => ({ json: { models: [{ name: 'qwen3:4b' }, { name: 'gemma3:1b' }] } }) })
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, 'x')).rejects.toThrow(/no puede ver imágenes.*Ajustes > Visión/s)
  })

  it('modelo sin visión conocido (Groq llama-3.3) → no llama a Groq y prueba Ollama', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'groq' }, { groq: 'gk' })
    const { fetch, llamadas } = fetchFalso({
      '/api/tags': () => ({ json: { models: [{ name: 'moondream:latest' }] } }),
      '/api/chat': () => ({ json: { message: { content: 'ok' } } })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, 'x')).toBe('ok')
    expect(llamadas.some((l) => l.url.includes('groq.com'))).toBe(false)
  })

  it('el proveedor responde que no admite imágenes → alternativa con Ollama', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'openai', vision: { providerId: '', model: 'mi-modelo-texto', cameraEnabled: true } }, { openai: 'k' })
    const { fetch, llamadas } = fetchFalso({
      'api.openai.com': () => ({ status: 400, json: { error: { message: 'This model does not support image inputs.' } } }),
      '/api/tags': () => ({ json: { models: [{ name: 'llava:13b' }] } }),
      '/api/chat': () => ({ json: { message: { content: 'desde ollama' } } })
    })
    expect(await servicio(settings, fetch).describir(PNG_MINIMO, 'x')).toBe('desde ollama')
    expect(llamadas.filter((l) => l.url.includes('openai.com'))).toHaveLength(1)
  })

  it('falta la clave y no hay Ollama → error que menciona la clave y cómo configurar', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'openrouter', model: '', cameraEnabled: true } })
    const { fetch } = fetchFalso({})
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, 'x')).rejects.toThrow(/Falta la clave API de OpenRouter.*Ajustes > Visión/s)
  })

  it('errores de autenticación no disparan la alternativa y son amigables', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'openai', model: 'gpt-4o-mini', cameraEnabled: true } }, { openai: 'mala' })
    const { fetch, llamadas } = fetchFalso({ 'api.openai.com': () => ({ status: 401, json: { error: { message: 'bad key' } } }) })
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, 'x')).rejects.toThrow(/clave API de OpenAI es inválida/)
    expect(llamadas.some((l) => l.url.includes('11434'))).toBe(false)
  })

  it('respeta la cancelación', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'openai', model: 'gpt-4o', cameraEnabled: true } }, { openai: 'k' })
    const ctrl = new AbortController()
    ctrl.abort()
    const { fetch } = fetchFalso({})
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, 'x', ctrl.signal)).rejects.toThrow(/cancelado/)
  })

  it('rechaza datos que no son imagen', async () => {
    const settings = ajustesConClaves({ vision: { providerId: 'openai', model: 'gpt-4o', cameraEnabled: true } }, { openai: 'k' })
    const { fetch } = fetchFalso({})
    await expect(servicio(settings, fetch).describir(Buffer.from('hola'), 'x')).rejects.toThrow(/no es una imagen/)
  })
})

describe('heurísticas de visión', () => {
  it('elige el mejor modelo de visión de Ollama', () => {
    expect(elegirModeloVisionOllama([{ name: 'llama3.2:3b' }, { name: 'nomic-embed-text' }])).toBeNull()
    expect(elegirModeloVisionOllama([{ name: 'llava:7b' }, { name: 'gemma3:12b' }])).toBe('gemma3:12b')
    expect(elegirModeloVisionOllama([{ name: 'moondream' }, { name: 'qwen3-vl:8b' }, { name: 'qwen2.5vl:3b' }])).toBe('qwen3-vl:8b')
    expect(elegirModeloVisionOllama([{ name: 'llama3.2-vision:11b' }])).toBe('llama3.2-vision:11b')
    expect(esModeloVisionOllama({ name: 'raro:latest', details: { families: ['llama', 'clip'] } })).toBe(true)
    expect(esModeloVisionOllama({ name: 'gemma3:1b' })).toBe(false)
  })

  it('detecta modelos sin visión', () => {
    expect(pareceSinVision('local', 'x')).toBe(true)
    expect(pareceSinVision('groq', 'llama-3.3-70b-versatile')).toBe(true)
    expect(pareceSinVision('groq', 'meta-llama/llama-4-scout-17b-16e-instruct')).toBe(false)
    expect(pareceSinVision('openrouter', 'deepseek/deepseek-chat')).toBe(true)
    expect(pareceSinVision('openrouter', 'openrouter/auto')).toBe(false)
    expect(pareceSinVision('openai', 'gpt-4o-mini')).toBe(false)
  })
})

describe('prepararImagen', () => {
  it('usa el resultado del procesador (reducción) si lo hay', () => {
    const r = prepararImagen(PNG_MINIMO, () => ({ datos: Buffer.from([1, 2, 3]), mime: 'image/jpeg' }))
    expect(r.mime).toBe('image/jpeg')
    expect(r.datos.length).toBe(3)
  })
  it('si no se puede decodificar, envía el original con su tipo real', () => {
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])
    expect(prepararImagen(webp, () => null).mime).toBe('image/webp')
  })
})

describe('visión: respaldo en la nube con claves guardadas', () => {
  it('con el motor local y sin Ollama de visión, usa Gemini si tiene clave', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'local' }, { gemini: 'g-key' })
    const { fetch, llamadas } = fetchFalso({
      'api/tags': () => ({ json: { models: [{ name: 'qwen3:4b' }] } }),
      'generativelanguage.googleapis.com/v1beta/openai/chat/completions': () => ({ json: { choices: [{ message: { content: 'Una taza en el escritorio.' } }] } })
    })
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, '¿Qué ves?')).resolves.toBe('Una taza en el escritorio.')
    expect(llamadas.at(-1)!.headers['Authorization']).toBe('Bearer g-key')
  })

  it('sin ninguna clave sigue explicando cómo configurar la visión', async () => {
    const settings = ajustesConClaves({ activeProviderId: 'local' }, {})
    const { fetch } = fetchFalso({ 'api/tags': () => ({ json: { models: [{ name: 'qwen3:4b' }] } }) })
    await expect(servicio(settings, fetch).describir(PNG_MINIMO, '¿Qué ves?')).rejects.toThrow(/Ajustes > Visión/)
  })
})
