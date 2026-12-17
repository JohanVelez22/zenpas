/**
 * Agenda de contactos de Zenpas (para WhatsApp y Telegram).
 *
 * - Persistencia JSON atómica en <dataDir>/contactos.json.
 * - Teléfonos normalizados a E.164 con el país por defecto de los ajustes.
 * - Búsqueda difusa pensada para la voz: ignora acentos y mayúsculas ("mamá" = "mama"), artículos y
 *   posesivos ("mi jefe" = "jefe"), sinónimos familiares ("mami" = "mamá") y pequeños errores de
 *   transcripción ("Jonh" ≈ "John"). Si dos contactos encajan casi igual, lo indica como ambiguo.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Contact, MessagingApp } from '@shared/types'
import { normalizar } from '../memoria/texto'
import { escribirJsonAtomico, leerJson } from '../memoria/persistencia'
import { digitosTelefono, intentarNormalizarTelefono, normalizarTelefono, pareceTelefono } from './telefono'

export type ContactoNuevo = Omit<Contact, 'id' | 'aliases'> & { id?: string; aliases?: string[] }

export interface CandidatoContacto {
  contacto: Contact
  /** 0..100 */
  puntuacion: number
  /** nombre o alias que produjo la coincidencia */
  coincidencia: string
}

export interface ResultadoBusquedaContacto {
  /** mejor contacto si supera el umbral de confianza */
  mejor: Contact | null
  /** otros candidatos razonables (sin el mejor), de más a menos probable */
  alternativas: Contact[]
  /** true si hay varios contactos casi igual de probables: hay que preguntar al usuario */
  ambiguo: boolean
  candidatos: CandidatoContacto[]
}

export interface ContactStore {
  list(): Contact[]
  get(id: string): Contact | null
  /** crea o actualiza (si trae un id existente). Lanza Error con mensaje en español si no es válido. */
  save(c: ContactoNuevo, defaultCountryCode?: string): Contact
  remove(id: string): void
  buscar(nombreOAlias: string, defaultCountryCode?: string): ResultadoBusquedaContacto
}

/* ───────────────────────── Validación ───────────────────────── */

const MAX_CONTACTOS = 5000
const MAX_ALIAS = 20
const APPS: MessagingApp[] = ['whatsapp', 'telegram']

/** Usuario de Telegram: quita @ y prefijos t.me; valida 4-32 caracteres [A-Za-z0-9_] empezando por letra. */
export function normalizarUsuarioTelegram(entrada: string): string {
  let u = String(entrada ?? '').trim()
  u = u.replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me|telegram\.dog)\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '')
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u) || /__/.test(u) || u.endsWith('_'))
    throw new Error(`«${String(entrada).slice(0, 40)}» no es un usuario de Telegram válido (4 a 32 letras, números o _; empieza por letra).`)
  return u
}

