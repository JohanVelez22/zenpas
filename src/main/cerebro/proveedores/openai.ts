/**
 * Cliente compatible con la API de OpenAI (chat/completions) con streaming SSE y tool calling.
 * Sirve para OpenRouter, OmniRoute, OpenAI, Gemini (endpoint compatible), Groq, Ollama (/v1),
 * LM Studio (/v1) y cualquier endpoint personalizado.
 */
import type { ChatMessage, ProviderConfig, ToolCall } from '@shared/types'
import { httpError, isAbortError, networkError, ProviderError } from '../errores'
import { parseToolArguments, toOpenAiTools, ToolNameMap } from '../formatoHerramientas'
import { joinUrl, timedSignal } from '../http'
import { readSse } from '../sse'
import type { ChatProvider, ChatRequest, ChatResponse, FetchLike } from '../tipos'

/* ───────────── Acumulador de tool_calls en streaming ───────────── */

interface PartialCall {
  id: string
  name: string
  args: string
}

interface ToolCallDelta {
  index?: number
  id?: string
  type?: string
  function?: { name?: string; arguments?: string | Record<string, unknown> }
}

/**
 * Acumula los fragmentos `delta.tool_calls` de un stream OpenAI. Cada llamada llega troceada:
 * el primer delta trae id y nombre; los siguientes, trozos de `arguments` con el mismo `index`.
 * Tolera proveedores que omiten `index` (Gemini) o que envían los argumentos ya como objeto.
 */
export class ToolCallAccumulator {
  private readonly calls: PartialCall[] = []
  private readonly byIndex = new Map<number, PartialCall>()
  private counter = 0

  add(deltas: ToolCallDelta[] | undefined | null): void {
    if (!Array.isArray(deltas)) return
    for (const d of deltas) {
      if (!d || typeof d !== 'object') continue
      let call: PartialCall | undefined
      if (typeof d.index === 'number') call = this.byIndex.get(d.index)
      else if (d.id) call = this.calls.find((c) => c.id === d.id)
      // sin índice y sin id conocido: es una llamada nueva si trae nombre; si no, continúa la última
      if (!call && typeof d.index !== 'number' && !d.id && !d.function?.name) call = this.calls[this.calls.length - 1]
      if (!call) {
        call = { id: d.id || '', name: '', args: '' }
        this.calls.push(call)
        if (typeof d.index === 'number') this.byIndex.set(d.index, call)
      }
      if (d.id && !call.id) call.id = d.id
      if (d.function?.name) call.name += call.name && call.name === d.function.name ? '' : d.function.name
      const a = d.function?.arguments
      if (typeof a === 'string') call.args += a
      else if (a && typeof a === 'object') call.args = JSON.stringify(a)
    }
  }

  get size(): number {
    return this.calls.length
  }

  result(): ToolCall[] {
    return this.calls
      .filter((c) => c.name)
      .map((c) => ({ id: c.id || `call_${Date.now().toString(36)}_${this.counter++}`, name: c.name, arguments: parseToolArguments(c.args) }))
  }
}

/* ───────────── Mapeo de mensajes ───────────── */

export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
  name?: string
}

/** Llamada a herramienta escrita como texto (modelos sin tool calling nativo). */
export function textoLlamada(c: ToolCall): string {
  return `<tool_call>${JSON.stringify({ name: c.name, arguments: c.arguments ?? {} })}</tool_call>`
}

/** Resultado de herramienta como mensaje de usuario (modelos sin tool calling nativo). */
export function textoResultado(m: ChatMessage): string {
  return `<tool_response>\n${m.name ?? 'herramienta'}: ${m.content || '(sin resultado)'}\n</tool_response>\nCon este resultado, responde al usuario en una frase (o usa otra herramienta si hace falta).`
}

