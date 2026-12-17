/**
 * Memoria a largo plazo (hechos sobre el usuario) y conversaciones persistidas.
 *
 * - memoria.json: lista de recuerdos. Búsqueda léxica BM25 simplificada con normalización de acentos,
 *   stopwords en español y bonus por recencia y por uso.
 * - conversaciones/: un archivo JSON por conversación + indice.json con los resúmenes (para listar
 *   rápido sin leer todos los mensajes).
 *
 * Todas las escrituras son atómicas y se agrupan con un pequeño retardo (debounce). Al salir del proceso
 * se vuelca lo pendiente de forma síncrona.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMessage, MemoryItem } from '@shared/types'
import type { ConversationStore, MemoryStore } from '../contratos'
import { crearDebounce, escribirJsonAtomico, leerJson } from './persistencia'
import { normalizar, tokenizar } from './texto'

export { normalizar, tokenizar } from './texto'

/* ───────────────────────── Límites ───────────────────────── */

export const LIMITES_MEMORIA = {
  maxRecuerdos: 2000,
  maxTextoRecuerdo: 1000,
  maxEtiquetas: 10,
  maxConversaciones: 500,
  maxMensajesPorConversacion: 1000,
  maxContenidoMensaje: 100_000
} as const

const RETARDO_GUARDADO_MS = 400
const ID_VALIDO = /^[A-Za-z0-9_-]{1,80}$/

/** Callbacks de volcado pendientes al cerrar el proceso */
const volcadosAlSalir = new Set<() => void>()
let salidaRegistrada = false
function alSalir(fn: () => void): void {
  volcadosAlSalir.add(fn)
  if (salidaRegistrada) return
  salidaRegistrada = true
  process.once('exit', () => {
    for (const f of volcadosAlSalir) {
      try {
        f()
      } catch {
        /* nada más que hacer al salir */
      }
    }
  })
}

/* ───────────────────────── Memoria ───────────────────────── */

export interface MemoryStoreImpl extends MemoryStore {
  /** guarda inmediatamente lo pendiente */
  flush(): void
}

interface ArchivoMemoria {
  version: 1
  items: MemoryItem[]
}

/** Parámetros BM25 clásicos */
const K1 = 1.2
const B = 0.75

/**
 * Puntúa documentos frente a una consulta con BM25 simplificado.
 * Devuelve una puntuación por documento (0 si no comparte ningún término).
 */
export function puntuarBm25(consulta: string[], documentos: string[][]): number[] {
  const n = documentos.length
  if (n === 0 || consulta.length === 0) return documentos.map(() => 0)
  const longMedia = documentos.reduce((s, d) => s + d.length, 0) / n || 1
  const df = new Map<string, number>()
  for (const doc of documentos) for (const t of new Set(doc)) df.set(t, (df.get(t) ?? 0) + 1)
  const terminos = [...new Set(consulta)]
  return documentos.map((doc) => {
    if (doc.length === 0) return 0
    const tf = new Map<string, number>()
    for (const t of doc) tf.set(t, (tf.get(t) ?? 0) + 1)
    let score = 0
    for (const t of terminos) {
      const f = tf.get(t)
      if (!f) continue
      const nt = df.get(t) ?? 0
      const idf = Math.log(1 + (n - nt + 0.5) / (nt + 0.5))
      score += (idf * (f * (K1 + 1))) / (f + K1 * (1 - B + (B * doc.length) / longMedia))
    }
    return score
  })
}

function limpiarEtiquetas(tags: unknown): string[] {
  if (!Array.isArray(tags)) return []
  const out: string[] = []
  for (const t of tags) {
    if (typeof t !== 'string') continue
    const v = t.trim().slice(0, 40)
    if (v && !out.includes(v)) out.push(v)
    if (out.length >= LIMITES_MEMORIA.maxEtiquetas) break
  }
  return out
}

function itemValido(x: unknown): x is MemoryItem {
  const i = x as MemoryItem
  return Boolean(i) && typeof i.id === 'string' && typeof i.text === 'string' && typeof i.createdAt === 'number'
}

