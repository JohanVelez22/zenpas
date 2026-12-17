/**
 * Modelos de visión de Ollama que Zenpas puede descargar, con etiquetas y una recomendación según
 * la RAM y la tarjeta gráfica del equipo. Tamaños de descarga de ollama.com/library (diciembre de 2026).
 */
export interface ModeloVision {
  id: string
  nombre: string
  /** descarga en GB (también lo que ocupa en la tarjeta gráfica, más el contexto) */
  gb: number
  /** VRAM con la que va fluido en la GPU */
  vramFluida: number
  /** RAM mínima para usarlo aunque sea en el procesador */
  ramMinima: number
  etiquetas: string[]
  nota: string
}

export const MODELOS_VISION: ModeloVision[] = [
  {
    id: 'qwen3.5:4b',
    nombre: 'Qwen 3.5 4B',
    gb: 3.4,
    vramFluida: 4,
    ramMinima: 8,
    etiquetas: ['Todo en uno', 'Rápido', 'Español'],
    nota: 'Ve la pantalla y la cámara y además sirve de cerebro: con un solo modelo no hay que recargar nada (2 s por imagen en caliente).'
  },
  {
    id: 'qwen3.5:9b',
    nombre: 'Qwen 3.5 9B',
    gb: 6.6,
    vramFluida: 8,
    ramMinima: 16,
    etiquetas: ['El más preciso', 'Todo en uno', 'Español'],
    nota: 'El que mejor entiende imágenes y documentos, pero necesita una tarjeta gráfica de 8 GB.'
  },
  {
    id: 'qwen3.5:2b',
    nombre: 'Qwen 3.5 2B',
    gb: 2.7,
    vramFluida: 3,
    ramMinima: 6,
    etiquetas: ['Ligero', 'Todo en uno', 'Español'],
    nota: 'Pequeño y rápido, para equipos sin tarjeta gráfica o con poca memoria.'
  }
]

export type EncajeVision = 'fluido' | 'lento' | 'no-cabe'

/** ¿Cómo irá este modelo en un equipo con esta RAM y VRAM (undefined = sin GPU dedicada o desconocida)? */
export function encajeVision(m: ModeloVision, ramGB: number, vramGB?: number): EncajeVision {
  if (ramGB < m.ramMinima) return 'no-cabe'
  return vramGB !== undefined && vramGB >= m.vramFluida ? 'fluido' : 'lento'
}

export function textoEncaje(e: EncajeVision): string {
  return e === 'fluido' ? 'Va fluido en tu tarjeta gráfica' : e === 'lento' ? 'Funciona, pero lento en tu equipo' : 'Demasiado grande para tu equipo'
}

/** Modelo de visión recomendado para este equipo. */
export function recomendarVision(ramGB: number, vramGB?: number): string {
  if (vramGB !== undefined && vramGB >= 8 && ramGB >= 16) return 'qwen3.5:9b'
  if ((vramGB !== undefined && vramGB >= 4) || ramGB >= 16) return 'qwen3.5:4b'
  return 'qwen3.5:2b'
}