function textoCorto(v: unknown, max: number): string {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function limpiarAlias(aliases: unknown, nombre: string): string[] {
  const lista = Array.isArray(aliases) ? aliases : typeof aliases === 'string' ? aliases.split(/[,;]/) : []
  const vistos = new Set<string>([normalizar(nombre)])
  const salida: string[] = []
  for (const a of lista) {
    const t = textoCorto(a, 60)
    const n = normalizar(t)
    if (!n || vistos.has(n)) continue
    vistos.add(n)
    salida.push(t)
    if (salida.length >= MAX_ALIAS) break
  }
  return salida
}

/** Valida y normaliza un contacto. Lanza Error con mensaje claro. */
export function validarContacto(c: ContactoNuevo, defaultCountryCode?: string, id?: string): Contact {
  const name = textoCorto(c?.name, 100)
  if (!name || !normalizar(name)) throw new Error('El contacto necesita un nombre.')
  const contacto: Contact = { id: id ?? randomUUID(), name, aliases: limpiarAlias(c.aliases, name) }
  const tel = typeof c.phone === 'string' ? c.phone.trim() : ''
  if (tel) contacto.phone = normalizarTelefono(tel, defaultCountryCode)
  const tg = typeof c.telegramUser === 'string' ? c.telegramUser.trim() : ''
  if (tg) contacto.telegramUser = normalizarUsuarioTelegram(tg)
  if (c.preferredApp !== undefined && c.preferredApp !== null) {
    if (!APPS.includes(c.preferredApp)) throw new Error('La app preferida debe ser whatsapp o telegram.')
    contacto.preferredApp = c.preferredApp
  }
  return contacto
}

/* ───────────────────────── Búsqueda difusa ───────────────────────── */

/** Palabras que no identifican a nadie: "mi jefe" → "jefe", "a la tía Rosa" → "tia rosa" */
const RELLENO = new Set(['mi', 'mis', 'el', 'la', 'los', 'las', 'a', 'al', 'de', 'del', 'para', 'con', 'mio', 'mia', 'querido', 'querida', 'senor', 'senora', 'sr', 'sra', 'don', 'dona'])

/** Sinónimos familiares frecuentes al hablar */
const SINONIMOS: Record<string, string> = {
  mami: 'mama', mamita: 'mama', madre: 'mama', ma: 'mama', mom: 'mama',
  papi: 'papa', papito: 'papa', padre: 'papa', pa: 'papa', dad: 'papa',
  abuelita: 'abuela', abue: 'abuela', yaya: 'abuela', abuelito: 'abuelo',
  hermanita: 'hermana', manita: 'hermana', hermanito: 'hermano', manito: 'hermano',
  tita: 'tia', tito: 'tio',
  marido: 'esposo'
}

/** Tokens canónicos de un nombre o consulta (sin acentos, sin relleno, con sinónimos) */
export function tokensNombre(texto: string): string[] {
  const t = normalizar(texto)
    .split(' ')
    .filter(Boolean)
  const utiles = t.filter((p) => !RELLENO.has(p))
  return (utiles.length ? utiles : t).map((p) => SINONIMOS[p] ?? p)
}

/** Distancia de Levenshtein (acotada; textos cortos) */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let previo = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const actual = [i]
    for (let j = 1; j <= b.length; j++) {
      actual[j] = Math.min(previo[j]! + 1, actual[j - 1]! + 1, previo[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previo = actual
  }
  return previo[b.length]!
}

function similitud(a: string, b: string): number {
  const max = Math.max(a.length, b.length)
  return max ? 1 - levenshtein(a, b) / max : 1
}

/** Puntuación 0..100 de una consulta frente a un nombre o alias */
export function puntuarNombre(consulta: string, nombre: string): number {
  const q = tokensNombre(consulta)
  const n = tokensNombre(nombre)
  if (!q.length || !n.length) return 0
  const qj = q.join(' ')
  const nj = n.join(' ')
  if (qj === nj) return 100
  const setQ = new Set(q)
  const setN = new Set(n)
  if (setQ.size === setN.size && [...setQ].every((t) => setN.has(t))) return 96
  // todas las palabras pedidas están (completas) en el nombre: "juan" → "Juan Pérez"
  if (q.every((t) => setN.has(t))) return 88 - Math.min(10, (n.length - q.length) * 4)
  // todas son prefijo de alguna palabra del nombre: "ale" → "Alejandra"
  if (q.every((t) => t.length >= 3 && n.some((w) => w.startsWith(t)))) return 74 - Math.min(10, (n.length - q.length) * 3)
  // similitud por palabras (errores de transcripción)
  let suma = 0
  for (const t of q) suma += Math.max(...n.map((w) => similitud(t, w)))
  const media = suma / q.length
  const global = similitud(qj, nj)
  const mejor = Math.max(media, global)
  if (mejor >= 0.75) return Math.round(45 + mejor * 25) // 64..70
  // el nombre está contenido en la consulta: "Juan el del trabajo" → "Juan"
  if (n.every((t) => setQ.has(t))) return 62
  return mejor >= 0.6 ? Math.round(mejor * 50) : 0
}

/** Umbral para dar por buena una coincidencia */
export const UMBRAL_CONTACTO = 60
/** Diferencia mínima con el segundo para no considerar ambigua la búsqueda */
const MARGEN_AMBIGUEDAD = 8

export function buscarEnContactos(contactos: Contact[], consulta: string, defaultCountryCode?: string): ResultadoBusquedaContacto {
  const vacio: ResultadoBusquedaContacto = { mejor: null, alternativas: [], ambiguo: false, candidatos: [] }
  const texto = String(consulta ?? '').trim()
  if (!texto) return vacio

  // búsqueda por teléfono
  if (pareceTelefono(texto)) {
    const e164 = intentarNormalizarTelefono(texto, defaultCountryCode)
    const d = e164 ? digitosTelefono(e164) : texto.replace(/\D/g, '')
    const hallados = contactos.filter((c) => c.phone && (digitosTelefono(c.phone) === d || (d.length >= 7 && digitosTelefono(c.phone).endsWith(d))))
    const candidatos = hallados.map((c) => ({ contacto: c, puntuacion: 100, coincidencia: c.phone! }))
    return { mejor: hallados[0] ?? null, alternativas: hallados.slice(1), ambiguo: hallados.length > 1, candidatos }
  }

  const usuarioTg = /^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(texto) ? texto.slice(1).toLowerCase() : null
  const candidatos: CandidatoContacto[] = []
  for (const c of contactos) {
    let mejor: CandidatoContacto = { contacto: c, puntuacion: 0, coincidencia: c.name }
    if (usuarioTg && c.telegramUser?.toLowerCase() === usuarioTg) mejor = { contacto: c, puntuacion: 100, coincidencia: '@' + c.telegramUser }
    for (const etiqueta of [c.name, ...c.aliases, ...(c.telegramUser ? [c.telegramUser] : [])]) {
      const p = puntuarNombre(texto, etiqueta)
      if (p > mejor.puntuacion) mejor = { contacto: c, puntuacion: p, coincidencia: etiqueta }
    }
    if (mejor.puntuacion >= 40) candidatos.push(mejor)
  }
  candidatos.sort((a, b) => b.puntuacion - a.puntuacion || a.contacto.name.localeCompare(b.contacto.name, 'es'))

  const primero = candidatos[0]
  if (!primero || primero.puntuacion < UMBRAL_CONTACTO) {
    return { mejor: null, alternativas: candidatos.slice(0, 5).map((c) => c.contacto), ambiguo: false, candidatos: candidatos.slice(0, 5) }
  }
  const segundo = candidatos[1]
  const ambiguo = Boolean(segundo && segundo.puntuacion >= UMBRAL_CONTACTO && primero.puntuacion - segundo.puntuacion < MARGEN_AMBIGUEDAD)
  const alternativas = candidatos
    .slice(1)
    .filter((c) => c.puntuacion >= UMBRAL_CONTACTO - 10)
    .slice(0, 5)
    .map((c) => c.contacto)
  return { mejor: primero.contacto, alternativas, ambiguo, candidatos: candidatos.slice(0, 6) }
}

/* ───────────────────────── Almacén ───────────────────────── */

function cargar(archivo: string): Contact[] {
  const datos = leerJson<unknown>(archivo, [])
  const lista = Array.isArray(datos) ? datos : Array.isArray((datos as { contactos?: unknown })?.contactos) ? (datos as { contactos: unknown[] }).contactos : []
  const salida: Contact[] = []
  const ids = new Set<string>()
  for (const bruto of lista) {
    if (!bruto || typeof bruto !== 'object') continue
    const c = bruto as Partial<Contact>
    try {
      // se revalida pero sin rechazar teléfonos guardados que ya estaban en E.164
      const id = typeof c.id === 'string' && c.id && !ids.has(c.id) ? c.id : randomUUID()
      const v = validarContacto(c as ContactoNuevo, undefined, id)
      ids.add(v.id)
      salida.push(v)
    } catch (e) {
      console.warn('[zenpas] contacto inválido ignorado', (e as Error).message)
    }
  }
  return salida
}

export function createContactStore(dataDir: string): ContactStore {
  const archivo = join(dataDir, 'contactos.json')
  let contactos: Contact[] = cargar(archivo)

  const guardar = (): void => escribirJsonAtomico(archivo, { version: 1, contactos })
  const ordenados = (): Contact[] => [...contactos].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })).map((c) => ({ ...c, aliases: [...c.aliases] }))

  return {
    list: ordenados,
    get(id) {
      const c = contactos.find((x) => x.id === id)
      return c ? { ...c, aliases: [...c.aliases] } : null
    },
    save(c, defaultCountryCode) {
      const idPedido = typeof c?.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 100) : undefined
      const existente = idPedido ? contactos.findIndex((x) => x.id === idPedido) : -1
      if (existente < 0 && contactos.length >= MAX_CONTACTOS) throw new Error(`Se alcanzó el máximo de ${MAX_CONTACTOS} contactos.`)
      const nuevo = validarContacto(c, defaultCountryCode, idPedido)
      const siguiente = [...contactos]
      if (existente >= 0) siguiente[existente] = nuevo
      else siguiente.push(nuevo)
      const anterior = contactos
      contactos = siguiente
      try {
        guardar()
      } catch (e) {
        contactos = anterior
        throw new Error(`No pude guardar el contacto: ${(e as Error).message}`)
      }
      return { ...nuevo, aliases: [...nuevo.aliases] }
    },
    remove(id) {
      const siguiente = contactos.filter((c) => c.id !== id)
      if (siguiente.length === contactos.length) return
      const anterior = contactos
      contactos = siguiente
      try {
        guardar()
      } catch (e) {
        contactos = anterior
        throw new Error(`No pude borrar el contacto: ${(e as Error).message}`)
      }
    },
    buscar(consulta, defaultCountryCode) {
      return buscarEnContactos(contactos, consulta, defaultCountryCode)
    }
  }
}
