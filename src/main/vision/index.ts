/**
 * Visión y lectura de Zenpas: análisis de imágenes con modelos multimodales, OCR de Windows,
 * lectura de documentos, puente de cámara y herramientas para el modelo.
 */
export {
  createVisionService,
  elegirModeloVisionOllama,
  esErrorSinVision,
  esModeloVisionOllama,
  errorSinVision,
  MENSAJE_CONFIGURAR_VISION,
  pareceSinVision,
  PROMPT_SISTEMA_VISION,
  type VisionDeps,
  type VisionService
} from './servicio'
export {
  ErrorDocumento,
  EXTENSIONES_DOCUMENTO,
  leerDocumento,
  MAX_BYTES_DOCUMENTO,
  MAX_CARACTERES_DOCUMENTO,
  parsearPaginas,
  resolverRutaUsuario,
  type OpcionesDocumento,
  type ResultadoDocumento
} from './documentos'
export { interpretarSalidaOcr, ocrImagen, scriptOcr, type DependenciasOcr, type ResultadoOcr } from './ocr'
export { crearHerramientasVision, MAX_BYTES_IMAGEN, type DependenciasHerramientasVision } from './herramientas'
export { crearPuenteCamara, MAX_BYTES_FOTOGRAMA, type PuenteCamara } from './puenteCamara'
export { ANCHO_MAXIMO, convertirAPng, detectarMime, prepararImagen, procesarConNativeImage, type ImagenPreparada, type ProcesadorImagen } from './imagen'
