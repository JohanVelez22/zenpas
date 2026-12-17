/**
 * Listado de modelos por proveedor.
 */
import type { ModelInfo, ProviderConfig } from '@shared/types'
import { networkError, ProviderError } from './errores'
import { joinUrl, requestJson } from './http'
import { capacidadesOllama, listOllamaTags, mapOllamaTags, ollamaRoot } from './ollama'
import { etiquetarModelo, marcarRecomendado } from './etiquetasModelos'
import { ANTHROPIC_DEFAULT_BASE, anthropicHeaders } from './proveedores/anthropic'
import { openAiHeaders } from './proveedores/openai'
import type { FetchLike } from './tipos'

interface OpenRouterModel {
  id: string
  name?: string
  description?: string
  context_length?: number
  pricing?: { prompt?: string | number; completion?: string | number }
  supported_parameters?: string[]
}

export function mapOpenRouterModels(data: OpenRouterModel[]): ModelInfo[] {
  const list = data.map((m) => {
    const prompt = Number(m.pricing?.prompt ?? NaN)
    const completion = Number(m.pricing?.completion ?? NaN)
    const free = m.id.endsWith(':free') || (prompt === 0 && completion === 0)
    const info: ModelInfo = { id: m.id, name: m.name || m.id, free }
    if (m.context_length) info.contextLength = m.context_length
    const tools = m.supported_parameters?.includes('tools')
    const parts: string[] = []
    if (free) parts.push('gratis')
    else if (Number.isFinite(prompt) && Number.isFinite(completion)) {
      parts.push(`$${(prompt * 1e6).toFixed(2)} / $${(completion * 1e6).toFixed(2)} por millón de tokens`)
    }
    if (m.supported_parameters && !tools) parts.push('sin herramientas')
    if (parts.length) info.description = parts.join(' · ')
    return info
  })
  // gratis primero, luego por nombre
  return list.sort((a, b) => Number(Boolean(b.free)) - Number(Boolean(a.free)) || a.name.localeCompare(b.name))
}

interface OpenAiModel {
  id: string
  owned_by?: string
  context_window?: number
  context_length?: number
  display_name?: string
}

const NON_CHAT = /(embed|whisper|tts|dall-e|moderation|audio|realtime|transcribe|image|davinci|babbage|guard|rerank)/i

export function mapOpenAiModels(data: OpenAiModel[], kind: ProviderConfig['kind']): ModelInfo[] {
  return data
    .filter((m) => m && typeof m.id === 'string')
    .filter((m) => !(kind === 'openai' || kind === 'groq' || kind === 'gemini') || !NON_CHAT.test(m.id))
    .map((m) => {
      const id = kind === 'gemini' ? m.id.replace(/^models\//, '') : m.id
      const info: ModelInfo = { id, name: m.display_name || id }
      const ctx = m.context_window ?? m.context_length
      if (ctx) info.contextLength = ctx
      if (kind === 'lmstudio' || kind === 'ollama') info.free = true
      return info
    })
    .sort((a, b) => a.id.localeCompare(b.id))
}

export interface ListModelsDeps {
  fetch: FetchLike
  apiKey: string | null
  signal?: AbortSignal
  /** VRAM de la GPU en GB, para recomendar un modelo de Ollama que quepa (y vaya rápido) */
  vramGB?: number
}

export async function listProviderModels(config: ProviderConfig, deps: ListModelsDeps): Promise<ModelInfo[]> {
  const provider = { kind: config.kind, name: config.name }
  switch (config.kind) {
    case 'ollama': {
      const root = ollamaRoot(config.baseUrl)
      try {
        const tags = await listOllamaTags(root, deps.fetch, deps.signal)
        // lo que sabe hacer cada modelo (herramientas, visión…) según el propio Ollama
        const caps = await Promise.all(tags.map((t) => capacidadesOllama(root, t.name, deps.fetch)))
        const modelos = mapOllamaTags(tags).map((m, i) =>
          caps[i] ? { ...m, etiquetas: etiquetarModelo({ nombre: m.id, capacidades: caps[i], familias: tags[i]!.details?.families, bytes: m.sizeBytes }) } : m
        )
        return marcarRecomendado(modelos, deps.vramGB)
      } catch (e) {
        throw networkError(e, provider)
      }
    }
    case 'anthropic': {
      if (!deps.apiKey) throw new ProviderError('config', 'Falta la clave API de Anthropic. Añádela en Ajustes.')
      const j = await requestJson<{ data?: { id: string; display_name?: string }[] }>(joinUrl(config.baseUrl || ANTHROPIC_DEFAULT_BASE, 'models?limit=100'), {
        fetch: deps.fetch,
        headers: anthropicHeaders(deps.apiKey),
        provider,
        signal: deps.signal
      })
      return (j.data ?? []).map((m) => ({ id: m.id, name: m.display_name || m.id }))
    }
    case 'local':
      throw new ProviderError('config', 'Los modelos locales se gestionan desde el catálogo del motor local.')
    default: {
      if (!config.baseUrl) throw new ProviderError('config', `Falta la URL base de ${config.name}.`)
      if (needsKey(config) && !deps.apiKey) throw new ProviderError('config', `Falta la clave API de ${config.name}. Añádela en Ajustes.`)
      const j = await requestJson<{ data?: unknown[]; models?: unknown[] }>(joinUrl(config.baseUrl, 'models'), {
        fetch: deps.fetch,
        headers: openAiHeaders(config, deps.apiKey),
        provider,
        signal: deps.signal,
        timeoutMs: 20_000
      })
      const data = (Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : []) as OpenAiModel[]
      if (config.kind === 'openrouter') return mapOpenRouterModels(data as OpenRouterModel[])
      return mapOpenAiModels(data, config.kind)
    }
  }
}

/** Proveedores en la nube que exigen clave API. */
export function needsKey(config: Pick<ProviderConfig, 'kind'>): boolean {
  return ['openrouter', 'openai', 'anthropic', 'gemini', 'groq'].includes(config.kind)
}
