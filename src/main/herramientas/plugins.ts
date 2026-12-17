/**
 * Ecosistema de plugins de Zenpas.
 *
 * Un plugin es una carpeta dentro de `${dataDir}/plugins` con un `zenpas-plugin.json`. Cada herramienta
 * del plugin es de uno de estos tipos:
 *
 * - http: plantilla de petición (URL, método, cabeceras y cuerpo con {{parametro}}). Los valores se
 *   codifican según dónde van (URL‑encode en la URL, sin saltos de línea en cabeceras, escapado JSON en
 *   el cuerpo), así que un argumento nunca puede cambiar el servidor de destino ni inyectar cabeceras.
 * - powershell: un .ps1 DENTRO de la carpeta del plugin que recibe los argumentos como -Nombre 'valor'
 *   (literales PowerShell escapados). Riesgo mínimo «moderado».
 * - script: un módulo JavaScript del plugin ejecutado en un worker_threads aparte (ver MODELO DE SEGURIDAD).
 *
 * MODELO DE SEGURIDAD de los plugins «script»:
 *   1. Corren en un hilo worker propio con memoria limitada (64 MB), sin variables de entorno del proceso
 *      (env vacío) y con un tiempo máximo: al vencer, el hilo se destruye (terminate), aunque esté en un
 *      bucle infinito.
 *   2. Dentro del hilo, el código se evalúa en un contexto `vm` nuevo sin `require`, `process`, `Buffer`
 *      ni módulos de Node, y con la generación de código desde texto desactivada (eval/new Function).
 *      La única API expuesta es `fetch` (solo http/https, respuesta limitada a 1 MB) y `console`.
 *   3. Los argumentos y resultados cruzan como JSON (sin referencias compartidas).
 *   Limitación honesta: `vm` de Node NO es una frontera de seguridad absoluta; un código malicioso muy
 *   elaborado podría escapar del contexto al hilo worker. Las barreras 1 y 3 siguen aplicando, pero los
 *   plugins de tipo script deben instalarse solo de fuentes de confianza (igual que una extensión del navegador).
 *   Además, toda herramienta de plugin pasa por la política de confirmación según su nivel de riesgo.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, isAbsolute } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { CatalogoPlugin, JsonSchema, PluginInfo, ResultadoInstalacion, RiskLevel, ToolResult } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { escribirJsonAtomico, leerJson } from '../memoria/persistencia'
import { maxRiesgo } from './politica'
import { ejecutarPowerShell, literalPs, nombreParametroValido, numeroPs } from './powershell'
import { fallo, ok, type Entorno, type Herramienta } from './tipos'

export const ARCHIVO_MANIFIESTO = 'zenpas-plugin.json'
const ID_PLUGIN = /^[a-z0-9][a-z0-9-]{0,23}$/
const NOMBRE_HERRAMIENTA = /^[a-z0-9][a-z0-9_]{0,35}$/
const MAX_MANIFIESTO = 256 * 1024
const MAX_HERRAMIENTAS = 30
const MAX_RESPUESTA = 1024 * 1024

/* ───────────────────────── Manifiesto ───────────────────────── */

interface BaseHerramientaPlugin {
  name: string
  description: string
  parameters: JsonSchema
  risk: RiskLevel
  timeoutMs?: number
}
export interface HttpPlugin extends BaseHerramientaPlugin {
  tipo: 'http'
  url: string
  metodo?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Record<string, string>
  body?: unknown
  respuesta?: { ruta?: string; max?: number }
}
export interface PowershellPlugin extends BaseHerramientaPlugin {
  tipo: 'powershell'
  script: string
}
export interface ScriptPlugin extends BaseHerramientaPlugin {
  tipo: 'script'
  modulo: string
  funcion?: string
}
export type HerramientaPlugin = HttpPlugin | PowershellPlugin | ScriptPlugin

export interface ManifiestoPlugin {
  id: string
  nombre: string
  version: string
  descripcion: string
  autor?: string
  herramientas: HerramientaPlugin[]
}

export type ResultadoManifiesto = { ok: true; manifiesto: ManifiestoPlugin } | { ok: false; error: string }

const esTexto = (v: unknown, max = 2000): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const TIPOS_JSON = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'])

function validarEsquema(p: unknown): string | null {
  if (p === undefined) return null
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'parameters debe ser un objeto JSON Schema'
  const s = p as Record<string, unknown>
  if (s['type'] !== undefined && s['type'] !== 'object') return 'parameters.type debe ser "object"'
  const props = s['properties']
  if (props !== undefined && (typeof props !== 'object' || props === null || Array.isArray(props))) return 'parameters.properties debe ser un objeto'
  for (const [k, v] of Object.entries((props as Record<string, unknown>) ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)) return `nombre de parámetro no válido: "${k}"`
    if (!v || typeof v !== 'object') return `el parámetro "${k}" debe ser un objeto`
    const t = (v as Record<string, unknown>)['type']
    if (t !== undefined && !(typeof t === 'string' && TIPOS_JSON.has(t))) return `el parámetro "${k}" tiene un tipo no válido`
  }
  if (s['required'] !== undefined && (!Array.isArray(s['required']) || !(s['required'] as unknown[]).every((r) => typeof r === 'string')))
    return 'parameters.required debe ser una lista de nombres'
  return null
}

