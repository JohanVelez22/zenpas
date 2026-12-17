/**
 * Detección inteligente de servidores locales (Ollama y LM Studio) y arranque de `ollama serve`.
 *
 * El usuario puede tener Ollama instalado de forma estándar o empaquetado dentro de otro programa
 * (p. ej. "WolfCore Dev"). Si el servidor no responde, se busca ollama.exe en las rutas típicas de
 * Windows, en el PATH y dentro de carpetas cuyo nombre contenga "WolfCore".
 */
import { etiquetarModelo, marcarRecomendado } from './etiquetasModelos'
import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, win32 } from 'node:path'
import type { ModelInfo } from '@shared/types'
import { extractErrorMessage } from './errores'
import type { FetchLike } from './tipos'
import { defaultFetch } from './tipos'

export const OLLAMA_DEFAULT_ROOT = 'http://127.0.0.1:11434'
export const LMSTUDIO_DEFAULT_BASE = 'http://127.0.0.1:1234/v1'

/** Normaliza OLLAMA_HOST ("0.0.0.0", "127.0.0.1:11500", "http://pc:11434"…) a una URL utilizable. */
export function parseOllamaHost(value: string | undefined): string | null {
  const v = value?.trim()
  if (!v) return null
  let url = /^https?:\/\//i.test(v) ? v : `http://${v}`
  try {
    const u = new URL(url)
    // 0.0.0.0 / :: significan "escuchar en todas"; para conectar usamos el bucle local
    if (u.hostname === '0.0.0.0' || u.hostname === '[::]' || u.hostname === '::') u.hostname = '127.0.0.1'
    if (!u.port) u.port = u.protocol === 'https:' ? '443' : '11434'
    url = `${u.protocol}//${u.host}`
    return url
  } catch {
    return null
  }
}

/**
 * Raíz del servidor Ollama (sin /v1). Prioridad: URL configurada por el usuario si no es la de
 * por defecto, después OLLAMA_HOST, después 127.0.0.1:11434.
 */
export function ollamaRoot(configuredBaseUrl?: string, env: NodeJS.ProcessEnv = process.env): string {
  const configured = configuredBaseUrl?.trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
  const isDefault = !configured || /^https?:\/\/(127\.0\.0\.1|localhost):11434$/i.test(configured)
  if (!isDefault) return configured
  return parseOllamaHost(env['OLLAMA_HOST']) ?? (configured || OLLAMA_DEFAULT_ROOT)
}

