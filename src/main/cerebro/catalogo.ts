/**
 * Catálogo curado de modelos GGUF para el motor local embebido (node-llama-cpp).
 * Criterios: buen español y herramientas fiables (un asistente que actúa). Solo Qwen3: Llama 3.2, Phi-4 mini,
 * Gemma 3 (sin herramientas aquí) y Qwen2.5 7B se quitaron porque fallaban más órdenes o eran más lentos.
 * Las URIs `hf:<usuario>/<repo>:<cuantización>` las resuelve node-llama-cpp contra Hugging Face.
 */
import type { LocalModelCatalogEntry } from '@shared/types'

export const LOCAL_CATALOG: readonly LocalModelCatalogEntry[] = [
  {
    id: 'qwen3-1.7b',
    name: 'Qwen3 1.7B',
    description: 'Muy ligero y rápido. Ideal para equipos con poca memoria; entiende bien el español y usa herramientas básicas.',
    uri: 'hf:unsloth/Qwen3-1.7B-GGUF:Q4_K_M',
    sizeGB: 1.1,
    minRamGB: 4,
    supportsTools: true,
    habilidades: ['acciones-basicas', 'espanol', 'razona', 'rapido']
  },
  {
    id: 'qwen3-4b-2507',
    name: 'Qwen3 4B Instruct (2507)',
    description: 'El mejor equilibrio: respuestas rápidas, buen español y llamadas a herramientas fiables. Recomendado para la mayoría.',
    uri: 'hf:unsloth/Qwen3-4B-Instruct-2507-GGUF:Q4_K_M',
    sizeGB: 2.5,
    minRamGB: 8,
    recommended: true,
    supportsTools: true,
    habilidades: ['acciones', 'espanol', 'rapido']
  },
  {
    id: 'qwen3-8b',
    name: 'Qwen3 8B',
    description: 'El más inteligente del catálogo, pero lento: necesita una tarjeta gráfica con 8 GB de VRAM o más. Con menos, usa Qwen3 4B Instruct.',
    uri: 'hf:unsloth/Qwen3-8B-GGUF:Q4_K_M',
    sizeGB: 5.0,
    minRamGB: 14,
    supportsTools: true,
    habilidades: ['acciones', 'espanol', 'razona']
  }
]

/**
 * Devuelve el catálogo marcando como recomendado el mejor modelo que va fluido en este equipo.
 * El 8B solo se recomienda con una GPU de 8 GB de VRAM o más: en una de 6 GB (portátiles con
 * RTX 4050/3050) no cabe junto al navegador y cae a la CPU, donde tarda mucho en responder.
 * @param vramGB VRAM total de la GPU dedicada (undefined si no se conoce o no hay GPU)
 */
export function catalogForRam(totalRamGB: number, vramGB?: number): LocalModelCatalogEntry[] {
  const fits = (e: LocalModelCatalogEntry): boolean => e.minRamGB <= totalRamGB
  let pick: string
  if (totalRamGB >= 16 && vramGB !== undefined && vramGB >= 8) pick = 'qwen3-8b'
  else if (totalRamGB >= 8) pick = 'qwen3-4b-2507'
  else pick = 'qwen3-1.7b'
  const chosen = LOCAL_CATALOG.find((e) => e.id === pick && fits(e)) ?? LOCAL_CATALOG.find(fits) ?? LOCAL_CATALOG[0]!
  return LOCAL_CATALOG.map((e) => ({ ...e, recommended: e.id === chosen.id }))
}

export function findCatalogEntry(id: string): LocalModelCatalogEntry | undefined {
  return LOCAL_CATALOG.find((e) => e.id === id)
}
