/**
 * Etiquetas de los modelos de Ollama para elegir bien en Ajustes > Cerebro.
 *
 * Zenpas necesita un modelo de CHAT que sepa llamar herramientas (abrir programas, buscar en
 * YouTube…). Los modelos de programación ("coder") suelen negarse a actuar o escriben la llamada
 * como texto, y los de embeddings no conversan. Ollama dice en /api/show qué sabe hacer cada
 * modelo (capabilities: completion, tools, vision, thinking, embedding); si no lo dice, se deduce
 * del nombre.
 */
import type { EtiquetaModelo, ModelInfo } from '@shared/types'

export interface DatosModelo {
  nombre: string
  /** capabilities de /api/show, si se pudieron leer */
  capacidades?: string[]
  /** familias de /api/tags */
  familias?: string[]
  /** tamaño en bytes */
  bytes?: number
}

const PROGRAMACION = /(^|[^a-z])(coder|code|codellama|starcoder|codegemma|codestral|deepseek-coder|devstral|granite-code|sqlcoder|stable-code)/i
const EMBEDDINGS = /embed|bge-|e5-|minilm|rerank/i
/** familias que en Ollama manejan bien las herramientas (si no hay capabilities) */
const CON_HERRAMIENTAS = /^(qwen3|qwen2\.5(?!-coder)|qwen2\.5vl|llama3\.[123]|llama4|mistral|mistral-nemo|mistral-small|mixtral|command-r|firefunction|hermes3|granite3|gpt-oss|smollm2|phi4-mini|nemotron)/i
const VISION = /llava|vision|-vl|vl:|minicpm-v|moondream|bakllava|gemma3|qwen3\.5/i
const RAZONAMIENTO = /deepseek-r1|qwq|qwen3|gpt-oss|magistral|phi4-reasoning/i

export function etiquetarModelo(d: DatosModelo): EtiquetaModelo[] {
  const nombre = d.nombre.toLowerCase()
  const cap = d.capacidades?.map((c) => c.toLowerCase())
  const e = new Set<EtiquetaModelo>()
  if (cap?.includes('embedding') || EMBEDDINGS.test(nombre) || d.familias?.some((f) => /bert/i.test(f))) return ['embeddings']
  const herramientas = cap ? cap.includes('tools') : CON_HERRAMIENTAS.test(nombre.replace(/^.*\//, ''))
  e.add(herramientas ? 'herramientas' : 'sin-herramientas')
  if (PROGRAMACION.test(nombre)) e.add('programacion')
  if (cap ? cap.includes('vision') : VISION.test(nombre)) e.add('vision')
  if (cap ? cap.includes('thinking') : RAZONAMIENTO.test(nombre)) e.add('razonamiento')
  return [...e]
}

/** Puntuación para elegir el recomendado entre los instalados (más es mejor; <0 no se recomienda). */
function puntuar(m: ModelInfo, vramGB?: number): number {
  const e = m.etiquetas ?? []
  if (!e.includes('herramientas') || e.includes('programacion') || e.includes('embeddings')) return -1
  const gb = (m.sizeBytes ?? 5e9) / 1e9
  // más grande suele ser más listo, pero por encima de ~10 GB va lento en un PC normal
  let p = gb <= 10 ? gb : 10 - (gb - 10)
  if (/qwen3|qwen2\.5|llama3\.1|mistral-nemo|gpt-oss/i.test(m.id)) p += 3
  // Qwen 3.5: en una RTX 4050 acertó 10/10 órdenes con herramientas en ~1 s (qwen3-vl:4b, 3,7 s)
  if (/qwen3\.5/i.test(m.id)) p += 3
  // con visión cubre todas las capacidades de Zenpas (también «mira la pantalla»)
  if (e.includes('vision')) p += 2
  // si no cabe entero en la tarjeta gráfica, Ollama reparte capas con la CPU y tarda mucho más
  // en responder (caso real: 8B de 5 GB en una RTX 4050 de 6 GB con el navegador abierto)
  if (vramGB && gb > vramGB * 0.75) p -= 8
  return p
}

/** Marca como «recomendado» el mejor modelo de chat con herramientas y ordena: recomendado primero. */
export function marcarRecomendado(modelos: ModelInfo[], vramGB?: number): ModelInfo[] {
  let mejor: ModelInfo | undefined
  let mejorP = -1
  for (const m of modelos) {
    const p = puntuar(m, vramGB)
    if (p > mejorP) {
      mejor = m
      mejorP = p
    }
  }
  if (!mejor) return modelos
  return [{ ...mejor, etiquetas: ['recomendado', ...(mejor.etiquetas ?? [])] }, ...modelos.filter((m) => m !== mejor)]
}