async function ping(fetchFn: FetchLike, url: string, timeoutMs: number): Promise<Response | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetchFn(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    return res.ok ? res : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export interface DetectOptions {
  fetch?: FetchLike
  ollamaBaseUrl?: string
  lmstudioBaseUrl?: string
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}

export async function isOllamaUp(opts: DetectOptions = {}): Promise<boolean> {
  const f = opts.fetch ?? defaultFetch
  const root = ollamaRoot(opts.ollamaBaseUrl, opts.env)
  return (await ping(f, `${root}/api/version`, opts.timeoutMs ?? 1500)) !== null
}

export async function isLmStudioUp(opts: DetectOptions = {}): Promise<boolean> {
  const f = opts.fetch ?? defaultFetch
  const base = (opts.lmstudioBaseUrl || LMSTUDIO_DEFAULT_BASE).replace(/\/+$/, '')
  return (await ping(f, `${base}/models`, opts.timeoutMs ?? 1500)) !== null
}

/** Comprueba en paralelo Ollama (:11434) y LM Studio (:1234). */
export async function detectLocalServers(opts: DetectOptions = {}): Promise<{ ollama: boolean; lmstudio: boolean }> {
  const [ollama, lmstudio] = await Promise.all([isOllamaUp(opts), isLmStudioUp(opts)])
  return { ollama, lmstudio }
}

/* ───────────── Modelos de Ollama ───────────── */

interface OllamaTag {
  name: string
  model?: string
  size?: number
  details?: { parameter_size?: string; quantization_level?: string; family?: string; families?: string[] }
}

export function isEmbeddingModel(name: string, families?: string[]): boolean {
  return /embed|bge-|e5-|minilm|rerank/i.test(name) || Boolean(families?.some((f) => /bert/i.test(f)))
}

export function mapOllamaTags(tags: OllamaTag[]): ModelInfo[] {
  return tags.map((t) => {
    const extra = [t.details?.parameter_size, t.details?.quantization_level].filter(Boolean).join(' · ')
    const info: ModelInfo = { id: t.name, name: t.name, free: true }
    if (t.size) info.sizeBytes = t.size
    if (extra) info.description = extra
    if (isEmbeddingModel(t.name, t.details?.families)) info.description = `${info.description ? info.description + ' · ' : ''}embeddings (no conversa)`
    info.etiquetas = etiquetarModelo({ nombre: t.name, familias: t.details?.families, bytes: t.size })
    return info
  })
}

/** nombres de modelo de Ollama válidos (qwen3:8b, library/llama3.1:8b-instruct-q4_K_M…) */
export const NOMBRE_MODELO_OLLAMA = /^[a-z0-9][a-z0-9._\/-]*(:[a-z0-9._-]+)?$/i

/**
 * Descarga un modelo en Ollama (POST /api/pull, NDJSON con el progreso por capa).
 * `onProgreso` recibe bytes descargados y totales sumando todas las capas.
 */
export async function descargarModeloOllama(
  root: string,
  modelo: string,
  onProgreso: (descargados: number, total: number) => void,
  fetchFn: FetchLike = defaultFetch,
  signal?: AbortSignal
): Promise<void> {
  if (!NOMBRE_MODELO_OLLAMA.test(modelo) || modelo.length > 200) throw new Error(`«${modelo}» no es un nombre de modelo válido.`)
  const res = await fetchFn(`${root}/api/pull`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelo, stream: true })
  })
  if (!res.ok || !res.body) {
    const detalle = extractErrorMessage(await res.text().catch(() => ''))
    throw new Error(`Ollama respondió ${res.status} al descargar ${modelo}.${detalle ? ` Detalle: ${detalle}` : ''}`)
  }
  let terminada = false
  const capas = new Map<string, { hecho: number; total: number }>()
  const lector = res.body.getReader()
  const dec = new TextDecoder()
  let resto = ''
  const procesar = (linea: string): void => {
    if (!linea.trim()) return
    let j: { status?: string; digest?: string; total?: number; completed?: number; error?: string }
    try {
      j = JSON.parse(linea)
    } catch {
      return
    }
    if (j.error) throw new Error(`Ollama: ${j.error}`)
    if (j.status === 'success') terminada = true
    if (j.digest && j.total) {
      capas.set(j.digest, { hecho: j.completed ?? 0, total: j.total })
      let hecho = 0
      let total = 0
      for (const c of capas.values()) {
        hecho += c.hecho
        total += c.total
      }
      onProgreso(hecho, total)
    }
  }
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    resto += dec.decode(value, { stream: true })
    const lineas = resto.split('\n')
    resto = lineas.pop() ?? ''
    for (const l of lineas) procesar(l)
  }
  procesar(resto)
  // Ollama acaba siempre con {"status":"success"}: sin él, la descarga se cortó a medias
  if (!terminada) throw new Error(`La descarga de ${modelo} no terminó (se interrumpió la conexión con Ollama). Vuelve a intentarlo.`)
}

/** Capabilities de un modelo (POST /api/show), o undefined si no se pueden leer. */
export async function capacidadesOllama(root: string, modelo: string, fetchFn: FetchLike = defaultFetch): Promise<string[] | undefined> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 4000)
  try {
    const res = await fetchFn(`${root}/api/show`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model: modelo })
    })
    if (!res.ok) return undefined
    const j = (await res.json()) as { capabilities?: unknown }
    return Array.isArray(j.capabilities) ? j.capabilities.map(String) : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Lista los modelos instalados en Ollama (GET /api/tags). Lanza si no responde. */
export async function listOllamaTags(root: string, fetchFn: FetchLike = defaultFetch, signal?: AbortSignal): Promise<OllamaTag[]> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetchFn(`${root}/api/tags`, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`Ollama respondió ${res.status}`)
    const j = (await res.json()) as { models?: OllamaTag[] }
    return Array.isArray(j.models) ? j.models : []
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Elige el primer modelo de chat instalado (descarta los de embeddings). */
/**
 * Modelo para el cerebro cuando el usuario no eligió uno: el recomendado entre los instalados
 * (chat con herramientas, no «coder»; Qwen 3.5 primero) y, si ninguno vale, el primero de chat.
 * Caso real: con qwen2.5-coder y qwen3.5:4b instalados se usaba el coder, que falla 9 de 10 órdenes.
 */