export function toOpenAiMessages(system: string, messages: ChatMessage[], names: ToolNameMap, withTools: boolean): OpenAiMessage[] {
  const out: OpenAiMessage[] = []
  if (system) out.push({ role: 'system', content: system })
  for (const m of messages) {
    if (m.role === 'system') {
      out.push({ role: 'system', content: m.content })
    } else if (m.role === 'user') {
      out.push({ role: 'user', content: m.content })
    } else if (m.role === 'assistant') {
      if (withTools && m.toolCalls?.length) {
        out.push({
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: names.safe(c.name), arguments: JSON.stringify(c.arguments ?? {}) }
          }))
        })
      } else if (m.content || !withTools) {
        // sin herramientas nativas: la llamada se escribe en el mismo formato que se le pide al modelo
        // (<tool_call>…), así no aprende a imitar anotaciones raras en sus respuestas
        const content = [m.content, ...(m.toolCalls ?? []).map(textoLlamada)].filter(Boolean).join('\n').trim()
        if (content) out.push({ role: 'assistant', content })
      }
    } else if (m.role === 'tool') {
      if (withTools) out.push({ role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.content || '(sin resultado)' })
      else out.push({ role: 'user', content: textoResultado(m) })
    }
  }
  return out
}

/* ───────────── Proveedor ───────────── */

export interface OpenAiProviderOptions {
  config: ProviderConfig
  apiKey: string | null
  fetch: FetchLike
  /** resuelve el modelo si config.model está vacío (Ollama / LM Studio) */
  autoModel?: (signal?: AbortSignal) => Promise<string>
  extraHeaders?: Record<string, string>
  /** tiempo máximo hasta recibir cabeceras y entre fragmentos (ms) */
  timeoutMs?: number
  historyBudget?: number
  /** máximo de herramientas por turno (por defecto 10 en Ollama y LM Studio) */
  maxHerramientas?: number
}

/** URL que OpenRouter usa para atribuir la app (cámbiala si Zenpas tiene web propia) */
export const ZENPAS_REFERER = 'https://zenpas.app'

export function openAiHeaders(config: ProviderConfig, apiKey: string | null): Record<string, string> {
  const h: Record<string, string> = {}
  if (apiKey) h['Authorization'] = `Bearer ${apiKey}`
  if (config.kind === 'openrouter') {
    h['HTTP-Referer'] = ZENPAS_REFERER
    h['X-Title'] = 'Zenpas'
  }
  return h
}

const LOCAL_KINDS = new Set(['ollama', 'lmstudio', 'omniroute', 'custom'])

