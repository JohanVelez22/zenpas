/**
 * Contratos internos del proceso principal. Los módulos se comunican solo a través de estas interfaces
 * para que cerebro, herramientas, memoria y ajustes puedan evolucionar por separado.
 */
import type {
  ChatMessage,
  ConfirmationRequest,
  MemoryItem,
  ProviderConfig,
  Settings,
  ToolCall,
  ToolDefinition,
  ToolResult
} from '@shared/types'

export interface SettingsStore {
  get(): Settings
  update(patch: Partial<Settings>): Settings
  getProvider(id: string): ProviderConfig | undefined
  /** clave API descifrada (solo proceso principal) */
  getApiKey(providerId: string): string | null
  setApiKey(providerId: string, key: string): void
  clearApiKey(providerId: string): void
  getSecret(name: string): string | null
  setSecret(name: string, value: string): void
  onChange(cb: (s: Settings) => void): () => void
  /** carpeta de datos del usuario (%APPDATA%/Zenpas) */
  dataDir: string
}

export interface ToolContext {
  conversationId: string
  /** pide confirmación al usuario; resuelve true si aprueba */
  confirm(req: Omit<ConfirmationRequest, 'id'>): Promise<boolean>
  signal?: AbortSignal
}

export interface ToolRegistry {
  /** herramientas habilitadas (integradas + plugins + MCP) */
  list(): ToolDefinition[]
  /** ejecuta con validación, nivel de riesgo y confirmación */
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult>
}

export interface MemoryStore {
  list(): MemoryItem[]
  add(text: string, tags?: string[]): MemoryItem
  remove(id: string): void
  clear(): void
  /** recuerdos relevantes para una consulta (búsqueda léxica + recencia) */
  relevant(query: string, k?: number): MemoryItem[]
}

export interface ConversationStore {
  list(): { id: string; title: string; createdAt: number; updatedAt: number }[]
  get(id: string): { id: string; title: string; createdAt: number; updatedAt: number; messages: ChatMessage[] } | null
  create(title?: string): string
  append(id: string, msg: ChatMessage): void
  remove(id: string): void
}
