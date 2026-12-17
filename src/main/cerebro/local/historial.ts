/**
 * Conversión del historial neutro al formato ChatHistoryItem de node-llama-cpp.
 * Solo usa tipos (no carga el módulo nativo), así que es testeable sin binarios.
 */
import type { ChatHistoryItem, ChatModelFunctionCall, ChatModelResponse } from 'node-llama-cpp'
import type { ChatMessage } from '@shared/types'

export function toLlamaHistory(system: string, messages: ChatMessage[], withTools: boolean): ChatHistoryItem[] {
  const out: ChatHistoryItem[] = []
  const systemParts = system ? [system] : []
  // resultados de herramientas indexados por id de llamada
  const results = new Map<string, ChatMessage>()
  for (const m of messages) if (m.role === 'tool' && m.toolCallId) results.set(m.toolCallId, m)
  const consumed = new Set<string>()

  const lastModel = (): ChatModelResponse | null => {
    const last = out[out.length - 1]
    return last && last.type === 'model' ? last : null
  }
  const pushModel = (parts: ChatModelResponse['response']): void => {
    if (!parts.length) return
    const last = lastModel()
    if (last) last.response.push(...parts)
    else out.push({ type: 'model', response: [...parts] })
  }

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content) systemParts.push(m.content)
    } else if (m.role === 'user') {
      out.push({ type: 'user', text: m.content })
    } else if (m.role === 'assistant') {
      const parts: ChatModelResponse['response'] = []
      if (m.content) parts.push(m.content)
      for (const c of m.toolCalls ?? []) {
        const r = results.get(c.id)
        if (r) consumed.add(c.id)
        if (withTools) {
          const call: ChatModelFunctionCall = { type: 'functionCall', name: c.name, params: c.arguments ?? {}, result: r?.content ?? '(sin resultado)' }
          parts.push(call)
        } else {
          parts.push(`\n[Usé ${c.name}: ${r?.content ?? 'sin resultado'}]\n`)
        }
      }
      pushModel(parts)
    } else if (m.role === 'tool') {
      if (m.toolCallId && consumed.has(m.toolCallId)) continue
      out.push({ type: 'user', text: `[Resultado de ${m.name ?? 'herramienta'}]: ${m.content}` })
    }
  }
  if (systemParts.length) out.unshift({ type: 'system', text: systemParts.join('\n\n') })
  // node-llama-cpp necesita que el historial termine en un turno del modelo (vacío) para generar
  if (!lastModel()) out.push({ type: 'model', response: [] })
  return out
}
