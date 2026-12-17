/** Reconocimiento del hablante («solo obedece a mi voz»). */
export { GestorHuella } from './gestor'
export { RegistroHuella, MIN_VOZ_REGISTRO_MS, type EstadoRegistro, type EstadoFrase, type FaseRegistro, type ResultadoFrase } from './registro'
export { FRASES_REGISTRO } from './frases'
export { MODELO_HUELLA, TAMANO_MODELO_HUELLA_MB, type ApiHuella, type EstadoHuella, type Huella, type VerificacionHablante, type ResultadoVerificacion } from './tipos'
export { UMBRAL_MIN, UMBRAL_MAX, porcentaje, decidir } from './matematicas'