export function pickFirstChatModel(tags: OllamaTag[], vramGB?: number): string | null {
  const chatModels = tags.filter((t) => !isEmbeddingModel(t.name, t.details?.families))
  if (!chatModels.length) return null
  const modelos: ModelInfo[] = chatModels.map((t) => ({
    id: t.name,
    name: t.name,
    sizeBytes: t.size,
    etiquetas: etiquetarModelo({ nombre: t.name, familias: t.details?.families, bytes: t.size })
  }))
  const [primero] = marcarRecomendado(modelos, vramGB)
  return primero?.etiquetas?.includes('recomendado') ? primero.id : chatModels[0]!.name
}

/* ───────────── Búsqueda del ejecutable ───────────── */

export interface FsLike {
  existsSync(p: string): boolean
  readdirSync(p: string, opts: { withFileTypes: true }): { name: string; isDirectory(): boolean; isFile(): boolean }[]
  statSync(p: string): { isFile(): boolean; isDirectory(): boolean }
}

const realFs: FsLike = {
  existsSync,
  readdirSync: (p, o) => readdirSync(p, o),
  statSync: (p) => statSync(p)
}

export interface FindOptions {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  fs?: FsLike
  /** carpetas a recorrer como máximo en la búsqueda de WolfCore (para acotar el tiempo) */
  maxVisited?: number
}

function isFile(fs: FsLike, p: string): boolean {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile()
  } catch {
    return false
  }
}

function safeReaddir(fs: FsLike, p: string): { name: string; isDirectory(): boolean; isFile(): boolean }[] {
  try {
    return fs.readdirSync(p, { withFileTypes: true })
  } catch {
    return []
  }
}

const SKIP_DIRS = /^(windows|\$recycle\.bin|system volume information|programdata|node_modules|\.git|winsxs|temp|cache|caches)$/i

/** BFS acotado: carpetas cuyo nombre contiene `needle` hasta `maxDepth` niveles bajo `root`. */
function findDirsNamed(fs: FsLike, root: string, needle: RegExp, maxDepth: number, budget: { left: number }, pjoin: (...p: string[]) => string): string[] {
  const found: string[] = []
  let level = [root]
  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next: string[] = []
    for (const dir of level) {
      for (const ent of safeReaddir(fs, dir)) {
        if (!ent.isDirectory() || SKIP_DIRS.test(ent.name)) continue
        if (--budget.left <= 0) return found
        const full = pjoin(dir, ent.name)
        if (needle.test(ent.name)) found.push(full)
        else next.push(full)
      }
    }
    level = next
  }
  return found
}

/** BFS acotado de un archivo concreto dentro de `root`. */
function findFile(fs: FsLike, root: string, fileName: string, maxDepth: number, budget: { left: number }, pjoin: (...p: string[]) => string): string | null {
  let level = [root]
  const target = fileName.toLowerCase()
  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next: string[] = []
    for (const dir of level) {
      for (const ent of safeReaddir(fs, dir)) {
        if (--budget.left <= 0) return null
        const full = pjoin(dir, ent.name)
        if (ent.isFile() && ent.name.toLowerCase() === target) return full
        if (ent.isDirectory() && !SKIP_DIRS.test(ent.name)) next.push(full)
      }
    }
    level = next
  }
  return null
}

/**
 * Busca el ejecutable de Ollama. Devuelve la ruta o null.
 * Orden: rutas estándar → PATH → carpetas "WolfCore" (LOCALAPPDATA, APPDATA, Program Files, C:\).
 */
