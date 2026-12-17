/**
 * Habilidades de los modelos del motor local y qué capacidades de Zenpas cubre cada uno.
 *
 * Zenpas necesita del «cerebro»: conversar en español, usar herramientas de forma fiable (abrir
 * programas, música, archivos, sistema, rutinas, aprendizaje, navegador) y, para «mira la
 * pantalla» o la cámara, un modelo con visión. El motor embebido (llama.cpp) no procesa imágenes,
 * así que la visión la pone un modelo de Ollama con visión (p. ej. qwen3.5:4b) o un proveedor en
 * la nube; Zenpas lo usa solo para esas preguntas.
 */
import type { LocalModelCatalogEntry } from './types'

export type HabilidadModelo = 'acciones' | 'acciones-basicas' | 'espanol' | 'razona' | 'vision' | 'rapido'

export const HABILIDADES: Record<HabilidadModelo, { texto: string; ayuda: string; clase: string }> = {
  acciones: { texto: 'Acciones fiables', clase: 'ok', ayuda: 'Usa bien las herramientas: abre programas, pone música, maneja archivos, rutinas y el navegador.' },
  'acciones-basicas': { texto: 'Acciones básicas', clase: 'riesgo-moderado', ayuda: 'Usa herramientas sencillas, pero se equivoca con órdenes encadenadas o rutinas.' },
  espanol: { texto: 'Español natural', clase: '', ayuda: 'Conversa en español con soltura y buena ortografía.' },
  razona: { texto: 'Razona', clase: '', ayuda: 'Puede pensar paso a paso antes de responder (más listo, algo más lento).' },
  vision: { texto: 'Visión', clase: '', ayuda: 'Entiende imágenes: la pantalla y la cámara.' },
  rapido: { texto: 'Rápido', clase: '', ayuda: 'Responde rápido incluso sin tarjeta gráfica potente.' }
}

/** Orden en que se muestran las insignias. */
const ORDEN: HabilidadModelo[] = ['acciones', 'acciones-basicas', 'espanol', 'vision', 'razona', 'rapido']

export function habilidadesDe(e: Pick<LocalModelCatalogEntry, 'supportsTools' | 'habilidades'>): HabilidadModelo[] {
  const h = e.habilidades ?? (e.supportsTools ? ['acciones-basicas'] : [])
  return ORDEN.filter((x) => h.includes(x))
}

export interface CapacidadZenpas {
  id: 'conversar' | 'acciones' | 'rutinas' | 'vision'
  texto: string
  ok: boolean
  /** cómo se cubre o qué falta */
  nota?: string
}

/**
 * Qué capacidades de Zenpas quedan cubiertas con este modelo.
 * @param visionAparte la visión ya la cubre otro modelo (Ollama con visión o un proveedor en la nube)
 */
export function coberturaZenpas(h: HabilidadModelo[], visionAparte: boolean): CapacidadZenpas[] {
  const fiable = h.includes('acciones')
  const algo = fiable || h.includes('acciones-basicas')
  return [
    { id: 'conversar', texto: 'Conversar en español', ok: h.includes('espanol'), nota: h.includes('espanol') ? undefined : 'Entiende español, pero suena menos natural.' },
    { id: 'acciones', texto: 'Abrir programas, música, archivos y sistema', ok: algo, nota: algo ? undefined : 'Solo conversa: no podrá hacer acciones.' },
    { id: 'rutinas', texto: 'Rutinas, órdenes encadenadas y aprendizaje', ok: fiable, nota: fiable ? undefined : 'Se equivoca con varias acciones seguidas.' },
    {
      id: 'vision',
      texto: 'Ver la pantalla y la cámara',
      ok: h.includes('vision') || visionAparte,
      nota: h.includes('vision') ? undefined : visionAparte ? 'Con tu modelo de visión aparte.' : 'Falta un modelo de visión: descarga qwen3.5:4b en Ollama o usa uno en la nube.'
    }
  ]
}

/** Cubre todo lo de Zenpas que depende del cerebro (la visión puede venir aparte). */
export function esCompleto(h: HabilidadModelo[]): boolean {
  return h.includes('acciones') && h.includes('espanol')
}
