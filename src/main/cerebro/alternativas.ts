/**
 * Elección del modelo de respaldo cuando el activo se cuelga, tarda demasiado o falla.
 *
 * - «lento» (no responde a tiempo): primero la nube con clave guardada (rápida y capaz) y luego
 *   modelos locales más pequeños que el que se colgó (más estables en la misma tarjeta gráfica).
 * - «caido» (no hay conexión con el servidor): primero otros motores locales (funcionan sin
 *   internet) y luego la nube.
 * - «error» (falla el modelo: sin memoria de vídeo, clave caducada, sin créditos…): igual que
 *   «caido», pero también vale otro modelo del mismo servidor.
 */
import type { ProviderConfig } from '@shared/types'

export type MotivoCambio = 'lento' | 'caido' | 'error'

export interface Candidato {
  config: ProviderConfig
  /** bytes del modelo, si se conocen (para preferir uno más pequeño que el que se colgó) */
  tamano?: number
}

const LOCALES: ProviderConfig['kind'][] = ['local', 'ollama', 'lmstudio']
/** nube, de más capaz a menos; los proveedores propios (DeepSeek, Mistral…) van tras los conocidos */
const NUBE: ProviderConfig['kind'][] = ['anthropic', 'openai', 'gemini', 'openrouter', 'groq', 'custom', 'omniroute']

export function esLocal(c: ProviderConfig): boolean {
  if (LOCALES.includes(c.kind)) return true
  // un proveedor propio que apunta a este equipo (llama.cpp server, vLLM local…)
  return (c.kind === 'custom' || c.kind === 'omniroute') && /^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(c.baseUrl ?? '')
}

/**
 * Modelos que no sirven para manejar el equipo: los «de código» (qwen2.5-coder contestaba «Abriendo Word...»
 * sin usar ninguna herramienta), de matemáticas, moderación o solo OCR. Van al final de la cola.
 */
const MALOS_PARA_ORDENES = /coder|code|starcoder|codellama|codestral|codegemma|math|guard|shield|ocr|embed|rerank/i
export function malParaOrdenes(c: ProviderConfig): boolean {
  return MALOS_PARA_ORDENES.test(c.model ?? '')
}

/** id del modelo alternativo de un servidor local («ollama#qwen3:4b») */
export function idAlternativo(base: string, modelo: string): string {
  return `${base}#${modelo}`
}

/** id del proveedor configurado del que sale un candidato */
export function idBase(id: string): string {
  return id.split('#')[0]!
}

/**
 * Ordena los candidatos según el motivo del cambio. `actual` es el proveedor que falló y su tamaño.
 * Los modelos del mismo servidor que el actual solo cuentan si son más pequeños (o de tamaño
 * desconocido) y nunca cuando el servidor está caído.
 */
export function ordenarCandidatos(candidatos: Candidato[], motivo: MotivoCambio, actual?: Candidato): Candidato[] {
  const mismoServidor = (c: Candidato): boolean => Boolean(actual) && idBase(c.config.id) === idBase(actual!.config.id)
  const utiles = candidatos.filter((c) => {
    if (actual && c.config.id === actual.config.id) return false
    if (!mismoServidor(c)) return true
    if (motivo === 'caido') return false
    return !actual?.tamano || !c.tamano || c.tamano < actual.tamano
  })
  const grupo = (c: Candidato): number => {
    const local = esLocal(c.config)
    if (motivo === 'lento') return local ? 1 : 0
    return local ? 0 : 1
  }
  const ordenTipo = (c: Candidato): number => {
    const lista = esLocal(c.config) ? LOCALES : NUBE
    const i = lista.indexOf(c.config.kind)
    return i < 0 ? lista.length : i
  }
  return utiles
    .map((c, i) => ({ c, i }))
    .sort(
      (a, b) =>
        grupo(a.c) - grupo(b.c) ||
        Number(malParaOrdenes(a.c.config)) - Number(malParaOrdenes(b.c.config)) ||
        ordenTipo(a.c) - ordenTipo(b.c) ||
        // dentro del mismo servidor: el mayor de los que caben (el más capaz de los estables)
        (b.c.tamano ?? 0) - (a.c.tamano ?? 0) ||
        a.i - b.i
    )
    .map((x) => x.c)
}

/** Tiempos de espera del vigilante de respuesta. */
export interface LimitesEspera {
  /** sin ninguna señal del modelo (ni texto ni razonamiento) tras este tiempo → buscar alternativa */
  primeraRespuestaMs: number
  /** el modelo dejó de generar a mitad de la respuesta durante este tiempo */
  silencioMs: number
}

export function limitesEspera(c: ProviderConfig): LimitesEspera {
  // un modelo local puede tener que cargarse en memoria la primera vez: se le da más margen
  return esLocal(c) ? { primeraRespuestaMs: 35_000, silencioMs: 25_000 } : { primeraRespuestaMs: 20_000, silencioMs: 20_000 }
}
