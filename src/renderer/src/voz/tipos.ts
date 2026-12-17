import type { FlujoVoz } from './locutor'
import type { MutableRefObject } from 'react'
import type { VoiceSettings } from '@shared/types'

export type EstadoVoz = 'inactivo' | 'cargando' | 'reposo' | 'escuchando' | 'procesando'

export interface OpcionesVoz {
  settings: VoiceSettings
  /** si false, no se abre el micrófono */
  habilitado: boolean
  /** texto reconocido tras la palabra de activación o el push-to-talk */
  onTranscripcion(texto: string): void
  /**
   * Un comando se descartó porque la voz no coincide con la huella del usuario
   * (settings.voice.speakerVerification). `similitud` es el coseno 0..1, o NaN si no se pudo
   * medir y está activado «Si falla la verificación, no obedecer».
   */
  onRechazo?(similitud: number): void
}

export interface VozApi {
  estado: EstadoVoz
  /** progreso de descarga/carga del modelo whisper local (0..1) */
  cargaModelo: number
  error?: string
  hablando: boolean
  /** nivel de audio actual 0..1 (micrófono o voz de salida), se actualiza ~60 veces/s sin re-render */
  nivelRef: MutableRefObject<number>
  /** empieza a escuchar ya, sin palabra de activación */
  activar(): void
  /** corta la escucha actual */
  detener(): void
  /** lee el texto en voz alta con el motor configurado */
  hablar(texto: string): Promise<void>
  /**
   * Empieza a hablar una respuesta que aún se está escribiendo: se le va pasando el texto con
   * `agregar` y cada oración completa suena enseguida. null si la voz no está lista.
   */
  hablarEnFlujo(preparar?: (texto: string) => string): FlujoVoz | null
  /** interrumpe la voz */
  callar(): void
  /** voces del sistema disponibles (Windows SAPI / Natural) */
  voces: { id: string; nombre: string; idioma: string }[]
  /**
   * Voces neurales Piper (motor 'neural-local') con su estado de descarga.
   * `recomendada`: 'jarvis' (masculina grave) o 'femenina'.
   */
  vocesNeurales?: VozNeuralInfo[]
  /** progreso 0..1 de la descarga/carga de la voz neural en curso */
  cargaVozNeural?: number
  /** descarga y guarda una voz neural para usarla sin conexión */
  descargarVozNeural?(id: string): Promise<void>
  /** borra una voz neural descargada */
  borrarVozNeural?(id: string): Promise<void>
  /** resultado de la última verificación del hablante («solo obedece a mi voz») */
  ultimaVerificacion?: { similitud: number; aceptada: boolean; ts: number }
  /** lo último que se oyó en reposo y qué se hizo con ello */
  ultimaFrase?: { texto: string; accion: string; ts: number }
  /** huella vocal: registro, prueba y borrado (Ajustes > Voz > Reconocer mi voz) */
  huella?: import('./huella/tipos').ApiHuella
  /** graba una frase y devuelve la sensibilidad del micrófono adecuada (Ajustes › Voz › Calibrar) */
  calibrarMicrofono?(opciones?: { signal?: AbortSignal }): Promise<{ pisoDb: number; vozDb: number; sensibilidad: number }>
}

export interface VozNeuralInfo {
  id: string
  nombre: string
  acento: string
  genero: 'masculina' | 'femenina'
  calidad: 'x_low' | 'low' | 'medium' | 'high'
  /** tamaño aproximado del modelo en MB */
  tamanoMB: number
  descargada: boolean
  recomendada?: 'jarvis' | 'femenina'
  descripcion?: string
}