/** Comprueba que una ruta relativa queda dentro de la carpeta del plugin */
export function rutaDentro(carpeta: string, relativa: string): string | null {
  if (typeof relativa !== 'string' || !relativa || isAbsolute(relativa)) return null
  const base = resolve(carpeta)
  const r = resolve(base, relativa)
  const rel = relative(base, r)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return r
}

/** Valida el contenido de un zenpas-plugin.json. `carpeta` permite comprobar que los archivos existen. */
export function validarManifiesto(datos: unknown, carpeta?: string): ResultadoManifiesto {
  const err = (e: string): ResultadoManifiesto => ({ ok: false, error: e })
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return err('El manifiesto debe ser un objeto JSON.')
  const m = datos as Record<string, unknown>
  if (typeof m['id'] !== 'string' || !ID_PLUGIN.test(m['id'])) return err('"id" es obligatorio: minúsculas, números y guiones (máx. 24 caracteres).')
  if (!esTexto(m['nombre'], 80)) return err('"nombre" es obligatorio (máx. 80 caracteres).')
  if (!esTexto(m['version'], 30)) return err('"version" es obligatoria.')
  if (!esTexto(m['descripcion'], 500)) return err('"descripcion" es obligatoria (máx. 500 caracteres).')
  if (m['autor'] !== undefined && typeof m['autor'] !== 'string') return err('"autor" debe ser texto.')
  if (!Array.isArray(m['herramientas']) || m['herramientas'].length === 0) return err('"herramientas" debe ser una lista con al menos una herramienta.')
  if (m['herramientas'].length > MAX_HERRAMIENTAS) return err(`Un plugin no puede tener más de ${MAX_HERRAMIENTAS} herramientas.`)

  const herramientas: HerramientaPlugin[] = []
  const vistos = new Set<string>()
  for (const [i, h0] of (m['herramientas'] as unknown[]).entries()) {
    const h = (h0 ?? {}) as Record<string, unknown>
    const donde = `herramientas[${i}]`
    const name = (h['name'] ?? h['nombre']) as unknown
    const description = (h['description'] ?? h['descripcion']) as unknown
    if (typeof name !== 'string' || !NOMBRE_HERRAMIENTA.test(name)) return err(`${donde}: "name" debe usar minúsculas, números y _ (máx. 36).`)
    if (vistos.has(name)) return err(`${donde}: la herramienta "${name}" está repetida.`)
    vistos.add(name)
    if (!esTexto(description, 1000)) return err(`${donde}: "description" es obligatoria.`)
    const errEsquema = validarEsquema(h['parameters'])
    if (errEsquema) return err(`${donde}: ${errEsquema}.`)
    const risk = h['risk'] ?? 'moderado'
    if (risk !== 'seguro' && risk !== 'moderado' && risk !== 'peligroso') return err(`${donde}: "risk" debe ser seguro, moderado o peligroso.`)
    const timeoutMs = h['timeoutMs'] === undefined ? undefined : Number(h['timeoutMs'])
    if (timeoutMs !== undefined && !(Number.isFinite(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 120_000)) return err(`${donde}: "timeoutMs" debe estar entre 1000 y 120000.`)
    const params = (h['parameters'] as JsonSchema | undefined) ?? { type: 'object', properties: {} }
    const base = { name, description: description as string, parameters: { type: 'object' as const, properties: params.properties ?? {}, required: params.required }, risk: risk as RiskLevel, timeoutMs }

    if (h['tipo'] === 'http') {
      if (typeof h['url'] !== 'string') return err(`${donde}: "url" es obligatoria.`)
      try {
        const u = new URL(h['url'].replace(/\{\{[^}]*\}\}/g, 'x'))
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return err(`${donde}: la URL debe ser http o https.`)
      } catch {
        return err(`${donde}: la URL no es válida.`)
      }
      const metodo = String(h['metodo'] ?? 'GET').toUpperCase()
      if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(metodo)) return err(`${donde}: método HTTP no permitido.`)
      const headers = h['headers']
      if (headers !== undefined && (typeof headers !== 'object' || headers === null || Object.values(headers).some((v) => typeof v !== 'string')))
        return err(`${donde}: "headers" debe ser un objeto de textos.`)
      const resp = h['respuesta'] as Record<string, unknown> | undefined
      if (resp !== undefined && (typeof resp !== 'object' || resp === null)) return err(`${donde}: "respuesta" debe ser un objeto.`)
      herramientas.push({
        ...base,
        tipo: 'http',
        url: h['url'],
        metodo: metodo as HttpPlugin['metodo'],
        headers: headers as Record<string, string> | undefined,
        body: h['body'],
        respuesta: resp ? { ruta: typeof resp['ruta'] === 'string' ? resp['ruta'] : undefined, max: typeof resp['max'] === 'number' ? resp['max'] : undefined } : undefined
      })
    } else if (h['tipo'] === 'powershell') {
      if (typeof h['script'] !== 'string' || !h['script'].toLowerCase().endsWith('.ps1')) return err(`${donde}: "script" debe ser un archivo .ps1.`)
      if (carpeta) {
        const r = rutaDentro(carpeta, h['script'])
        if (!r) return err(`${donde}: el script debe estar dentro de la carpeta del plugin.`)
        if (!existsSync(r)) return err(`${donde}: no existe el script ${h['script']}.`)
      }
      for (const k of Object.keys(base.parameters.properties)) if (!nombreParametroValido(k)) return err(`${donde}: parámetro no válido para PowerShell: ${k}`)
      // un script de PowerShell puede hacer cualquier cosa en el equipo: nunca menos que «moderado»
      herramientas.push({ ...base, risk: maxRiesgo(base.risk, 'moderado'), tipo: 'powershell', script: h['script'] })
    } else if (h['tipo'] === 'script') {
      if (typeof h['modulo'] !== 'string' || !/\.(c?js)$/i.test(h['modulo'])) return err(`${donde}: "modulo" debe ser un archivo .js.`)
      if (carpeta) {
        const r = rutaDentro(carpeta, h['modulo'])
        if (!r) return err(`${donde}: el módulo debe estar dentro de la carpeta del plugin.`)
        if (!existsSync(r)) return err(`${donde}: no existe el módulo ${h['modulo']}.`)
      }
      if (h['funcion'] !== undefined && (typeof h['funcion'] !== 'string' || !/^[A-Za-z_$][\w$]{0,63}$/.test(h['funcion']))) return err(`${donde}: "funcion" no es un nombre válido.`)
      herramientas.push({ ...base, tipo: 'script', modulo: h['modulo'], funcion: h['funcion'] as string | undefined })
    } else return err(`${donde}: "tipo" debe ser http, powershell o script.`)
  }
  return {
    ok: true,
    manifiesto: {
      id: m['id'],
      nombre: (m['nombre'] as string).trim(),
      version: (m['version'] as string).trim(),
      descripcion: (m['descripcion'] as string).trim(),
      autor: typeof m['autor'] === 'string' ? m['autor'].trim() : undefined,
      herramientas
    }
  }
}