export function createOpenAiProvider(opts: OpenAiProviderOptions): ChatProvider {
  const { config } = opts
  // un proveedor propio en internet (DeepSeek, Mistral…) se trata como nube: más historial y menos espera
  const enRed = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|192\.168\.|10\.|\[::1\])/i.test(config.baseUrl ?? '')
  const isLocal = LOCAL_KINDS.has(config.kind) && (config.kind !== 'custom' || enRed || !config.baseUrl)
  // los servidores locales pueden tardar en cargar el modelo en memoria la primera vez
  const timeoutMs = opts.timeoutMs ?? (isLocal ? 180_000 : 90_000)
  let cachedModel: string | null = null

  const resolveModel = async (signal?: AbortSignal): Promise<string> => {
    if (config.model) return config.model
    if (cachedModel) return cachedModel
    if (opts.autoModel) {
      cachedModel = await opts.autoModel(signal)
      return cachedModel
    }
    throw new ProviderError('config', `No hay ningún modelo seleccionado para ${config.name}. Elige uno en Ajustes.`)
  }

  const chat = async (req: ChatRequest): Promise<ChatResponse> => {
    if (!config.baseUrl) throw new ProviderError('config', `Falta la URL base de ${config.name}. Configúrala en Ajustes.`)
    const model = await resolveModel(req.signal)
    const names = new ToolNameMap(req.tools)
    const withTools = req.tools.length > 0
    const body: Record<string, unknown> = {
      model,
      messages: toOpenAiMessages(req.system, req.messages, names, withTools),
      stream: true
    }
    if (withTools) {
      body['tools'] = toOpenAiTools(req.tools, names)
      body['tool_choice'] = 'auto'
    }
    if (config.temperature !== undefined) body['temperature'] = config.temperature
    if (config.maxTokens) body['max_tokens'] = config.maxTokens

    const t = timedSignal(timeoutMs, req.signal)
    let text = ''
    let finish: string | null = null
    const acc = new ToolCallAccumulator()
    try {
      let res: Response
      try {
        res = await opts.fetch(joinUrl(config.baseUrl, 'chat/completions'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...openAiHeaders(config, opts.apiKey),
            ...opts.extraHeaders
          },
          body: JSON.stringify(body),
          signal: t.signal
        })
      } catch (e) {
        if (req.signal.aborted) throw new ProviderError('aborted', 'Respuesta detenida.', { cause: e })
        if (t.timedOut) throw new ProviderError('timeout', `${config.name} no respondió a tiempo.`, { cause: e })
        throw networkError(e, config)
      }
      if (!res.ok) throw httpError(res.status, await res.text().catch(() => ''), config, model)

      const ctype = res.headers.get('content-type') ?? ''
      if (!res.body || ctype.includes('application/json')) {
        // el servidor ignoró stream:true y devolvió la respuesta completa
        const j = JSON.parse(await res.text()) as {
          choices?: { message?: { content?: string | null; tool_calls?: ToolCallDelta[] }; finish_reason?: string }[]
          error?: { message?: string }
        }
        if (j.error) throw new ProviderError('unknown', `${config.name}: ${j.error.message ?? 'error desconocido'}`)
        const choice = j.choices?.[0]
        text = choice?.message?.content ?? ''
        if (text) req.onToken(text)
        acc.add(choice?.message?.tool_calls?.map((c, i) => ({ ...c, index: c.index ?? i })))
        finish = choice?.finish_reason ?? null
      } else {
        for await (const ev of readSse(res.body, t.touch)) {
          const data = ev.data.trim()
          if (!data) continue
          if (data === '[DONE]') break
          let j: {
            choices?: { delta?: { content?: string | null; tool_calls?: ToolCallDelta[] }; finish_reason?: string | null }[]
            error?: { message?: string; code?: number | string }
          }
          try {
            j = JSON.parse(data)
          } catch {
            continue // fragmento no JSON (algunos proxys envían basura de keep-alive)
          }
          if (j.error) {
            const msg = j.error.message ?? 'error desconocido'
            const status = typeof j.error.code === 'number' ? j.error.code : 400
            throw httpError(status, JSON.stringify({ error: { message: msg } }), config, model)
          }
          const choice = j.choices?.[0]
          if (!choice) continue
          const piece = choice.delta?.content
          if (typeof piece === 'string' && piece) {
            text += piece
            req.onToken(piece)
          }
          if (choice.delta?.tool_calls) acc.add(choice.delta.tool_calls)
          if (choice.finish_reason) finish = choice.finish_reason
        }
      }
    } catch (e) {
      if (req.signal.aborted || (isAbortError(e) && !t.timedOut)) {
        return { text, toolCalls: [], stopReason: 'abort' }
      }
      if (t.timedOut) throw new ProviderError('timeout', `${config.name} dejó de responder (tiempo de espera agotado).`, { cause: e })
      if (e instanceof ProviderError) throw e
      throw networkError(e, config)
    } finally {
      t.dispose()
    }

    const toolCalls = acc.result().map((c) => ({ ...c, name: names.original(c.name) }))
    return {
      text,
      toolCalls,
      stopReason: toolCalls.length ? 'tool_calls' : finish === 'length' ? 'length' : 'stop'
    }
  }

  return {
    config,
    resolveModel,
    chat,
    historyBudget: opts.historyBudget ?? (isLocal ? 6_000 : 24_000),
    maxHerramientas: opts.maxHerramientas ?? (config.kind === 'ollama' || config.kind === 'lmstudio' ? 10 : undefined)
  }
}
