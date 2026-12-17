/**
 * Voz neural local (Piper): adaptador de los campos opcionales de VozApi (`vocesNeurales`, `cargaVozNeural`,
 * `descargarVozNeural`, `borrarVozNeural`, ver voz/tipos.ts).
 *
 * `camposNeurales(voz)` es tolerante: acepta el progreso como número 0..1 (forma actual) o como mapa
 * id → 0..1, y voces con `descargada` o `instalada`. Si el hook no expone las voces (p. ej. una versión
 * anterior del módulo de voz), la interfaz muestra el catálogo de voz/vocesNeurales y desactiva la descarga.
 */
import type { VozApi } from '../voz/tipos'
import { VOCES_NEURALES } from '../voz/vocesNeurales'

/** Estado público de una voz (compatible con EstadoVozNeural de voz/vozNeural.ts). */
export interface VozNeural {
  id: string
  nombre: string
  /** «México», «España»… (o idioma tipo es-MX) */
  acento?: string
  idioma?: string
  /** calidad Piper: x_low | low | medium | high */
  calidad?: string
  tamanoMB?: number
  /** ya descargada en el equipo */
  descargada?: boolean
  instalada?: boolean
  genero?: string
  recomendada?: string
  descripcion?: string
}

export interface CamposNeurales {
  disponible: boolean
  voces: VozNeural[]
  /** progreso 0..1 de la voz que se está descargando (undefined si ninguna) */
  progreso(id: string): number | undefined
  /** true si el progreso es un solo número (no dice qué voz): la interfaz lo asocia a la que pidió descargar */
  cargaEsGlobal: boolean
  descargar?(id: string): Promise<void>
  borrar?(id: string): Promise<void>
}

/** Forma que esperamos (todo opcional) del VozApi ampliado por el agente de voz. */
interface VozApiNeuralOpcional {
  vocesNeurales?: VozNeural[]
  cargaVozNeural?: number | Record<string, number> | { id?: string; progreso?: number; fraccion?: number } | null
  descargarVozNeural?: (id: string) => Promise<void> | void
  borrarVozNeural?: (id: string) => Promise<void> | void
}

/** Catálogo de referencia (el del módulo de voz) cuando el hook aún no expone el estado de descarga. */
export const VOCES_NEURALES_SUGERIDAS: VozNeural[] = VOCES_NEURALES.map((v) => ({
  id: v.id,
  nombre: v.nombre,
  acento: v.acento,
  genero: v.genero,
  calidad: v.calidad,
  tamanoMB: v.tamanoMB,
  recomendada: v.recomendada,
  descripcion: v.descripcion
}))

/** Texto de la insignia de recomendación. */
export function textoRecomendada(r?: string): string {
  return r === 'jarvis' ? 'Estilo JARVIS' : r ? 'Recomendada' : ''
}

export function vozInstalada(v: VozNeural): boolean {
  return !!(v.instalada ?? v.descargada)
}

const CALIDAD: Record<string, string> = { x_low: 'Básica', low: 'Baja', medium: 'Media', high: 'Alta' }
export const textoCalidad = (c?: string): string => (c ? (CALIDAD[c] ?? c) : '')

export function camposNeurales(voz: VozApi): CamposNeurales {
  const v = voz as unknown as VozApiNeuralOpcional
  const disponible = Array.isArray(v.vocesNeurales)
  const carga = v.cargaVozNeural
  const progreso = (id: string): number | undefined => {
    if (carga === null || carga === undefined) return undefined
    if (typeof carga === 'number') return carga > 0 && carga < 1 ? carga : undefined
    if (typeof carga === 'object') {
      const c = carga as Record<string, unknown>
      if ('id' in c || 'progreso' in c || 'fraccion' in c) {
        const f = typeof c.progreso === 'number' ? c.progreso : typeof c.fraccion === 'number' ? c.fraccion : undefined
        return c.id === id && f !== undefined && f < 1 ? f : undefined
      }
      const f = c[id]
      return typeof f === 'number' && f < 1 ? f : undefined
    }
    return undefined
  }
  return {
    disponible,
    voces: disponible ? v.vocesNeurales! : VOCES_NEURALES_SUGERIDAS,
    progreso,
    cargaEsGlobal: typeof carga === 'number',
    descargar: v.descargarVozNeural ? async (id) => void (await v.descargarVozNeural!(id)) : undefined,
    borrar: v.borrarVozNeural ? async (id) => void (await v.borrarVozNeural!(id)) : undefined
  }
}
