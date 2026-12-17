/** Tipos y utilidades comunes al envío por WhatsApp y Telegram. */
import { stat } from 'node:fs/promises'
import { extname, isAbsolute, resolve } from 'node:path'

export interface DestinoMensaje {
  /** nombre a mostrar (o a buscar en la app si no hay teléfono ni usuario) */
  nombre: string
  /** E.164 */
  telefono?: string
  /** usuario de Telegram sin @ */
  telegramUser?: string
}

/**
 * Qué se envía exactamente. Reglas (las mismas que muestra el resumen de confirmación):
 * - solo texto → un mensaje de texto;
 * - archivo (+ pie opcional) → el archivo con el pie como texto;
 * - archivo + mensaje sin pie → el mensaje se usa como pie del archivo;
 * - archivo + mensaje + pie → primero el mensaje y después el archivo con su pie.
 */
export interface ContenidoEnvio {
  textoAntes?: string
  texto?: string
  archivo?: string
  pie?: string
}

export interface ResultadoEnvio {
  /** true si se completó la acción pedida (o el plan alternativo) */
  ok: boolean
  /** true solo si el mensaje salió sin que el usuario tenga que hacer nada más */
  enviado: boolean
  via: 'escritorio' | 'web' | 'ninguna'
  /** texto para el modelo */
  mensaje: string
}

export const MAX_MENSAJE = 4096
export const MAX_PIE = 1024
/** tamaño máximo de archivo que se intenta pegar (WhatsApp admite hasta 2 GB en documentos) */
export const MAX_ARCHIVO_BYTES = 2 * 1024 * 1024 * 1024

const EXT_IMAGEN = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff'])

/** Imágenes que System.Drawing sabe abrir (se pegan como imagen; el resto como archivo) */
export function esImagen(ruta: string): boolean {
  return EXT_IMAGEN.has(extname(ruta).toLowerCase())
}

/** Limpia un texto del modelo: sin NUL ni caracteres de control salvo \n y \t; CRLF → LF. */
export function limpiarTexto(t: unknown, max: number): string {
  return String(t ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max)
}

/** Resuelve la ruta de un archivo: absoluta, con ~ o relativa a la carpeta del usuario. */
export function resolverRutaArchivo(ruta: string, inicio: string): string {
  const r = String(ruta ?? '').trim().replace(/^["']|["']$/g, '')
  if (!r) return ''
  if (r === '~' || r.startsWith('~/') || r.startsWith('~\\')) return resolve(inicio, r.slice(2))
  return isAbsolute(r) ? resolve(r) : resolve(inicio, r)
}

/** Comprueba que el archivo existe, es un archivo normal y no es enorme. Lanza Error en español. */
export async function comprobarArchivo(ruta: string): Promise<void> {
  if (!ruta) throw new Error('Falta la ruta del archivo.')
  if (/[\u0000-\u001f]/.test(ruta)) throw new Error('La ruta del archivo contiene caracteres no válidos.')
  let info
  try {
    info = await stat(ruta)
  } catch {
    throw new Error(`No encuentro el archivo ${ruta}.`)
  }
  if (!info.isFile()) throw new Error(`${ruta} no es un archivo.`)
  if (info.size === 0) throw new Error(`El archivo ${ruta} está vacío.`)
  if (info.size > MAX_ARCHIVO_BYTES) throw new Error(`El archivo ${ruta} es demasiado grande (máximo 2 GB).`)
}

/** Decide qué se envía a partir de los argumentos de la herramienta (ver ContenidoEnvio). */
export function componerContenido(a: { mensaje?: unknown; archivo?: string; pie?: unknown }): ContenidoEnvio {
  const mensaje = limpiarTexto(a.mensaje, MAX_MENSAJE)
  const pie = limpiarTexto(a.pie, MAX_PIE)
  const archivo = a.archivo?.trim() || ''
  if (!archivo) return mensaje ? { texto: mensaje } : {}
  if (mensaje && pie) return { textoAntes: mensaje, archivo, pie }
  const p = pie || mensaje
  return p ? { archivo, pie: p } : { archivo }
}