export function createMemoryStore(dataDir: string, opciones: { ahora?: () => number } = {}): MemoryStoreImpl {
  const ahora = opciones.ahora ?? Date.now
  mkdirSync(dataDir, { recursive: true })
  const archivo = join(dataDir, 'memoria.json')
  const leido = leerJson<Partial<ArchivoMemoria> | MemoryItem[]>(archivo, { version: 1, items: [] })
  const crudos = Array.isArray(leido) ? leido : (leido.items ?? [])
  let items: MemoryItem[] = crudos.filter(itemValido).map((i) => ({
    id: i.id,
    text: i.text.slice(0, LIMITES_MEMORIA.maxTextoRecuerdo),
    tags: limpiarEtiquetas(i.tags),
    createdAt: i.createdAt,
    hits: Number.isFinite(i.hits) ? i.hits : 0
  }))

  const guardar = crearDebounce(() => escribirJsonAtomico(archivo, { version: 1, items } satisfies ArchivoMemoria), RETARDO_GUARDADO_MS)
  alSalir(() => guardar.ejecutarYa())
  let pendiente = false
  const marcar = (): void => {
    pendiente = true
    guardar.programar()
  }

  /** Si hay demasiados, se descartan los menos útiles (pocos usos y más antiguos). */
  const recortar = (): void => {
    if (items.length <= LIMITES_MEMORIA.maxRecuerdos) return
    const ordenados = [...items].sort((a, b) => a.hits - b.hits || a.createdAt - b.createdAt)
    const sobran = new Set(ordenados.slice(0, items.length - LIMITES_MEMORIA.maxRecuerdos).map((i) => i.id))
    items = items.filter((i) => !sobran.has(i.id))
  }

  return {
    list: () => [...items].sort((a, b) => b.createdAt - a.createdAt),
    add(text, tags) {
      const limpio = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITES_MEMORIA.maxTextoRecuerdo)
      if (!limpio) throw new Error('El recuerdo está vacío.')
      // evita duplicados: si ya existe el mismo hecho, se refresca
      const norm = normalizar(limpio)
      const existente = items.find((i) => normalizar(i.text) === norm)
      if (existente) {
        existente.createdAt = ahora()
        existente.tags = limpiarEtiquetas([...existente.tags, ...(tags ?? [])])
        marcar()
        return { ...existente }
      }
      const item: MemoryItem = { id: randomUUID(), text: limpio, tags: limpiarEtiquetas(tags), createdAt: ahora(), hits: 0 }
      items.push(item)
      recortar()
      marcar()
      return { ...item }
    },
    remove(id) {
      const antes = items.length
      items = items.filter((i) => i.id !== id)
      if (items.length !== antes) marcar()
    },
    clear() {
      items = []
      marcar()
    },
    relevant(query, k = 5) {
      const consulta = tokenizar(String(query ?? ''))
      if (consulta.length === 0 || items.length === 0) return []
      const docs = items.map((i) => tokenizar(`${i.text} ${i.tags.join(' ')}`))
      const base = puntuarBm25(consulta, docs)
      const t = ahora()
      const puntuados = items
        .map((item, idx) => {
          const s = base[idx] ?? 0
          if (s <= 0) return { item, score: 0 }
          const dias = Math.max(0, (t - item.createdAt) / 86_400_000)
          const recencia = 0.25 * Math.exp(-dias / 30) // hasta +25 % para lo reciente
          const uso = 0.05 * Math.log1p(item.hits) // los recuerdos útiles suben un poco
          return { item, score: s * (1 + recencia + uso) }
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.max(1, Math.min(50, Math.floor(k))))
      for (const { item } of puntuados) item.hits += 1
      if (puntuados.length) marcar()
      return puntuados.map(({ item }) => ({ ...item, tags: [...item.tags] }))
    },
    flush() {
      if (pendiente) guardar.ejecutarYa()
      pendiente = false
    }
  }
}

/* ───────────────────────── Conversaciones ───────────────────────── */

export interface ResumenConversacion {
  id: string
  title: string
  createdAt: number
  updatedAt: number
}

interface ConversacionCompleta extends ResumenConversacion {
  messages: ChatMessage[]
  /** true si el título lo puso el usuario o el cerebro (no se autogenera) */
  tituloFijo?: boolean
}

export interface ConversationStoreImpl extends ConversationStore {
  flush(): void
  /** permite al cerebro renombrar una conversación */
  rename(id: string, title: string): void
}

const TITULO_POR_DEFECTO = 'Nueva conversación'

function tituloDesde(texto: string): string {
  const limpio = texto.replace(/\s+/g, ' ').trim()
  if (!limpio) return TITULO_POR_DEFECTO
  return limpio.length > 60 ? `${limpio.slice(0, 57).trimEnd()}…` : limpio
}

function mensajeValido(m: unknown): m is ChatMessage {
  const x = m as ChatMessage
  return Boolean(x) && typeof x.id === 'string' && typeof x.role === 'string' && typeof x.content === 'string'
}

