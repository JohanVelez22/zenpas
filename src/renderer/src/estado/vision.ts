/** Modelos con visión: sugerencias por proveedor y heurística para marcarlos en las listas. */
import type { ModelInfo, ProviderKind } from '@shared/types'

/** Sugerencias de modelos con visión por tipo de proveedor. */
export const SUGERENCIAS_VISION: Partial<Record<ProviderKind, { id: string; texto: string; gratis?: boolean }[]>> = {
  openrouter: [
    { id: 'google/gemma-3-27b-it:free', texto: 'Gemma 3 27B', gratis: true },
    { id: 'qwen/qwen2.5-vl-72b-instruct:free', texto: 'Qwen2.5 VL 72B', gratis: true },
    { id: 'meta-llama/llama-4-maverick:free', texto: 'Llama 4 Maverick', gratis: true },
    { id: 'mistralai/mistral-small-3.2-24b-instruct:free', texto: 'Mistral Small 3.2', gratis: true },
    { id: 'google/gemini-2.5-flash', texto: 'Gemini 2.5 Flash' }
  ],
  ollama: [
    { id: 'qwen3.5:4b', texto: 'Qwen 3.5 4B (todo en uno)' },
    { id: 'qwen3.5:9b', texto: 'Qwen 3.5 9B' },
    { id: 'qwen3.5:2b', texto: 'Qwen 3.5 2B' }
  ],
  lmstudio: [
    { id: 'qwen2.5-vl-7b-instruct', texto: 'Qwen2.5 VL 7B' },
    { id: 'gemma-3-4b-it', texto: 'Gemma 3 4B' }
  ],
  openai: [
    { id: 'gpt-4o-mini', texto: 'GPT-4o mini' },
    { id: 'gpt-4.1-mini', texto: 'GPT-4.1 mini' }
  ],
  anthropic: [{ id: 'claude-sonnet-5-5', texto: 'Claude Sonnet 5.5' }],
  gemini: [
    { id: 'gemini-2.5-flash', texto: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-flash-lite', texto: 'Gemini 2.5 Flash-Lite' }
  ],
  groq: [{ id: 'meta-llama/llama-4-scout-17b-16e-instruct', texto: 'Llama 4 Scout' }]
}

/** Heurística: ¿el identificador sugiere un modelo que entiende imágenes? */
export function pareceDeVision(m: Pick<ModelInfo, 'id' | 'name'>): boolean {
  return /vision|[-_.]vl\b|vl[-:]|llava|gemma-?3|gemma3|gemini|gpt-4o|gpt-4\.1|gpt-5|claude|pixtral|llama-4|llama4|minicpm-v|moondream|qwen2\.5-?vl|qwen3-vl|qwen3\.5|bakllava|internvl|phi-?4-multimodal|mistral-small-3\.[12]|mistral-medium-3/i.test(
    `${m.id} ${m.name}`
  )
}
