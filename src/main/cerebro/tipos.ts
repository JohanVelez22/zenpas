/**
 * Tipos internos del cerebro: interfaz común que implementan todos los proveedores
 * (OpenAI-compatible, Anthropic nativo y motor local llama.cpp).
 */
import type { ChatMessage, ProviderConfig, ToolCall, ToolDefinition } from '@shared/types'

export interface ChatRequest {
  /** prompt de sistema ya construido */
  system: string
  /** historial (sin mensajes de sistema), ya recortado y saneado */
  messages: ChatMessage[]
  /** herramientas disponibles; vacío = sin herramientas */
  tools: ToolDefinition[]
  signal: AbortSignal
  /** se llama con cada fragmento de texto generado */
  onToken(text: string): void
}

export interface ChatResponse {
  text: string
  toolCalls: ToolCall[]
  stopReason: 'stop' | 'tool_calls' | 'length' | 'abort'
}

export interface ChatProvider {
  readonly config: ProviderConfig
  /** modelo que se usará (puede resolverse de forma perezosa, p. ej. el primero instalado en Ollama) */
  resolveModel(signal?: AbortSignal): Promise<string>
  chat(req: ChatRequest): Promise<ChatResponse>
  /** presupuesto aproximado de tokens para el historial */
  readonly historyBudget: number
  /**
   * Máximo de herramientas por turno (modelos locales con poco contexto). Sin definir = todas.
   * Se eligen las relevantes para el mensaje del usuario (ver seleccionHerramientas.ts).
   */
  readonly maxHerramientas?: number
}

/** fetch inyectable (para tests); por defecto, el global en el momento de la llamada */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const defaultFetch: FetchLike = (input, init) => globalThis.fetch(input, init)