/* ───────────────────────── Plantillas ───────────────────────── */

export type ModoPlantilla = 'url' | 'cabecera' | 'json' | 'texto'
const MARCADOR = /\{\{\s*([A-Za-z_][\w]*(?::[A-Za-z0-9_.-]+)?)\s*\}\}/g

export type ResolverValor = (nombre: string) => unknown

function aTexto(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** Sustituye {{param}} codificando el valor según el destino. */
export function aplicarPlantilla(plantilla: string, valor: ResolverValor, modo: ModoPlantilla): string {
  return plantilla.replace(MARCADOR, (_m, nombre: string) => {
    const s = aTexto(valor(nombre))
    switch (modo) {
      case 'url':
        return encodeURIComponent(s)
      case 'cabecera':
        return s.replace(/[\r\n\0]/g, ' ')
      case 'json':
        return JSON.stringify(s).slice(1, -1)
      default:
        return s
    }
  })
}

/** Sustituye en un cuerpo JSON: "{{x}}" exacto conserva el tipo del valor; si va dentro de un texto, se interpola. */
export function aplicarPlantillaProfunda(v: unknown, valor: ResolverValor, prof = 0): unknown {
  if (prof > 10) return v
  if (typeof v === 'string') {
    const exacto = /^\{\{\s*([A-Za-z_][\w]*(?::[A-Za-z0-9_.-]+)?)\s*\}\}$/.exec(v)
    if (exacto) return valor(exacto[1]!) ?? null
    return aplicarPlantilla(v, valor, 'texto')
  }
  if (Array.isArray(v)) return v.map((x) => aplicarPlantillaProfunda(x, valor, prof + 1))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) out[k] = aplicarPlantillaProfunda(x, valor, prof + 1)
    return out
  }
  return v
}

/** Extrae "a.b.0.c" de un objeto */
export function extraerRuta(obj: unknown, ruta: string): unknown {
  let actual: unknown = obj
  for (const parte of ruta.split('.').filter(Boolean)) {
    if (actual === null || actual === undefined) return undefined
    if (parte === '__proto__' || parte === 'constructor' || parte === 'prototype') return undefined
    actual = Array.isArray(actual) && /^\d+$/.test(parte) ? actual[Number(parte)] : (actual as Record<string, unknown>)[parte]
  }
  return actual
}

function quitarHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export function recortar(texto: string, max: number): string {
  return texto.length > max ? texto.slice(0, max) + '… (recortado)' : texto
}

/** Lee el cuerpo de una respuesta sin pasar de `max` bytes */
export async function leerCuerpoLimitado(r: Response, max = MAX_RESPUESTA): Promise<string> {
  if (!r.body) return ''
  const lector = r.body.getReader()
  const trozos: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      trozos.push(value.subarray(0, value.byteLength - (total - max)))
      await lector.cancel().catch(() => undefined)
      break
    }
    trozos.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(trozos))
}

export interface PeticionHttp {
  url: string
  init: RequestInit & { headers: Record<string, string> }
}

