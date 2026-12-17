/**
 * Adaptador nativo para la Messages API de Anthropic (streaming SSE + tool_use).
 */
import type { ChatMessage, ProviderConfig, ToolCall } from '@shared/types'
import { httpError, isAbortError, networkError, ProviderError } from '../errores'
import { parseToolArguments, toAnthropicTools, ToolNameMap } from '../formatoHerramientas'
import { joinUrl, timedSignal } from '../http'
import { readSse } from '../sse'
import type { ChatProvider, ChatRequest, ChatResponse, FetchLike } from '../tipos'

export const ANTHROPIC_VERSION = '2023-06-01'
export const ANTHROPIC_DEFAULT_BASE = 'https://api.anthropic.com/v1'

export type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }

export interface AnthropicMessage {
  role: 'user' | 'assistant'
  content: AnthropicBlock[]
}

/**
 * Convierte el historial neutro a mensajes de Anthropic:
 * - los mensajes de sistema se mueven al campo `system`;
 * - las llamadas a herramientas se convierten en bloques tool_use y sus resultados en tool_result
 *   dentro de un mensaje de usuario;
 * - se fusionan mensajes consecutivos del mismo rol (la API exige alternancia user/assistant);
 * - la conversación debe empezar por un mensaje de usuario.
 */
export function toAnthropicMessages(
  system: string,
  messages: ChatMessage[],
  names: ToolNameMap,
  withTools: boolean
): { system: string; messages: AnthropicMessage[] } {
  const systemParts = system ? [system] : []
  const out: AnthropicMessage[] = []
  const push = (role: 'user' | 'assistant', blocks: AnthropicBlock[]): void => {
    if (!blocks.length) return
    const last = out[out.length - 1]
    if (last && last.role === role) last.content.push(...blocks)
    else out.push({ role, content: [...blocks] })
  }
  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content) systemParts.push(m.content)
    } else if (m.role === 'user') {
      if (m.content.trim()) push('user', [{ type: 'text', text: m.content }])
    } else if (m.role === 'assistant') {
      const blocks: AnthropicBlock[] = []
      if (m.content.trim()) blocks.push({ type: 'text', text: m.content })
      if (m.toolCalls?.length) {
        if (withTools) {
          for (const c of m.toolCalls) blocks.push({ type: 'tool_use', id: c.id, name: names.safe(c.name), input: c.arguments ?? {} })
        } else {
          blocks.push({ type: 'text', text: `[Usé: ${m.toolCalls.map((c) => c.name).join(', ')}]` })
        }
      }
      push('assistant', blocks)
    } else if (m.role === 'tool') {
      if (withTools && m.toolCallId) {
        push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content || '(sin resultado)' }])
      } else {
        push('user', [{ type: 'text', text: `[Resultado de ${m.name ?? 'herramienta'}]: ${m.content}` }])
      }
    }
  }
  // debe empezar por el usuario
  while (out.length && out[0]!.role !== 'user') out.shift()
  // los tool_result deben ir antes que el texto dentro de un mensaje de usuario
  for (const msg of out) {
    if (msg.role === 'user' && msg.content.some((b) => b.type === 'tool_result')) {
      msg.content.sort((a, b) => Number(b.type === 'tool_result') - Number(a.type === 'tool_result'))
    }
  }
  return { system: systemParts.join('\n\n'), messages: out }
}

export function anthropicHeaders(apiKey: string | null): Record<string, string> {
  const h: Record<string, string> = { 'anthropic-version': ANTHROPIC_VERSION }
  if (apiKey) h['x-api-key'] = apiKey
  return h
}

interface BlockState {
  type: string
  id?: string
  name?: string
  json: string
}

export interface AnthropicProviderOptions {
  config: ProviderConfig
  apiKey: string | null
  fetch: FetchLike
  timeoutMs?: number
}