export function findOllamaExecutable(opts: FindOptions = {}): string | null {
  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  const fs = opts.fs ?? realFs
  const isWin = platform === 'win32'
  const exe = isWin ? 'ollama.exe' : 'ollama'
  const wjoin = (...p: string[]): string => (isWin ? win32.join(...p) : join(...p))

  const candidates: string[] = []
  if (isWin) {
    const local = env['LOCALAPPDATA']
    const pf = env['ProgramFiles'] ?? env['PROGRAMFILES']
    const pf86 = env['ProgramFiles(x86)']
    if (local) candidates.push(wjoin(local, 'Programs', 'Ollama', exe))
    if (pf) candidates.push(wjoin(pf, 'Ollama', exe))
    if (pf86) candidates.push(wjoin(pf86, 'Ollama', exe))
  } else {
    candidates.push('/usr/local/bin/ollama', '/usr/bin/ollama', '/opt/homebrew/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama')
  }
  for (const dir of (env['PATH'] ?? env['Path'] ?? '').split(isWin ? ';' : delimiter)) {
    if (dir.trim()) candidates.push(wjoin(dir.trim().replace(/"/g, ''), exe))
  }
  for (const c of candidates) if (isFile(fs, c)) return c

  if (!isWin) return null
  // Ollama empaquetado dentro de WolfCore Dev u otra app similar
  const budget = { left: opts.maxVisited ?? 6000 }
  const roots = [env['LOCALAPPDATA'], env['APPDATA'], env['ProgramFiles'] ?? env['PROGRAMFILES'], env['ProgramFiles(x86)'], env['USERPROFILE'], `${env['SystemDrive'] ?? 'C:'}\\`]
    .filter((r): r is string => Boolean(r))
    .filter((r, i, a) => a.indexOf(r) === i)
  for (const root of roots) {
    const depth = /^[a-z]:\\?$/i.test(root) ? 1 : 2
    for (const dir of findDirsNamed(fs, root, /wolf[\s_-]*core/i, depth, budget, wjoin)) {
      const hit = findFile(fs, dir, exe, 4, { left: 4000 }, wjoin)
      if (hit) return hit
    }
  }
  return null
}

/**
 * Si no está definido OLLAMA_MODELS, intenta encontrar una carpeta de modelos junto al ejecutable
 * (instalaciones empaquetadas suelen traer su propia carpeta "models" con "manifests" y "blobs").
 */
export function guessModelsDir(exePath: string, fs: FsLike = realFs): string | null {
  const tieneModelos = (p: string): boolean => {
    try {
      return fs.existsSync(join(p, 'manifests'))
    } catch {
      return false
    }
  }
  // se sube desde la carpeta del ejecutable (p. ej. WolfCoreDev\bin\ollama\0.40.18) hasta 4 niveles
  let dir = dirname(exePath)
  for (let nivel = 0; nivel <= 4; nivel++) {
    const fijas = [join(dir, 'models'), join(dir, '.ollama', 'models'), join(dir, 'data', 'models'), join(dir, 'ollama', 'models'), join(dir, 'data', 'ollama', 'models')]
    for (const p of fijas) if (tieneModelos(p)) return p
    // instalaciones versionadas: data\ollama\<actual|versión>\models (así lo guarda WolfCore Dev)
    for (const raiz of [join(dir, 'data', 'ollama'), join(dir, 'ollama')]) {
      let hijos: string[] = []
      try {
        hijos = fs.readdirSync(raiz, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
      } catch {
        continue
      }
      hijos.sort((a, b) => (a === 'actual' ? -1 : b === 'actual' ? 1 : b.localeCompare(a)))
      for (const h of hijos) if (tieneModelos(join(raiz, h, 'models'))) return join(raiz, h, 'models')
    }
    const arriba = dirname(dir)
    if (arriba === dir) break
    dir = arriba
  }
  return null
}

/**
 * Carga un modelo en Ollama sin generar nada (petición sin prompt), para que la primera orden no
 * espere los 10-40 s de carga. Devuelve los ms que tardó.
 */
export async function precargarModeloOllama(
  root: string,
  modelo: string,
  fetchFn: FetchLike,
  keepAlive = '30m',
  signal?: AbortSignal,
  numCtx?: number
): Promise<number> {
  const t0 = Date.now()
  const r = await fetchFn(`${root}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // con el mismo num_ctx que usará el chat: si no, Ollama lo carga con 4096 y en la primera orden
    // (que pide 8192) lo vuelve a cargar entero (caso real 0.3.10: 21 s la primera respuesta)
    body: JSON.stringify({ model: modelo, keep_alive: keepAlive, ...(numCtx ? { options: { num_ctx: numCtx } } : {}) }),
    signal: signal ?? AbortSignal.timeout(180_000)
  })
  if (!r.ok) throw new Error(`Ollama respondió ${r.status} al precargar ${modelo}`)
  await r.text().catch(() => '')
  return Date.now() - t0
}

/**
 * Pide a Ollama que descargue de memoria (VRAM) un modelo ya: keep_alive 0. Si no se indica modelo,
 * descarga todos los que tenga cargados (/api/ps).
 */
export async function liberarModeloOllama(root: string, modelo: string, fetchFn: FetchLike): Promise<void> {
  let modelos = modelo ? [modelo] : []
  if (!modelos.length) {
    const r = await fetchFn(`${root}/api/ps`, { signal: AbortSignal.timeout(3000) })
    if (!r.ok) return
    const j = (await r.json()) as { models?: Array<{ name?: string; model?: string }> }
    modelos = (j.models ?? []).map((m) => m.model || m.name || '').filter(Boolean)
  }
  for (const m of modelos) {
    await fetchFn(`${root}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m, keep_alive: 0 }),
      signal: AbortSignal.timeout(5000)
    }).catch(() => undefined)
  }
}

export interface StartOllamaResult {
  ok: boolean
  message: string
  path?: string
}

