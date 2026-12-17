/**
 * Cliente de la API nativa de Ollama (/api/chat, NDJSON en streaming).
 *
 * Se usa en lugar del endpoint compatible con OpenAI (/v1) porque este no permite fijar el tamaño
 * de contexto: Ollama usa por defecto 2048–4096 tokens y RECORTA en silencio el prompt cuando no
 * cabe (se pierden las instrucciones y el modelo responde sin sentido). Con /api/chat pedimos
 * `num_ctx` suficiente.
 */
import type { ChatMessage, ProviderConfig } from '@shared/types'
import { httpError, isAbortError, networkError, ProviderError } from '../errores'
import { toOpenAiTools, ToolNameMap } from '../formatoHerramientas'
import { joinUrl, timedSignal } from '../http'
import type { ChatProvider, ChatRequest, ChatResponse, FetchLike } from '../tipos'
import { textoLlamada, textoResultado } from './openai'

/** contexto que pedimos a Ollama (tokens) */
export const OLLAMA_NUM_CTX = 8192

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[]
  tool_name?: string
}

export function toOllamaMessages(system: string, messages: ChatMessage[], names: ToolNameMap, withTools: boolean): OllamaMessage[] {
  const out: OllamaMessage[] = []
  if (system) out.push({ role: 'system', content: system })
  for (const m of messages) {
    if (m.role === 'system') out.push({ role: 'system', content: m.content })
    else if (m.role === 'user') out.push({ role: 'user', content: m.content })
    else if (m.role === 'assistant') {
      if (withTools && m.toolCalls?.length) {
        out.push({
          role: 'assistant',
          content: m.content || '',
          tool_calls: m.toolCalls.map((c) => ({ function: { name: names.safe(c.name), arguments: c.arguments ?? {} } }))
        })
      } else {
        const content = [m.content, ...(m.toolCalls ?? []).map(textoLlamada)].filter(Boolean).join('\n').trim()
        if (content) out.push({ role: 'assistant', content })
      }
    } else if (m.role === 'tool') {
      if (withTools) out.push({ role: 'tool', content: m.content || '(sin resultado)', tool_name: m.name ? names.safe(m.name) : undefined })
      else out.push({ role: 'user', content: textoResultado(m) })
    }
  }
  return out
}

interface OllamaChunk {
  message?: { content?: string; thinking?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] }
  done?: boolean
  done_reason?: string
  error?: string
}

/** Lee un cuerpo NDJSON línea a línea. */
async function* lineas(body: ReadableStream<Uint8Array>, onData: () => void): AsyncGenerator<string> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      onData()
      buf += dec.decode(value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (l) yield l
      }
    }
    buf += dec.decode()
    if (buf.trim()) yield buf.trim()
  } finally {
    reader.releaseLock()
  }
}

export interface OllamaProviderOptions {
  config: ProviderConfig
  /** raíz del servidor, sin /v1 (p. ej. http://127.0.0.1:11434) */
  root: string
  fetch: FetchLike
  autoModel?: (signal?: AbortSignal) => Promise<string>
  numCtx?: number
  timeoutMs?: number
}

/** cuánto mantiene Ollama el modelo en memoria tras usarlo (cargarlo de nuevo cuesta 10-40 s) */
export const OLLAMA_KEEP_ALIVE = '30m'

export function createOllamaProvider(opts: OllamaProviderOptions): ChatProvider {
  const { config } = opts
  const numCtx = opts.numCtx ?? OLLAMA_NUM_CTX
  const timeoutMs = opts.timeoutMs ?? 180_000 // la primera vez Ollama carga el modelo en memoria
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
    const model = await resolveModel(req.signal)
    const names = new ToolNameMap(req.tools)
    const withTools = req.tools.length > 0
    const options: Record<string, unknown> = { num_ctx: numCtx }
    if (config.temperature !== undefined) options['temperature'] = config.temperature
    if (config.maxTokens) options['num_predict'] = config.maxTokens
    const body: Record<string, unknown> = {
      model,
      messages: toOllamaMessages(req.system, req.messages, names, withTools),
      stream: true,
      options,
      keep_alive: OLLAMA_KEEP_ALIVE
    }
    if (withTools) body['tools'] = toOpenAiTools(req.tools, names)
    // Qwen3 / Qwen 3.5 «piensan» antes de responder: para un asistente de voz importa la latencia
    // (prueba en una RTX 4050: qwen3.5:4b con think:false, ~1 s por orden)
    if (/qwen3/i.test(model)) body['think'] = false

    const t = timedSignal(timeoutMs, req.signal)
    let text = ''
    let doneReason: string | undefined
    const calls: { name: string; args: Record<string, unknown> }[] = []
    try {
      let res: Response
      try {
        res = await opts.fetch(joinUrl(opts.root, 'api/chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
          body: JSON.stringify(body),
          signal: t.signal
        })
      } catch (e) {
        if (req.signal.aborted) throw new ProviderError('aborted', 'Respuesta detenida.', { cause: e })
        if (t.timedOut) throw new ProviderError('timeout', `${config.name} no respondió a tiempo.`, { cause: e })
        throw networkError(e, config)
      }
      if (!res.ok) throw httpError(res.status, await res.text().catch(() => ''), config, model)
      if (!res.body) throw new ProviderError('unknown', `${config.name} no devolvió ninguna respuesta.`)
      for await (const l of lineas(res.body, t.touch)) {
        let j: OllamaChunk
        try {
          j = JSON.parse(l) as OllamaChunk
        } catch {
          continue
        }
        if (j.error) throw httpError(400, JSON.stringify({ error: j.error }), config, model)
        const piece = j.message?.content
        if (piece) {
          text += piece
          req.onToken(piece)
        }
        for (const c of j.message?.tool_calls ?? []) {
          const name = c.function?.name
          if (!name) continue
          const a = c.function?.arguments
          let args: Record<string, unknown> = {}
          if (a && typeof a === 'object' && !Array.isArray(a)) args = a as Record<string, unknown>
          else if (typeof a === 'string') {
            try {
              args = JSON.parse(a) as Record<string, unknown>
            } catch {
              args = { _argumentos_invalidos: a }
            }
          }
          calls.push({ name, args })
        }
        if (j.done) {
          doneReason = j.done_reason
          break
        }
      }
    } catch (e) {
      if (req.signal.aborted || (isAbortError(e) && !t.timedOut)) return { text, toolCalls: [], stopReason: 'abort' }
      if (t.timedOut) throw new ProviderError('timeout', `${config.name} dejó de responder (tiempo de espera agotado).`, { cause: e })
      if (e instanceof ProviderError) throw e
      throw networkError(e, config)
    } finally {
      t.dispose()
    }
    const stamp = Date.now().toString(36)
    const toolCalls = calls.map((c, i) => ({ id: `ollama_${stamp}_${i}`, name: names.original(c.name), arguments: c.args }))
    return { text, toolCalls, stopReason: toolCalls.length ? 'tool_calls' : doneReason === 'length' ? 'length' : 'stop' }
  }

  return {
    config,
    resolveModel,
    chat,
    // num_ctx 8192: ~1000 para la respuesta y el resto para sistema + herramientas + historial
    historyBudget: Math.max(2000, numCtx - 1500),
    maxHerramientas: 10
  }
}