export function createAnthropicProvider(opts: AnthropicProviderOptions): ChatProvider {
  const { config } = opts
  const timeoutMs = opts.timeoutMs ?? 90_000
  const base = config.baseUrl || ANTHROPIC_DEFAULT_BASE

  const resolveModel = async (): Promise<string> => {
    if (!config.model) throw new ProviderError('config', 'No hay ningún modelo de Claude seleccionado. Elige uno en Ajustes.')
    return config.model
  }

  const chat = async (req: ChatRequest): Promise<ChatResponse> => {
    if (!opts.apiKey) throw new ProviderError('config', 'Falta la clave API de Anthropic. Añádela en Ajustes → Cerebro.')
    const model = await resolveModel()
    const names = new ToolNameMap(req.tools)
    const withTools = req.tools.length > 0
    const mapped = toAnthropicMessages(req.system, req.messages, names, withTools)
    if (!mapped.messages.length) throw new ProviderError('bad-request', 'No hay ningún mensaje que enviar a Claude.')
    const body: Record<string, unknown> = {
      model,
      max_tokens: config.maxTokens || 4096,
      messages: mapped.messages,
      stream: true
    }
    if (mapped.system) body['system'] = mapped.system
    if (withTools) body['tools'] = toAnthropicTools(req.tools, names)
    if (config.temperature !== undefined) body['temperature'] = Math.min(1, Math.max(0, config.temperature))

    const t = timedSignal(timeoutMs, req.signal)
    let text = ''
    let stopReason: string | null = null
    const blocks = new Map<number, BlockState>()
    const toolCalls: ToolCall[] = []
    try {
      let res: Response
      try {
        res = await opts.fetch(joinUrl(base, 'messages'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...anthropicHeaders(opts.apiKey) },
          body: JSON.stringify(body),
          signal: t.signal
        })
      } catch (e) {
        if (req.signal.aborted) throw new ProviderError('aborted', 'Respuesta detenida.', { cause: e })
        if (t.timedOut) throw new ProviderError('timeout', `${config.name} no respondió a tiempo.`, { cause: e })
        throw networkError(e, config)
      }
      if (!res.ok) throw httpError(res.status, await res.text().catch(() => ''), config, model)
      if (!res.body) throw new ProviderError('unknown', `${config.name} devolvió una respuesta vacía.`)

      for await (const ev of readSse(res.body, t.touch)) {
        if (!ev.data.trim()) continue
        let j: Record<string, any>
        try {
          j = JSON.parse(ev.data)
        } catch {
          continue
        }
        const type = (j['type'] as string | undefined) ?? ev.event
        if (type === 'error') {
          const err = j['error'] as { type?: string; message?: string } | undefined
          const status = err?.type === 'overloaded_error' ? 529 : err?.type === 'rate_limit_error' ? 429 : err?.type === 'authentication_error' ? 401 : 500
          throw httpError(status, JSON.stringify({ error: { message: err?.message ?? 'error desconocido' } }), config, model)
        }
        if (type === 'content_block_start') {
          const cb = j['content_block'] as { type: string; id?: string; name?: string; text?: string; input?: unknown }
          blocks.set(j['index'] as number, { type: cb.type, id: cb.id, name: cb.name, json: '' })
          if (cb.type === 'text' && cb.text) {
            text += cb.text
            req.onToken(cb.text)
          }
        } else if (type === 'content_block_delta') {
          const delta = j['delta'] as { type: string; text?: string; partial_json?: string }
          const st = blocks.get(j['index'] as number)
          if (delta.type === 'text_delta' && delta.text) {
            text += delta.text
            req.onToken(delta.text)
          } else if (delta.type === 'input_json_delta' && st) {
            st.json += delta.partial_json ?? ''
          }
        } else if (type === 'content_block_stop') {
          const idx = j['index'] as number
          const st = blocks.get(idx)
          if (st?.type === 'tool_use' && st.name) {
            toolCalls.push({ id: st.id ?? `toolu_${idx}`, name: names.original(st.name), arguments: parseToolArguments(st.json) })
          }
          blocks.delete(idx)
        } else if (type === 'message_delta') {
          const d = j['delta'] as { stop_reason?: string } | undefined
          if (d?.stop_reason) stopReason = d.stop_reason
        } else if (type === 'message_stop') {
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
    return {
      text,
      toolCalls,
      stopReason: toolCalls.length ? 'tool_calls' : stopReason === 'max_tokens' ? 'length' : 'stop'
    }
  }

  return { config, resolveModel, chat, historyBudget: 40_000 }
}