let startInFlight: Promise<StartOllamaResult> | null = null

/**
 * Arranca `ollama serve` en segundo plano si no está ya en ejecución y espera hasta que responda.
 * Respeta OLLAMA_HOST y OLLAMA_MODELS del entorno.
 */
export function startOllama(opts: { baseUrl?: string; fetch?: FetchLike; waitMs?: number; exePath?: string } = {}): Promise<StartOllamaResult> {
  if (startInFlight) return startInFlight
  startInFlight = (async (): Promise<StartOllamaResult> => {
    const detect = { fetch: opts.fetch, ollamaBaseUrl: opts.baseUrl }
    if (await isOllamaUp(detect)) return { ok: true, message: 'Ollama ya estaba en ejecución.' }
    const exe = opts.exePath ?? findOllamaExecutable()
    if (!exe) {
      return {
        ok: false,
        message: 'No encontré Ollama en este equipo. Instálalo desde https://ollama.com o usa el motor local incluido en Zenpas.'
      }
    }
    const env: NodeJS.ProcessEnv = { ...process.env }
    if (!env['OLLAMA_MODELS']) {
      const models = guessModelsDir(exe)
      if (models) env['OLLAMA_MODELS'] = models
    }
    if (!env['OLLAMA_HOST'] && opts.baseUrl) {
      const root = ollamaRoot(opts.baseUrl, {})
      if (root !== OLLAMA_DEFAULT_ROOT) env['OLLAMA_HOST'] = root
    }
    const logErr = join(tmpdir(), 'zenpas-ollama.err.txt')
    const lanzarDirecto = (): void => {
      // stdout/stderr a un archivo: queda un registro para diagnosticar si no arranca
      let fd: number | 'ignore' = 'ignore'
      try {
        fd = openSync(logErr, 'a')
      } catch {
        /* sin registro */
      }
      const child = spawn(exe, ['serve'], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true, env, cwd: dirname(exe) })
      child.on('error', () => undefined)
      child.unref()
      if (typeof fd === 'number') closeSync(fd)
    }
    try {
      if (process.platform === 'win32') {
        // En Windows se lanza con Start-Process: así Ollama no es hijo de Zenpas y no hereda sus sockets
        // (antes se quedaba con los puertos de Zenpas abiertos, p. ej. el 47820, tras cerrar Zenpas).
        // OJO: powershell.exe con detached:true (sin consola) termina sin ejecutar nada en Windows 11
        // (visto en el PC de Johan): se lanza sin detached; PowerShell sale enseguida y Ollama sigue.
        // Sin -RedirectStandard*: con ellos Start-Process usa CreateProcess heredando handles otra vez.
        const q = (t: string): string => `'${t.replace(/'/g, "''")}'`
        const ps = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Start-Process -FilePath ${q(exe)} -ArgumentList 'serve' -WorkingDirectory ${q(dirname(exe))} -WindowStyle Hidden`
          ],
          { stdio: 'ignore', windowsHide: true, env }
        )
        ps.on('error', () => undefined)
      } else {
        lanzarDirecto()
      }
    } catch (e) {
      return { ok: false, message: `No se pudo iniciar Ollama (${(e as Error).message}).`, path: exe }
    }
    // la primera vez Ollama puede tardar en abrir (antivirus, disco lento): hasta 45 s
    const espera = opts.waitMs ?? 45_000
    const deadline = Date.now() + espera
    // si con PowerShell no ha respondido en un rato, se lanza directamente (plan B)
    const planB = Date.now() + Math.min(12_000, espera / 3)
    let directo = process.platform !== 'win32'
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500))
      if (await isOllamaUp(detect)) return { ok: true, message: `Ollama iniciado desde ${exe}.`, path: exe }
      if (!directo && Date.now() >= planB) {
        directo = true
        console.warn('[zenpas] Ollama no respondió tras lanzarlo con PowerShell: lo lanzo directamente.')
        try {
          lanzarDirecto()
        } catch {
          /* se informa al agotar la espera */
        }
      }
    }
    try {
      const cola = readFileSync(logErr, 'utf8').trim().split(/\r?\n/).slice(-8).join('\n')
      if (cola) console.warn(`[zenpas] Últimas líneas de Ollama (${logErr}):\n${cola}`)
    } catch {
      /* sin registro */
    }
    return { ok: false, message: `Inicié Ollama (${exe}) pero no respondió a tiempo. Puede que otro programa use el puerto 11434.`, path: exe }
  })().finally(() => {
    startInFlight = null
  })
  return startInFlight
}
