/** Mensajes entre la interfaz y el Web Worker de la huella vocal. */

export type PeticionHuella =
  | { tipo: 'cargar'; modelo: string }
  | { tipo: 'extraer'; id: number; audio: Float32Array }

export type RespuestaHuella =
  | { tipo: 'progreso'; progreso: number }
  | { tipo: 'listo'; modelo: string; dispositivo: 'wasm' | 'webgpu' }
  | { tipo: 'errorCarga'; modelo: string; mensaje: string }
  | { tipo: 'vector'; id: number; vector: Float32Array; ms: number }
  | { tipo: 'errorExtraccion'; id: number; mensaje: string }
