/** Utilidades compartidas por los tests del cerebro (sin red ni Electron). */
import type { ChatMessage, MemoryItem, ProviderConfig, Settings, ToolCall, ToolDefinition, ToolResult } from '@shared/types'
import { DEFAULT_SETTINGS, mergeSettings } from '@shared/defaults'
import type { ConversationStore, MemoryStore, SettingsStore, ToolContext, ToolRegistry } from '../../../src/main/contratos'

/** Respuesta SSE construida a partir de fragmentos (pueden partir eventos por la mitad). */
export function sseResponse(chunks: string[], status = 200): Response {
  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const c of chunks) ctrl.enqueue(enc.encode(c))
      ctrl.close()
    }
  })
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } })
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** Error como el que lanza fetch de Node cuando el puerto está cerrado. */
export function connRefused(): Error {
  const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' })
  return new TypeError('fetch failed', { cause })
}

export function sseData(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`
}

export function memConversations(): ConversationStore & { data: Map<string, { id: string; title: string; createdAt: number; updatedAt: number; messages: ChatMessage[] }> } {
  const data = new Map<string, { id: string; title: string; createdAt: number; updatedAt: number; messages: ChatMessage[] }>()
  let n = 0
  return {
    data,
    list: () => [...data.values()].map(({ messages: _m, ...rest }) => rest),
    get: (id) => data.get(id) ?? null,
    create(title) {
      const id = `conv${++n}`
      data.set(id, { id, title: title ?? 'Nueva', createdAt: Date.now(), updatedAt: Date.now(), messages: [] })
      return id
    },
    append(id, msg) {
      const c = data.get(id)
      if (!c) throw new Error('no existe ' + id)
      c.messages.push(msg)
      c.updatedAt = Date.now()
    },
    remove: (id) => void data.delete(id)
  }
}

export function memMemory(items: string[] = []): MemoryStore & { queries: string[] } {
  const list: MemoryItem[] = items.map((t, i) => ({ id: `m${i}`, text: t, tags: [], createdAt: 0, hits: 0 }))
  const queries: string[] = []
  return {
    queries,
    list: () => list,
    add: (text) => {
      const m = { id: `m${list.length}`, text, tags: [], createdAt: 0, hits: 0 }
      list.push(m)
      return m
    },
    remove: () => undefined,
    clear: () => undefined,
    relevant: (q, k = 6) => {
      queries.push(q)
      return list.slice(0, k)
    }
  }
}

export function fakeTools(
  defs: Partial<ToolDefinition>[],
  impl: (call: ToolCall, ctx: ToolContext) => Promise<ToolResult> | ToolResult
): ToolRegistry & { calls: ToolCall[]; contexts: ToolContext[] } {
  const calls: ToolCall[] = []
  const contexts: ToolContext[] = []
  return {
    calls,
    contexts,
    list: () =>
      defs.map((d) => ({
        name: d.name ?? 'x',
        description: d.description ?? 'herramienta',
        parameters: d.parameters ?? { type: 'object', properties: {} },
        risk: d.risk ?? 'seguro',
        source: 'integrada',
        enabled: true
      })),
    execute: async (call, ctx) => {
      calls.push(call)
      contexts.push(ctx)
      return impl(call, ctx)
    }
  }
}

export function memSettings(patch: Partial<Settings> = {}, keys: Record<string, string> = {}): SettingsStore {
  let settings = mergeSettings({ ...DEFAULT_SETTINGS, ...patch })
  const oyentes = new Set<(s: Settings) => void>()
  return {
    dataDir: '/tmp/zenpas-test-no-existe',
    get: () => settings,
    update(p) {
      settings = mergeSettings({ ...settings, ...p })
      for (const o of oyentes) o(settings)
      return settings
    },
    getProvider: (id) => settings.providers.find((p) => p.id === id),
    getApiKey: (id) => keys[id] ?? null,
    setApiKey: (id, k) => void (keys[id] = k),
    clearApiKey: (id) => void delete keys[id],
    getSecret: () => null,
    setSecret: () => undefined,
    onChange: (cb) => {
      oyentes.add(cb)
      return () => oyentes.delete(cb)
    }
  }
}

export function provider(id: string, patch: Partial<ProviderConfig> = {}): ProviderConfig {
  const base = DEFAULT_SETTINGS.providers.find((p) => p.id === id)
  return { ...(base ?? { id, kind: 'custom', name: id, model: 'm', enabled: true }), ...patch } as ProviderConfig
}

export const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
