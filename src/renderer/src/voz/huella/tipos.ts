/**
 * Tipos del reconocimiento del hablante («solo obedece a mi voz»).
 *
 * La huella vocal es un vector (embedding x-vector de 512 dimensiones) que resume cómo suena
 * la voz del usuario. Se guarda SOLO en este equipo (IndexedDB), nunca en los ajustes ni en la nube.
 */

/**
 * Modelo de verificación del hablante: WavLM Base+ con cabeza x-vector (Microsoft), exportado a
 * ONNX por Xenova para transformers.js. Arquitectura `WavLMForXVector`, que transformers.js 4
 * carga con `AutoModelForXVector`; trae `onnx/model_quantized.onnx` (q8) además del fp32.
 */
export const MODELO_HUELLA = 'Xenova/wavlm-base-plus-sv'
/** tamaño aproximado de la descarga del modelo cuantizado (q8) */
export const TAMANO_MODELO_HUELLA_MB = 100

/** Huella guardada en IndexedDB. */
export interface Huella {
  version: 1
  /** modelo con el que se extrajeron los vectores: si cambia hay que volver a registrar */
  modelo: string
  /** media de los vectores normalizados, normalizada (L2 = 1) */
  media: number[]
  /** vectores individuales de cada frase (normalizados) */
  muestras: number[][]
  /** similitud media de cada frase con las demás (0..1) */
  consistencia: number
  creada: number
}

/** Resultado de comprobar quién habla. */
export interface VerificacionHablante {
  /** similitud coseno con la huella (-1..1; en la práctica 0..1) */
  similitud: number
  aceptada: boolean
  ts: number
}

export type ResultadoVerificacion =
  /** desactivado o sin huella registrada: no se comprueba nada */
  | { tipo: 'omitida' }
  | { tipo: 'verificada'; similitud: number; aceptada: boolean; umbralEfectivo: number; ts: number }
  /** el modelo no está o falló: `aceptada` depende de la opción fail-open/fail-closed */
  | { tipo: 'fallo'; motivo: string; aceptada: boolean; ts: number }

/** Estado público (para Ajustes). */
export interface EstadoHuella {
  /** se leyó ya el almacén */
  inicializada: boolean
  registrada: boolean
  creada?: number
  muestras?: number
  consistencia?: number
  modelo: string
  /** progreso de descarga/carga del modelo 0..1 */
  cargaModelo: number
  modeloListo: boolean
  errorModelo?: string
  /** «Si falla la verificación, no obedecer» (fail-closed). Por defecto false (fail-open). */
  noObedecerSiFalla: boolean
}

/** Lo que Ajustes > Voz necesita para el asistente de registro y la prueba. */
export interface ApiHuella {
  estado: EstadoHuella
  /**
   * Graba una frase del micrófono (hasta que el VAD detecta el silencio final) y la devuelve como
   * audio mono a 16 kHz. Mientras graba, el motor no interpreta esa voz como órdenes.
   */
  grabarFrase(opciones?: { signal?: AbortSignal; maxMs?: number }): Promise<Float32Array>
  /** vector de hablante de un audio mono 16 kHz (carga el modelo si hace falta) */
  extraer(audio: Float32Array): Promise<Float32Array>
  /** guarda la huella a partir de los vectores de las frases */
  guardar(vectores: Float32Array[]): Promise<void>
  borrar(): Promise<void>
  /** similitud de un audio con la huella guardada */
  comparar(audio: Float32Array): Promise<number>
  setNoObedecerSiFalla(valor: boolean): void
  /** empieza a descargar/cargar el modelo (p. ej. al abrir el asistente) */
  prepararModelo(): void
}

/** Extrae vectores de hablante. El real usa un Web Worker; en los tests se usa uno falso. */
export interface ExtractorHuella {
  readonly listo: boolean
  /** error de carga, si lo hubo */
  readonly errorCarga: string | null
  cargar(): Promise<void>
  extraer(audio: Float32Array): Promise<Float32Array>
  destruir(): void
}