/** Construye la petición HTTP a partir de la plantilla (sin enviarla) */
export function construirPeticion(spec: HttpPlugin, valor: ResolverValor): PeticionHttp {
  const url = aplicarPlantilla(spec.url, valor, 'url')
  const u = new URL(url)
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Solo se permiten URLs http o https.')
  const headers: Record<string, string> = { 'User-Agent': 'Zenpas/0.1 (asistente de escritorio; plugin)' }
  for (const [k, v] of Object.entries(spec.headers ?? {})) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(k)) continue
    headers[k] = aplicarPlantilla(v, valor, 'cabecera')
  }
  const metodo = spec.metodo ?? 'GET'
  let body: string | undefined
  if (spec.body !== undefined && metodo !== 'GET') {
    const tipo = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? ''
    if (typeof spec.body === 'string') {
      body = aplicarPlantilla(spec.body, valor, /json/i.test(tipo) ? 'json' : /x-www-form-urlencoded/i.test(tipo) ? 'url' : 'texto')
    } else {
      body = JSON.stringify(aplicarPlantillaProfunda(spec.body, valor))
      if (!tipo) headers['Content-Type'] = 'application/json'
    }
  }
  return { url: u.toString(), init: { method: metodo, headers, body, redirect: 'follow' } }
}

/** Convierte la respuesta HTTP en texto para el modelo */
export function procesarRespuesta(texto: string, tipo: string, spec: HttpPlugin, valor: ResolverValor): string {
  const max = Math.max(200, Math.min(20_000, spec.respuesta?.max ?? 3000))
  if (/json/i.test(tipo) || /^\s*[[{]/.test(texto)) {
    try {
      let datos: unknown = JSON.parse(texto)
      if (spec.respuesta?.ruta) {
        datos = extraerRuta(datos, aplicarPlantilla(spec.respuesta.ruta, valor, 'texto'))
        if (datos === undefined) return 'La respuesta no contiene el dato esperado.'
      }
      return recortar(typeof datos === 'string' ? datos : JSON.stringify(datos), max)
    } catch {
      /* no era JSON */
    }
  }
  return recortar(/html/i.test(tipo) ? quitarHtml(texto) : texto.trim(), max)
}

/* ───────────────────────── Worker para plugins «script» ───────────────────────── */

const CODIGO_WORKER = `
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');
const MAX = ${MAX_RESPUESTA};
const registros = [];
const log = (t) => { if (registros.length < 50) registros.push(String(t).slice(0, 500)); };

async function puenteCrudo(url, opciones) {
  const u = new URL(String(url));
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Solo se permiten URLs http o https.');
  const o = opciones && typeof opciones === 'object' ? opciones : {};
  const headers = {};
  if (o.headers && typeof o.headers === 'object') for (const k of Object.keys(o.headers)) headers[String(k)] = String(o.headers[k]).replace(/[\\r\\n]/g, ' ');
  const r = await fetch(u, { method: String(o.method || 'GET').toUpperCase(), headers, body: typeof o.body === 'string' ? o.body : undefined, redirect: 'follow' });
  let texto = '';
  if (r.body) {
    const lector = r.body.getReader(); const trozos = []; let total = 0;
    for (;;) { const { done, value } = await lector.read(); if (done) break; total += value.byteLength; trozos.push(value); if (total > MAX) { await lector.cancel(); break; } }
    texto = new TextDecoder().decode(Buffer.concat(trozos)).slice(0, MAX);
  }
  return JSON.stringify({ ok: r.ok, status: r.status, tipo: r.headers.get('content-type') || '', texto });
}
// El puente NUNCA rechaza con un Error del hilo: un objeto del anfitrión dentro del contexto vm da acceso a su
// constructor Function y de ahí a process (escape del aislamiento). Los errores viajan como texto.
function puente(url, opciones) {
  return puenteCrudo(url, opciones).then(
    (t) => t,
    (e) => JSON.stringify({ error: String((e && e.message) || e || 'error desconocido') })
  );
}

(async () => {
  const { codigo, archivo, funcion, argumentos, timeoutMs } = workerData;
  const contexto = vm.createContext({}, { name: 'plugin', codeGeneration: { strings: false, wasm: false } });
  const preparar = vm.runInContext(\`(function (puente, log) {
    'use strict';
    const envolver = (j) => { const d = JSON.parse(j); if (typeof d.error === 'string') throw new Error(d.error); return Object.freeze({ ok: d.ok, status: d.status, headers: Object.freeze({ 'content-type': d.tipo }), text: async () => d.texto, json: async () => JSON.parse(d.texto) }); };
    const fetchSeguro = async (url, opciones) => envolver(await puente(String(url), opciones === undefined ? undefined : JSON.parse(JSON.stringify(opciones))));
    const consola = Object.freeze({ log: (...a) => log(a.map(String).join(' ')), warn: (...a) => log(a.map(String).join(' ')), error: (...a) => log(a.map(String).join(' ')) });
    Object.defineProperty(globalThis, 'fetch', { value: fetchSeguro });
    Object.defineProperty(globalThis, 'console', { value: consola });
    return Object.freeze({ fetch: fetchSeguro, console: consola });
  })\`, contexto);
  const api = preparar(puente, log);
  const exportsPlugin = vm.runInContext('(function () { const module = { exports: {} }; const exports = module.exports; (function (module, exports) {\\n' + codigo + '\\n})(module, exports); return module.exports; })()', contexto, { filename: archivo, timeout: timeoutMs });
  const fn = exportsPlugin && (typeof exportsPlugin === 'function' ? exportsPlugin : exportsPlugin[funcion]);
  if (typeof fn !== 'function') throw new Error('El módulo no exporta la función "' + funcion + '".');
  const llamar = vm.runInContext('(fn, a, api) => fn(JSON.parse(a), api)', contexto);
  const r = await llamar(fn, JSON.stringify(argumentos), api);
  const texto = typeof r === 'string' ? r : r === undefined ? '' : JSON.stringify(r);
  parentPort.postMessage({ ok: true, resultado: texto, registros });
})().catch((e) => parentPort.postMessage({ ok: false, error: (e && e.message) ? String(e.message) : String(e), registros }));
`

export async function ejecutarScriptAislado(opciones: {
  codigo: string
  archivo: string
  funcion: string
  argumentos: Record<string, unknown>
  timeoutMs: number
  signal?: AbortSignal
}): Promise<{ ok: boolean; resultado?: string; error?: string }> {
  return new Promise((resolver) => {
    let terminado = false
    const worker = new Worker(CODIGO_WORKER, {
      eval: true,
      env: {},
      stdout: true,
      stderr: true,
      workerData: { codigo: opciones.codigo, archivo: opciones.archivo, funcion: opciones.funcion, argumentos: opciones.argumentos, timeoutMs: opciones.timeoutMs },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, codeRangeSizeMb: 16, stackSizeMb: 4 }
    })
    const fin = (r: { ok: boolean; resultado?: string; error?: string }): void => {
      if (terminado) return
      terminado = true
      clearTimeout(reloj)
      opciones.signal?.removeEventListener('abort', alAbortar)
      void worker.terminate()
      resolver(r)
    }
    const reloj = setTimeout(() => fin({ ok: false, error: `El plugin superó el tiempo máximo (${Math.round(opciones.timeoutMs / 1000)} s).` }), opciones.timeoutMs)
    const alAbortar = (): void => fin({ ok: false, error: 'Ejecución cancelada.' })
    opciones.signal?.addEventListener('abort', alAbortar, { once: true })
    worker.on('message', (m: { ok: boolean; resultado?: string; error?: string }) => fin({ ok: Boolean(m?.ok), resultado: String(m?.resultado ?? ''), error: m?.error }))
    worker.on('error', (e) => fin({ ok: false, error: /memory/i.test(e.message) ? 'El plugin superó el límite de memoria.' : e.message }))
    worker.on('exit', (code) => fin({ ok: false, error: `El plugin terminó inesperadamente (código ${code}).` }))
  })
}

/* ───────────────────────── Gestor de plugins ───────────────────────── */

interface EstadoPlugins {
  version: 1
  ejemplosCopiados: string[]
  plugins: Record<string, { enabled: boolean }>
}

interface PluginCargado {
  info: PluginInfo
  herramientas: Herramienta[]
}

export interface GestorPlugins {
  folder: string
  list(): PluginInfo[]
  setEnabled(id: string, enabled: boolean): void
  reload(): Promise<PluginInfo[]>
  /** herramientas de los plugins habilitados */
  herramientas(): Herramienta[]
  /** copia los ejemplos incluidos la primera vez */
  copiarEjemplos(): void
  /** plugins de serie y del catálogo, con su estado de instalación */
  catalogo(): CatalogoPlugin[]
  instalar(id: string): Promise<ResultadoInstalacion>
  /** solo plugins que están en el catálogo (se pueden volver a instalar) */
  quitar(id: string): Promise<ResultadoInstalacion>
  /** copia a la carpeta de plugins una carpeta elegida por el usuario, si su manifiesto es válido */
  instalarDesdeCarpeta(carpeta: string): Promise<ResultadoInstalacion>
}

interface EntradaCatalogo {
  carpeta: string
  manifiesto: ManifiestoPlugin
  deSerie: boolean
}

/** ¿El módulo de un plugin «script» llama a fetch? (si no, funciona sin internet) */
function scriptUsaRed(carpeta: string, modulo: string): boolean {
  const ruta = rutaDentro(carpeta, modulo)
  if (!ruta) return true
  try {
    return /\bfetch\s*\(/.test(readFileSync(ruta, 'utf8'))
  } catch {
    return true
  }
}

/** Lee los manifiestos válidos de una carpeta de plugins incluidos con la app. */
function leerCatalogo(origen: string | null | undefined, deSerie: boolean): EntradaCatalogo[] {
  if (!origen || !existsSync(origen)) return []
  const salida: EntradaCatalogo[] = []
  try {
    for (const e of readdirSync(origen, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const carpeta = join(origen, e.name)
      const archivo = join(carpeta, ARCHIVO_MANIFIESTO)
      if (!existsSync(archivo)) continue
      try {
        const r = validarManifiesto(JSON.parse(readFileSync(archivo, 'utf8').replace(/^\uFEFF/, '')), carpeta)
        if (r.ok) salida.push({ carpeta, manifiesto: r.manifiesto, deSerie })
      } catch {
        /* manifiesto roto: no se ofrece */
      }
    }
  } catch {
    /* sin acceso */
  }
  return salida
}

function copiarCarpeta(origen: string, destino: string, prof = 0): void {
  if (prof > 5) return
  mkdirSync(destino, { recursive: true })
  for (const e of readdirSync(origen, { withFileTypes: true })) {
    const o = join(origen, e.name)
    const d = join(destino, e.name)
    if (e.isDirectory()) copiarCarpeta(o, d, prof + 1)
    else if (e.isFile()) writeFileSync(d, readFileSync(o)) // lectura+escritura: funciona también dentro de app.asar
  }
}

export function crearGestorPlugins(opciones: { dataDir: string; entorno: Entorno; settings: SettingsStore; alCambiar?: () => void }): GestorPlugins {
  const { entorno, settings } = opciones
  const folder = join(opciones.dataDir, 'plugins')
  const archivoEstado = join(opciones.dataDir, 'plugins-estado.json')
  let estado: EstadoPlugins = { version: 1, ejemplosCopiados: [], plugins: {}, ...leerJson<Partial<EstadoPlugins>>(archivoEstado, {}) }
  let cargados: PluginCargado[] = []
  const guardarEstado = (): void => escribirJsonAtomico(archivoEstado, estado)
  const habilitado = (id: string): boolean => estado.plugins[id]?.enabled ?? true

  const crearHerramienta = (m: ManifiestoPlugin, carpeta: string, h: HerramientaPlugin): Herramienta => {
    const nombre = `${m.id}__${h.name}`
    const timeoutMs = h.timeoutMs ?? (h.tipo === 'powershell' ? 60_000 : 15_000)
    const base = {
      name: nombre,
      description: `${h.description} (plugin «${m.nombre}»)`,
      parameters: h.parameters,
      risk: h.risk,
      source: `plugin:${m.id}`,
      timeoutMs: timeoutMs + 2000
    }
    // {{secreto:NOMBRE}} lee settings.getSecret('plugin.<id>.<NOMBRE>'): cada plugin solo ve sus propios secretos
    const resolverDe = (args: Record<string, unknown>): ResolverValor => (n) => {
      if (n.startsWith('secreto:')) return settings.getSecret(`plugin.${m.id}.${n.slice(8)}`) ?? ''
      return Object.hasOwn(args, n) ? args[n] : undefined
    }

    if (h.tipo === 'http') {
      return {
        ...base,
        async run(args, { signal }): Promise<ToolResult> {
          const valor = resolverDe(args)
          const peticion = construirPeticion(h, valor)
          const r = await entorno.fetch(peticion.url, { ...peticion.init, signal })
          const texto = await leerCuerpoLimitado(r)
          if (!r.ok) return fallo(`El servicio del plugin respondió ${r.status}. ${recortar(texto.replace(/\s+/g, ' '), 300)}`)
          return ok(procesarRespuesta(texto, r.headers.get('content-type') ?? '', h, valor))
        }
      }
    }
    if (h.tipo === 'powershell') {
      return {
        ...base,
        async run(args, { signal }) {
          if (entorno.plataforma !== 'win32') return fallo('Esta herramienta del plugin usa PowerShell y solo está disponible en Windows.')
          const ruta = rutaDentro(carpeta, h.script)
          if (!ruta || !existsSync(ruta)) return fallo('No se encuentra el script del plugin.')
          const partes = [`& ${literalPs(ruta)}`]
          for (const [k, v] of Object.entries(args)) {
            if (!nombreParametroValido(k) || v === undefined || v === null) continue
            if (typeof v === 'boolean') partes.push(`-${k}:$${v}`)
            else if (typeof v === 'number') partes.push(`-${k} ${numeroPs(v)}`)
            else if (Array.isArray(v)) partes.push(`-${k} @(${v.map((x) => literalPs(x)).join(',') || ''})`)
            else partes.push(`-${k} ${literalPs(typeof v === 'object' ? JSON.stringify(v) : v)}`)
          }
          const salida = await ejecutarPowerShell(entorno.ejecutor, `${partes.join(' ')} | Out-String -Width 200`, { signal, timeoutMs })
          return ok(recortar(salida.trim() || '(sin salida)', 6000))
        }
      }
    }
    return {
      ...base,
      async run(args, { signal }) {
        const ruta = rutaDentro(carpeta, h.modulo)
        if (!ruta || !existsSync(ruta)) return fallo('No se encuentra el módulo del plugin.')
        const tam = statSync(ruta).size
        if (tam > 512 * 1024) return fallo('El módulo del plugin es demasiado grande (máx. 512 KB).')
        const codigo = readFileSync(ruta, 'utf8')
        const r = await ejecutarScriptAislado({ codigo, archivo: ruta, funcion: h.funcion ?? h.name, argumentos: args, timeoutMs, signal })
        return r.ok ? ok(recortar(r.resultado || '(sin resultado)', 6000)) : fallo(`Error del plugin: ${r.error ?? 'desconocido'}`)
      }
    }
  }

  const cargar = (): void => {
    mkdirSync(folder, { recursive: true })
    const lista: PluginCargado[] = []
    const ids = new Set<string>()
    let entradas: string[] = []
    try {
      entradas = readdirSync(folder, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
    } catch (e) {
      console.warn('[zenpas] no se pudo leer la carpeta de plugins', e)
    }
    for (const dir of entradas) {
      const carpeta = join(folder, dir)
      const archivo = join(carpeta, ARCHIVO_MANIFIESTO)
      if (!existsSync(archivo)) continue
      const infoError = (error: string, id = dir): PluginCargado => ({
        info: { id, name: dir, version: '?', description: '', enabled: false, tools: [], path: carpeta, error },
        herramientas: []
      })
      try {
        if (statSync(archivo).size > MAX_MANIFIESTO) {
          lista.push(infoError('El manifiesto es demasiado grande.'))
          continue
        }
        const r = validarManifiesto(JSON.parse(readFileSync(archivo, 'utf8').replace(/^﻿/, '')), carpeta)
        if (!r.ok) {
          lista.push(infoError(r.error))
          continue
        }
        const m = r.manifiesto
        if (ids.has(m.id)) {
          lista.push(infoError(`Ya hay otro plugin con el id «${m.id}».`))
          continue
        }
        ids.add(m.id)
        const herramientas = m.herramientas.map((h) => crearHerramienta(m, carpeta, h))
        lista.push({
          info: {
            id: m.id,
            name: m.nombre,
            version: m.version,
            description: m.descripcion,
            author: m.autor,
            enabled: habilitado(m.id),
            tools: herramientas.map((h) => h.name),
            path: carpeta
          },
          herramientas
        })
      } catch (e) {
        lista.push(infoError(e instanceof SyntaxError ? `El manifiesto no es un JSON válido: ${e.message}` : (e as Error).message))
      }
    }
    cargados = lista
  }

  /**
   * Un plugin incluido con Zenpas (de serie o del catálogo) que ya está instalado se actualiza cuando la
   * app trae una versión mayor. Caso real: «festivos-colombia» 1.0.0 quedó copiado en el PC y el arreglo
   * del puente en viernes nunca llegaba.
   */
  function actualizarIncluidos(): void {
    const incluidos = [...leerCatalogo(entorno.carpetaEjemplosPlugins(), true), ...leerCatalogo(entorno.carpetaCatalogoPlugins?.(), false)]
    if (!incluidos.length || !existsSync(folder)) return
    try {
      for (const e of readdirSync(folder, { withFileTypes: true })) {
        if (!e.isDirectory()) continue
        const destino = join(folder, e.name)
        const archivo = join(destino, ARCHIVO_MANIFIESTO)
        if (!existsSync(archivo)) continue
        let instalado: { id?: unknown; version?: unknown }
        try {
          instalado = JSON.parse(readFileSync(archivo, 'utf8').replace(/^\uFEFF/, ''))
        } catch {
          continue
        }
        const nuevo = incluidos.find((x) => x.manifiesto.id === instalado.id)
        if (!nuevo || typeof instalado.version !== 'string' || !versionMayor(nuevo.manifiesto.version, instalado.version)) continue
        copiarCarpeta(nuevo.carpeta, destino)
        console.info(`[zenpas] plugin «${nuevo.manifiesto.id}» actualizado de ${instalado.version} a ${nuevo.manifiesto.version}`)
      }
    } catch (e) {
      console.warn('[zenpas] no se pudieron actualizar los plugins incluidos', e)
    }
  }

  async function instalarDe(origen: string, m: ManifiestoPlugin): Promise<ResultadoInstalacion> {
    if (cargados.some((c) => c.info.id === m.id && !c.info.error)) return { ok: false, mensaje: `«${m.nombre}» ya está instalado.` }
    mkdirSync(folder, { recursive: true })
    const destino = join(folder, m.id)
    if (existsSync(destino)) return { ok: false, mensaje: `Ya existe la carpeta «${m.id}» en plugins. Bórrala o pulsa Recargar.` }
    try {
      copiarCarpeta(origen, destino)
    } catch (e) {
      rmSync(destino, { recursive: true, force: true })
      return { ok: false, mensaje: `No se pudo copiar el plugin: ${(e as Error).message}` }
    }
    estado = { ...estado, plugins: { ...estado.plugins, [m.id]: { enabled: true } } }
    guardarEstado()
    cargar()
    opciones.alCambiar?.()
    const instalado = cargados.find((c) => c.info.id === m.id)
    if (instalado?.info.error) return { ok: false, mensaje: `Se copió, pero no carga: ${instalado.info.error}`, plugins: cargados.map((c) => c.info) }
    return { ok: true, mensaje: `Instalado: ${m.nombre}.`, plugins: cargados.map((c) => ({ ...c.info, enabled: habilitado(c.info.id) })) }
  }

  return {
    folder,
    list: () => cargados.map((c) => ({ ...c.info, enabled: c.info.error ? false : habilitado(c.info.id), tools: [...c.info.tools] })),
    setEnabled(id, enabled) {
      estado = { ...estado, plugins: { ...estado.plugins, [id]: { enabled } } }
      guardarEstado()
      opciones.alCambiar?.()
    },
    async reload() {
      cargar()
      opciones.alCambiar?.()
      return this.list()
    },
    herramientas: () => cargados.filter((c) => !c.info.error && habilitado(c.info.id)).flatMap((c) => c.herramientas),
    catalogo() {
      const instalados = new Set(cargados.map((c) => c.info.id))
      const vistos = new Set<string>()
      const entradas = [...leerCatalogo(entorno.carpetaEjemplosPlugins(), true), ...leerCatalogo(entorno.carpetaCatalogoPlugins?.(), false)]
      const salida: CatalogoPlugin[] = []
      for (const { manifiesto: m, deSerie, carpeta } of entradas) {
        if (vistos.has(m.id)) continue
        vistos.add(m.id)
        salida.push({
          id: m.id,
          nombre: m.nombre,
          descripcion: m.descripcion,
          version: m.version,
          autor: m.autor,
          herramientas: m.herramientas.map((h) => ({ name: h.name, description: h.description, risk: h.risk })),
          riesgo: m.herramientas.reduce<RiskLevel>((r, h) => maxRiesgo(r, h.risk), 'seguro'),
          internet: m.herramientas.some((h) => h.tipo === 'http' || (h.tipo === 'script' && scriptUsaRed(carpeta, h.modulo))),
          instalado: instalados.has(m.id),
          deSerie
        })
      }
      return salida.sort((a, b) => Number(a.instalado) - Number(b.instalado) || a.nombre.localeCompare(b.nombre, 'es'))
    },
    async instalar(id) {
      const entrada = [...leerCatalogo(entorno.carpetaEjemplosPlugins(), true), ...leerCatalogo(entorno.carpetaCatalogoPlugins?.(), false)].find(
        (e) => e.manifiesto.id === id
      )
      if (!entrada) return { ok: false, mensaje: `No encontré el plugin «${id}» en el catálogo.` }
      return instalarDe(entrada.carpeta, entrada.manifiesto)
    },
    async quitar(id) {
      const enCatalogo = [...leerCatalogo(entorno.carpetaEjemplosPlugins(), true), ...leerCatalogo(entorno.carpetaCatalogoPlugins?.(), false)].some(
        (e) => e.manifiesto.id === id
      )
      const c = cargados.find((x) => x.info.id === id)
      if (!c) return { ok: false, mensaje: 'Ese plugin no está instalado.' }
      // solo se quitan desde aquí los del catálogo: un plugin propio se borra a mano desde su carpeta
      if (!enCatalogo) return { ok: false, mensaje: 'Solo se pueden quitar desde aquí los plugins del catálogo. Borra este desde su carpeta.' }
      const ruta = resolve(c.info.path)
      if (relative(resolve(folder), ruta).startsWith('..') || resolve(folder) === ruta) return { ok: false, mensaje: 'La carpeta del plugin no está dentro de la carpeta de plugins.' }
      rmSync(ruta, { recursive: true, force: true })
      // un plugin de serie quitado no vuelve a copiarse solo al arrancar
      const dir = relative(resolve(folder), ruta)
      if (!estado.ejemplosCopiados.includes(dir)) estado.ejemplosCopiados.push(dir)
      guardarEstado()
      cargar()
      opciones.alCambiar?.()
      return { ok: true, mensaje: `Quitado: ${c.info.name}.`, plugins: this.list() }
    },
    async instalarDesdeCarpeta(carpeta) {
      const archivo = join(carpeta, ARCHIVO_MANIFIESTO)
      if (!existsSync(archivo)) return { ok: false, mensaje: `Esa carpeta no tiene ${ARCHIVO_MANIFIESTO}.` }
      if (resolve(carpeta).startsWith(resolve(folder))) return { ok: false, mensaje: 'Esa carpeta ya está dentro de la carpeta de plugins: pulsa Recargar.' }
      try {
        if (statSync(archivo).size > MAX_MANIFIESTO) return { ok: false, mensaje: 'El manifiesto es demasiado grande.' }
        const r = validarManifiesto(JSON.parse(readFileSync(archivo, 'utf8').replace(/^\uFEFF/, '')), carpeta)
        if (!r.ok) return { ok: false, mensaje: `El plugin no es válido: ${r.error}` }
        return instalarDe(carpeta, r.manifiesto)
      } catch (e) {
        return { ok: false, mensaje: e instanceof SyntaxError ? 'El manifiesto no es un JSON válido.' : (e as Error).message }
      }
    },
    copiarEjemplos() {
      mkdirSync(folder, { recursive: true })
      const origen = entorno.carpetaEjemplosPlugins()
      if (!origen || !existsSync(origen)) return
      let cambios = false
      try {
        for (const e of readdirSync(origen, { withFileTypes: true })) {
          if (e.isFile() && e.name.toLowerCase() === 'readme.md') {
            const d = join(folder, 'README.md')
            if (!existsSync(d)) writeFileSync(d, readFileSync(join(origen, e.name)))
            continue
          }
          if (!e.isDirectory() || estado.ejemplosCopiados.includes(e.name)) continue
          const destino = join(folder, e.name)
          if (!existsSync(destino)) copiarCarpeta(join(origen, e.name), destino)
          estado.ejemplosCopiados.push(e.name) // si el usuario lo borra, no vuelve a aparecer
          cambios = true
        }
      } catch (e) {
        console.warn('[zenpas] no se pudieron copiar los plugins de ejemplo', e)
      }
      if (cambios) guardarEstado()
      actualizarIncluidos()
    }
  }
}

/** «1.10.0» > «1.9.2» */
export function versionMayor(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  }
  return false
}
