/**
 * Utilidades de imagen para visión: detección de formato por cabecera, reducción de tamaño y
 * conversión con `nativeImage` de Electron. La función de procesado es inyectable para las pruebas.
 */
import { nativeImage } from 'electron'

export type MimeImagen = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface ImagenPreparada {
  datos: Buffer
  mime: MimeImagen
  ancho?: number
  alto?: number
}

/** Ancho máximo que se envía a los modelos de visión */
export const ANCHO_MAXIMO = 1600
/** Tamaño máximo de una imagen ya preparada (Anthropic admite 5 MB en base64) */
export const BYTES_MAXIMOS_ENVIO = 3_600_000

/** Detecta el formato por los primeros bytes (nunca por la extensión). */
export function detectarMime(buf: Buffer): MimeImagen | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'image/gif'
  return null
}

/**
 * Reduce y normaliza una imagen. Devuelve null si no se puede decodificar.
 * Firma inyectable: las pruebas sustituyen esta función para no depender de Electron.
 */
export type ProcesadorImagen = (buf: Buffer, anchoMaximo: number) => ImagenPreparada | null

/** Implementación real con nativeImage (PNG y JPEG; otros formatos devuelven null). */
export const procesarConNativeImage: ProcesadorImagen = (buf, anchoMaximo) => {
  let img = nativeImage.createFromBuffer(buf)
  if (img.isEmpty()) return null
  const original = img.getSize()
  if (original.width > anchoMaximo) img = img.resize({ width: anchoMaximo, quality: 'good' })
  const { width, height } = img.getSize()
  const eraJpeg = detectarMime(buf) === 'image/jpeg'
  let datos = eraJpeg ? img.toJPEG(88) : img.toPNG()
  let mime: MimeImagen = eraJpeg ? 'image/jpeg' : 'image/png'
  // Una captura muy detallada puede seguir siendo enorme en PNG: pasamos a JPEG de buena calidad
  if (datos.length > BYTES_MAXIMOS_ENVIO) {
    datos = img.toJPEG(85)
    mime = 'image/jpeg'
  }
  return { datos, mime, ancho: width, alto: height }
}

/** Convierte cualquier imagen admitida a PNG (para describir_imagen y el OCR). */
export function convertirAPng(buf: Buffer): Buffer | null {
  const img = nativeImage.createFromBuffer(buf)
  return img.isEmpty() ? null : img.toPNG()
}

/**
 * Prepara una imagen para enviarla a un modelo: reduce si es necesario y, si no se puede decodificar
 * localmente (p. ej. WEBP), la envía tal cual siempre que su formato sea conocido y su tamaño razonable.
 */
/** ancho máximo para modelos de visión locales (Ollama): menos píxeles = menos tokens = mucho más rápido */
export const ANCHO_MAXIMO_LOCAL = 1280

export function prepararImagen(buf: Buffer, procesar: ProcesadorImagen = procesarConNativeImage, anchoMaximo = ANCHO_MAXIMO): ImagenPreparada {
  if (!buf || !buf.length) throw new Error('La imagen está vacía.')
  const mime = detectarMime(buf)
  if (!mime) throw new Error('El archivo no es una imagen PNG, JPG, WEBP o GIF válida.')
  let procesada: ImagenPreparada | null = null
  try {
    procesada = procesar(buf, anchoMaximo)
  } catch {
    procesada = null
  }
  if (procesada && procesada.datos.length) return procesada
  if (buf.length > BYTES_MAXIMOS_ENVIO) throw new Error('La imagen es demasiado grande para analizarla y no se pudo reducir.')
  return { datos: buf, mime }
}
