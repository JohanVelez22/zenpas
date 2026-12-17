/**
 * Utilidades MIME: base64url de Gmail, encoded-words (RFC 2047), construcción de mensajes RFC 5322
 * para enviar por la API de Gmail y conversión de HTML a texto plano limpio.
 */
import { ErrorCuenta } from './tipos'

/* ───────────────────────── base64url ───────────────────────── */

export function decodificarBase64Url(s: string): Buffer {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '')
  return Buffer.from(b64 + '='.repeat((4 - (b64.length % 4)) % 4), 'base64')
}

export function codificarBase64Url(datos: string | Buffer): string {
  return Buffer.from(datos).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Decodifica bytes según el charset del MIME (UTF-8 si no se conoce). */
export function decodificarTexto(buf: Buffer, charset?: string): string {
  const cs = (charset ?? 'utf-8').trim().replace(/^["']|["']$/g, '').toLowerCase() || 'utf-8'
  try {
    return new TextDecoder(cs).decode(buf)
  } catch {
    return new TextDecoder('utf-8').decode(buf)
  }
}

/* ───────────────────────── Encabezados ───────────────────────── */

/** Quita saltos de línea y caracteres de control: impide inyectar encabezados. */
export function limpiarEncabezado(v: string): string {
  // eslint-disable-next-line no-control-regex
  return String(v ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/**
 * Codifica un texto de encabezado como encoded-words UTF-8 en base64 (RFC 2047) si no es ASCII.
 * Cada palabra mide como máximo 75 caracteres y nunca parte un carácter multibyte.
 */
export function codificarEncabezado(texto: string): string {
  const t = limpiarEncabezado(texto)
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(t)) return t
  const palabras: string[] = []
  let trozo = ''
  for (const ch of t) {
    // 45 bytes → 60 caracteres en base64 → 72 con «=?UTF-8?B?» y «?=»
    if (Buffer.byteLength(trozo + ch, 'utf8') > 45) {
      palabras.push(trozo)
      trozo = ''
    }
    trozo += ch
  }
  if (trozo) palabras.push(trozo)
  return palabras.map((p) => `=?UTF-8?B?${Buffer.from(p, 'utf8').toString('base64')}?=`).join('\r\n ')
}

export interface Direccion {
  nombre?: string
  email: string
}

const RE_EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/

export function esEmailValido(e: string): boolean {
  return RE_EMAIL.test(e) && e.length <= 254
}

/** «Ana <ana@x.com>, b@y.com; …» o un arreglo → lista validada de direcciones. */
export function parsearDirecciones(entrada: unknown, max = 20): Direccion[] {
  const partes: string[] = Array.isArray(entrada) ? entrada.map(String) : typeof entrada === 'string' ? [entrada] : []
  const trozos = partes.flatMap((p) => p.split(/[;,](?=(?:[^"]*"[^"]*")*[^"]*$)/)).map((s) => limpiarEncabezado(s)).filter(Boolean)
  const res: Direccion[] = []
  for (const t of trozos) {
    const m = /^(.*?)<([^<>]+)>$/.exec(t)
    const email = (m ? m[2] : t).trim().replace(/^mailto:/i, '')
    const nombre = m ? m[1].trim().replace(/^"|"$/g, '').trim() : undefined
    if (!esEmailValido(email)) throw new ErrorCuenta(`«${t.slice(0, 80)}» no es una dirección de correo válida. Pide al usuario la dirección exacta.`)
    if (!res.some((d) => d.email.toLowerCase() === email.toLowerCase())) res.push(nombre ? { nombre, email } : { email })
  }
  if (res.length > max) throw new ErrorCuenta(`Demasiados destinatarios (máximo ${max}).`)
  return res
}

export function formatearDireccion(d: Direccion): string {
  if (!d.nombre) return d.email
  // eslint-disable-next-line no-control-regex
  const nombre = /^[\x20-\x7e]*$/.test(d.nombre) ? `"${d.nombre.replace(/["\\]/g, '')}"` : codificarEncabezado(d.nombre)
  return `${nombre} <${d.email}>`
}

/** Texto legible de una dirección para mostrar al usuario. */
export function mostrarDireccion(d: Direccion): string {
  return d.nombre ? `${d.nombre} <${d.email}>` : d.email
}

/* ───────────────────────── Mensaje RFC 5322 ───────────────────────── */

export interface MensajeSaliente {
  de: Direccion
  para: Direccion[]
  cc?: Direccion[]
  asunto: string
  cuerpo: string
  inReplyTo?: string
  references?: string
  fecha?: Date
}

const DIAS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Fecha RFC 5322 con la zona horaria local («Mon, 7 Dec 2026 09:30:00 -0500»). */
export function fechaRfc2822(d: Date): string {
  const off = -d.getTimezoneOffset()
  const signo = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  const dd = (n: number): string => String(n).padStart(2, '0')
  return `${DIAS[d.getDay()]}, ${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()} ${dd(d.getHours())}:${dd(d.getMinutes())}:${dd(d.getSeconds())} ${signo}${dd(Math.floor(abs / 60))}${dd(abs % 60)}`
}

/** Construye un correo de texto plano UTF-8 listo para la API de Gmail (campo raw, en base64url). */
export function construirMensaje(m: MensajeSaliente): string {
  if (!m.para.length) throw new ErrorCuenta('Falta el destinatario del correo.')
  const ids = (v?: string): string[] => limpiarEncabezado(v ?? '').match(/<[^<>\s]+@?[^<>\s]*>/g) ?? []
  const h: string[] = [
    `From: ${formatearDireccion(m.de)}`,
    `To: ${m.para.map(formatearDireccion).join(', ')}`,
    ...(m.cc?.length ? [`Cc: ${m.cc.map(formatearDireccion).join(', ')}`] : []),
    `Subject: ${codificarEncabezado(m.asunto)}`,
    `Date: ${fechaRfc2822(m.fecha ?? new Date())}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64'
  ]
  const irt = ids(m.inReplyTo)[0]
  if (irt) h.push(`In-Reply-To: ${irt}`)
  const refs = [...new Set([...ids(m.references), ...(irt ? [irt] : [])])].slice(-20)
  if (refs.length) h.push(`References: ${refs.join(' ')}`)
  const cuerpo = String(m.cuerpo ?? '').replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n')
  const b64 = Buffer.from(cuerpo, 'utf8').toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')
  return h.join('\r\n') + '\r\n\r\n' + b64 + '\r\n'
}

/** «Re: » sin duplicarlo (Re:, RE:, Fwd: Re: …). */
export function asuntoRespuesta(asunto: string): string {
  const a = limpiarEncabezado(asunto)
  return /^re\s*:/i.test(a) ? a : `Re: ${a || '(sin asunto)'}`
}

/* ───────────────────────── HTML → texto ───────────────────────── */

const ENTIDADES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  iexcl: '¡',
  iquest: '¿',
  laquo: '«',
  raquo: '»',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  zwnj: '',
  zwj: ''
}

export function decodificarEntidades(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    }
    return ENTIDADES[e] ?? ENTIDADES[e.toLowerCase()] ?? m
  })
}

/** Convierte HTML de correo a texto plano legible (sin estilos, scripts, imágenes ni etiquetas). */
export function htmlATexto(html: string): string {
  let s = String(html ?? '')
  s = s.replace(/<!--[\s\S]*?-->/g, '')
  s = s.replace(/<(head|style|script|title|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, '')
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<li\b[^>]*>/gi, '\n• ')
  s = s.replace(/<\/(p|div|tr|h[1-6]|ul|ol|table|blockquote|section|article|header|footer)\s*>/gi, '\n')
  s = s.replace(/<(p|div|tr|h[1-6]|table|blockquote)\b[^>]*>/gi, '\n')
  s = s.replace(/<\/t[dh]\s*>/gi, ' ')
  s = s.replace(/<[^>]+>/g, '')
  return limpiarTexto(decodificarEntidades(s))
}

/** Normaliza saltos, quita caracteres invisibles o de control y espacios sobrantes. */
export function limpiarTexto(t: string): string {
  return (
    String(t ?? '')
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      // espacios de anchura cero y marcas de dirección que a veces esconden texto
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad\u034f]/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

/** Una sola línea (para fragmentos y resúmenes). */
export function unaLinea(t: string, max = 160): string {
  const s = limpiarTexto(t).replace(/\s+/g, ' ')
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s
}

export function recortarTexto(t: string, max: number): { texto: string; recortado: boolean } {
  if (t.length <= max) return { texto: t, recortado: false }
  const corte = t.lastIndexOf('\n', max)
  return { texto: t.slice(0, corte > max * 0.7 ? corte : max).trimEnd(), recortado: true }
}
