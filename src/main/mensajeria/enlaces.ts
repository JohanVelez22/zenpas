/**
 * Construcción de enlaces profundos (deep links) de WhatsApp y Telegram.
 * Funciones puras: todo el texto variable se codifica con encodeURIComponent (UTF‑8), así los
 * acentos, la ñ, los emoji y los saltos de línea (%0A) llegan intactos y nadie puede inyectar
 * parámetros extra con & o #.
 */
import { digitosTelefono } from './telefono'

/** Normaliza saltos de línea a \n (WhatsApp y Telegram usan \n) */
function texto(t: string): string {
  return String(t ?? '').replace(/\r\n?/g, '\n')
}

function telefonoParaUrl(e164: string): string {
  const d = digitosTelefono(e164)
  if (!/^[1-9]\d{7,14}$/.test(d)) throw new Error('Teléfono no válido para el enlace.')
  return d
}

function usuarioParaUrl(usuario: string): string {
  const u = String(usuario ?? '').replace(/^@/, '')
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u)) throw new Error('Usuario de Telegram no válido para el enlace.')
  return u
}

/* ───────────────────────── WhatsApp ───────────────────────── */

/** whatsapp://send?phone=573001234567&text=... (WhatsApp Desktop) */
export function urlWhatsAppEscritorio(e164: string, mensaje?: string): string {
  let url = `whatsapp://send?phone=${telefonoParaUrl(e164)}`
  if (mensaje) url += `&text=${encodeURIComponent(texto(mensaje))}`
  return url
}

/** https://web.whatsapp.com/send?phone=...&text=... (WhatsApp Web en el navegador) */
export function urlWhatsAppWeb(e164: string, mensaje?: string): string {
  let url = `https://web.whatsapp.com/send?phone=${telefonoParaUrl(e164)}`
  if (mensaje) url += `&text=${encodeURIComponent(texto(mensaje))}`
  return url
}

/* ───────────────────────── Telegram ───────────────────────── */

/** tg://resolve?domain=<usuario> o tg://resolve?phone=<número sin +> (Telegram Desktop) */
export function urlTelegramEscritorio(destino: { usuario?: string; telefono?: string }): string {
  if (destino.usuario) return `tg://resolve?domain=${usuarioParaUrl(destino.usuario)}`
  if (destino.telefono) return `tg://resolve?phone=${telefonoParaUrl(destino.telefono)}`
  throw new Error('Falta el usuario o el teléfono de Telegram.')
}

/** https://t.me/<usuario> o https://t.me/+<número> (navegador; abre Telegram Web o la app) */
export function urlTelegramWeb(destino: { usuario?: string; telefono?: string }): string {
  if (destino.usuario) return `https://t.me/${usuarioParaUrl(destino.usuario)}`
  if (destino.telefono) return `https://t.me/+${telefonoParaUrl(destino.telefono)}`
  throw new Error('Falta el usuario o el teléfono de Telegram.')
}