export function createConversationStore(dataDir: string): ConversationStoreImpl {
  const carpeta = join(dataDir, 'conversaciones')
  mkdirSync(carpeta, { recursive: true })
  const archivoIndice = join(carpeta, 'indice.json')
  const rutaDe = (id: string): string => join(carpeta, `${id}.json`)

  let indice = new Map<string, ResumenConversacion>()
  const cache = new Map<string, ConversacionCompleta>()
  const sucias = new Set<string>()
  const borradas = new Set<string>()
  let indiceSucio = false

  // Carga del índice; si falta o está dañado se reconstruye a partir de los archivos.
  const leido = leerJson<{ version?: number; items?: ResumenConversacion[] } | null>(archivoIndice, null)
  if (leido && Array.isArray(leido.items)) {
    for (const r of leido.items) if (r && ID_VALIDO.test(r.id) && existsSync(rutaDe(r.id))) indice.set(r.id, r)
  } else {
    for (const f of safeReaddir(carpeta)) {
      if (!f.endsWith('.json') || f === 'indice.json') continue
      const id = f.slice(0, -5)
      if (!ID_VALIDO.test(id)) continue
      const c = leerJson<ConversacionCompleta | null>(rutaDe(id), null)
      if (c && typeof c.createdAt === 'number')
        indice.set(id, { id, title: String(c.title ?? TITULO_POR_DEFECTO), createdAt: c.createdAt, updatedAt: c.updatedAt ?? c.createdAt })
    }
    indiceSucio = indice.size > 0
  }

  const volcar = (): void => {
    for (const id of borradas) {
      try {
        rmSync(rutaDe(id), { force: true })
      } catch (e) {
        console.warn('[zenpas] no se pudo borrar la conversación', id, e)
      }
    }
    borradas.clear()
    for (const id of sucias) {
      const c = cache.get(id)
      if (c) escribirJsonAtomico(rutaDe(id), c)
    }
    sucias.clear()
    if (indiceSucio) {
      escribirJsonAtomico(archivoIndice, { version: 1, items: [...indice.values()] })
      indiceSucio = false
    }
  }
  const guardar = crearDebounce(volcar, RETARDO_GUARDADO_MS)
  alSalir(() => guardar.ejecutarYa())
  if (indiceSucio) guardar.programar()

  const cargar = (id: string): ConversacionCompleta | null => {
    if (!ID_VALIDO.test(id) || !indice.has(id)) return null
    const enCache = cache.get(id)
    if (enCache) return enCache
    const r = indice.get(id)!
    const c = leerJson<ConversacionCompleta | null>(rutaDe(id), null)
    const conv: ConversacionCompleta = {
      id,
      title: r.title,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      messages: Array.isArray(c?.messages) ? c!.messages.filter(mensajeValido) : [],
      tituloFijo: c?.tituloFijo
    }
    cache.set(id, conv)
    // la caché no crece sin límite: se sueltan las conversaciones guardadas más antiguas
    if (cache.size > 30) {
      for (const k of cache.keys()) {
        if (cache.size <= 30) break
        if (!sucias.has(k) && k !== id) cache.delete(k)
      }
    }
    return conv
  }

  const tocar = (c: ConversacionCompleta): void => {
    indice.set(c.id, { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt })
    sucias.add(c.id)
    indiceSucio = true
    guardar.programar()
  }

  const crear = (id: string, title?: string): ConversacionCompleta => {
    const t = Date.now()
    const fijo = Boolean(title?.trim())
    const c: ConversacionCompleta = { id, title: fijo ? tituloDesde(title!) : TITULO_POR_DEFECTO, createdAt: t, updatedAt: t, messages: [], tituloFijo: fijo }
    borradas.delete(id)
    cache.set(id, c)
    tocar(c)
    // se eliminan las más antiguas si se supera el límite
    if (indice.size > LIMITES_MEMORIA.maxConversaciones) {
      const viejas = [...indice.values()].sort((a, b) => a.updatedAt - b.updatedAt)
      for (const v of viejas.slice(0, indice.size - LIMITES_MEMORIA.maxConversaciones)) eliminar(v.id)
    }
    return c
  }

  const eliminar = (id: string): void => {
    if (!indice.has(id)) return
    indice.delete(id)
    cache.delete(id)
    sucias.delete(id)
    borradas.add(id)
    indiceSucio = true
    guardar.programar()
  }

  return {
    list: () => [...indice.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((r) => ({ ...r })),
    get(id) {
      const c = cargar(String(id ?? ''))
      if (!c) return null
      return { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messages: c.messages.map((m) => ({ ...m })) }
    },
    create(title) {
      return crear(randomUUID(), title).id
    },
    append(id, msg) {
      if (!ID_VALIDO.test(String(id ?? ''))) throw new Error('Identificador de conversación no válido.')
      if (!mensajeValido(msg)) throw new Error('Mensaje no válido.')
      // si el cerebro usa un id que aún no existe, se crea la conversación en lugar de perder el mensaje
      const c = cargar(id) ?? crear(id)
      const m: ChatMessage = {
        ...msg,
        content: msg.content.length > LIMITES_MEMORIA.maxContenidoMensaje ? msg.content.slice(0, LIMITES_MEMORIA.maxContenidoMensaje) + '…' : msg.content,
        createdAt: typeof msg.createdAt === 'number' ? msg.createdAt : Date.now()
      }
      c.messages.push(m)
      if (c.messages.length > LIMITES_MEMORIA.maxMensajesPorConversacion)
        c.messages.splice(0, c.messages.length - LIMITES_MEMORIA.maxMensajesPorConversacion)
      if (!c.tituloFijo && c.title === TITULO_POR_DEFECTO && m.role === 'user' && m.content.trim()) c.title = tituloDesde(m.content)
      c.updatedAt = Math.max(Date.now(), c.updatedAt)
      tocar(c)
    },
    remove(id) {
      eliminar(String(id ?? ''))
    },
    rename(id, title) {
      const c = cargar(id)
      if (!c) return
      c.title = tituloDesde(title)
      c.tituloFijo = true
      tocar(c)
    },
    flush() {
      guardar.ejecutarYa()
    }
  }
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}
