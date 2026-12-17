/**
 * Protocolo entre el hilo de la interfaz y el Web Worker de Piper (piper.worker.ts).
 * Cada petición lleva un `id`; el worker responde con progreso (opcional) y después
 * con `ok`, `audio` o `error` para ese mismo id.
 */
import type { ArchivosModelo } from './vocesNeurales'

export type PeticionPiper =
  /** modelos completos (onnx + json) guardados */
  | { tipo: 'listar'; id: number }
  /** descarga y guarda el modelo (y el fonemizador) sin cargarlo */
  | { tipo: 'descargar'; id: number; archivos: ArchivosModelo }
  /** descarga si hace falta y deja la sesión ONNX lista */
  | { tipo: 'cargar'; id: number; archivos: ArchivosModelo }
  | { tipo: 'borrar'; id: number; modelo: string }
  | {
      tipo: 'sintetizar'
      id: number
      archivos: ArchivosModelo
      texto: string
      /** multiplicador del length_scale del modelo (1 / velocidad) */
      escalaLongitud: number
      locutor?: number
    }
  /** descarta las síntesis en cola que aún no han empezado */
  | { tipo: 'cancelar' }
  /** comprobación de salud: almacenamiento y motor ONNX (modelo opcional de prueba) */
  | { tipo: 'diagnostico'; id: number; modeloPrueba?: ArrayBuffer }

export type RespuestaPiper =
  | { tipo: 'progreso'; id: number; progreso: number }
  | { tipo: 'ok'; id: number; modelos?: string[]; info?: Record<string, unknown> }
  | { tipo: 'audio'; id: number; pcm: Float32Array; frecuencia: number }
  | { tipo: 'error'; id: number; mensaje: string; cancelado?: boolean }

export const MENSAJE_CANCELADO = 'Síntesis cancelada.'
