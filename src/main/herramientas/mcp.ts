/**
 * Cliente MCP (Model Context Protocol): conecta con los servidores configurados en settings.mcpServers
 * (stdio con command/args/env o HTTP «streamable» con url) y expone sus herramientas como
 * `mcp__<servidor>__<herramienta>` con riesgo «moderado».
 *
 * - Reconexión automática con espera creciente si el servidor se cae (hasta 5 intentos; luego manual).
 * - Reacciona a cambios de ajustes: solo reconecta los servidores cuya configuración cambió.
 * - En dispose se cierran todas las conexiones (y los procesos stdio hijos).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JsonSchema, McpServerConfig, McpServerStatus, ToolResult } from '@shared/types'
import { fallo, ok, type Herramienta } from './tipos'

const TIEMPO_CONEXION_MS = 30_000
const TIEMPO_LLAMADA_MS = 60_000
const ESPERAS_REINTENTO = [2_000, 5_000, 15_000, 30_000, 60_000]
const MAX_HERRAMIENTAS_POR_SERVIDOR = 128

/** Interfaz mínima del cliente (permite sustituirlo en pruebas) */
export interface ClienteMcp {
  connect(t: Transport): Promise<void>
  listTools(p?: { cursor?: string }): Promise<{ tools: { name: string; description?: string; inputSchema?: unknown }[]; nextCursor?: string }>
  callTool(p: { name: string; arguments?: Record<string, unknown> }, schema?: undefined, opciones?: { timeout?: number; signal?: AbortSignal }): Promise<unknown>
  close(): Promise<void>
  onclose?: () => void
  onerror?: (e: Error) => void
}

export interface FabricaMcp {
  cliente(): ClienteMcp
  transporte(c: McpServerConfig): { transporte: Transport; stderr?: NodeJS.ReadableStream | null }
}

export const fabricaReal: FabricaMcp = {
  cliente: () => new Client({ name: 'zenpas', version: '0.1.0' }) as unknown as ClienteMcp,
  transporte(c) {
    if (c.url) {
      const u = new URL(c.url)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('La URL del servidor MCP debe ser http o https.')
      const headers = Object.fromEntries(
        Object.entries(c.headers ?? {})
          .filter(([k, v]) => /^[A-Za-z0-9-]{1,64}$/.test(k) && typeof v === 'string' && v.trim())
          .map(([k, v]) => [k, v.replace(/[\r\n]+/g, ' ').trim()])
      )
      return { transporte: new StreamableHTTPClientTransport(u, Object.keys(headers).length ? { requestInit: { headers } } : undefined) }
    }
    if (!c.command) throw new Error('Falta el comando o la URL del servidor MCP.')
    const t = new StdioClientTransport({
      command: c.command,
      args: (c.args ?? []).map((a) => expandirVariables(a)),
      env: { ...getDefaultEnvironment(), ...(c.env ?? {}) },
      stderr: 'pipe'
    })
    return { transporte: t, stderr: t.stderr as NodeJS.ReadableStream | null }
  }
}

/**
 * Expande %USERPROFILE%, %APPDATA%… (Windows) y ~ al principio en los argumentos, para que las
 * plantillas funcionen en cualquier equipo sin escribir la ruta del usuario.
 */
export function expandirVariables(texto: string, entorno: NodeJS.ProcessEnv = process.env): string {
  const casa = entorno['USERPROFILE'] || entorno['HOME'] || ''
  let t = texto.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (todo, nombre: string) => {
    const clave = Object.keys(entorno).find((k) => k.toLowerCase() === nombre.toLowerCase())
    return clave ? (entorno[clave] ?? todo) : todo
  })
  if (casa && (t === '~' || t.startsWith('~/') || t.startsWith('~\\'))) t = casa + t.slice(1)
  return t
}

/** Fragmento seguro para nombres de herramienta (^[a-zA-Z0-9_-]{1,64}$) */
export function slug(texto: string, max: number): string {
  const s = texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
  return (s || 'x').slice(0, max)
}

export function nombreMcp(servidor: string, herramienta: string, usados: Set<string>): string {
  const pre = `mcp__${slug(servidor, 16)}__`
  let n = pre + slug(herramienta, 64 - pre.length)
  for (let i = 2; usados.has(n); i++) n = pre + slug(herramienta, 64 - pre.length - String(i).length - 1) + '_' + i
  usados.add(n)
  return n
}

/** Convierte el resultado de tools/call en texto para el modelo */
export function formatearResultadoMcp(r: unknown): ToolResult {
  const res = (r ?? {}) as { content?: unknown[]; isError?: boolean; structuredContent?: unknown; toolResult?: unknown }
  const partes: string[] = []
  for (const c of Array.isArray(res.content) ? res.content : []) {
    const p = c as { type?: string; text?: string; mimeType?: string; resource?: { text?: string; uri?: string }; uri?: string; name?: string }
    if (p.type === 'text' && typeof p.text === 'string') partes.push(p.text)
    else if (p.type === 'image') partes.push(`[imagen ${p.mimeType ?? ''}]`)
    else if (p.type === 'audio') partes.push('[audio]')
    else if (p.type === 'resource') partes.push(p.resource?.text ?? `[recurso ${p.resource?.uri ?? ''}]`)
    else if (p.type === 'resource_link') partes.push(`[enlace ${p.name ?? ''} ${p.uri ?? ''}]`)
  }
  if (!partes.length && res.structuredContent !== undefined) partes.push(JSON.stringify(res.structuredContent))
  if (!partes.length && res.toolResult !== undefined) partes.push(JSON.stringify(res.toolResult))
  let texto = partes.join('\n').trim() || '(sin resultado)'
  if (texto.length > 8000) texto = texto.slice(0, 8000) + '… (recortado)'
  return res.isError ? fallo(texto) : ok(texto)
}

interface Conexion {
  config: McpServerConfig
  firma: string
  cliente: ClienteMcp | null
  estado: McpServerStatus
  herramientas: Herramienta[]
  intentos: number
  reintento: ReturnType<typeof setTimeout> | null
  /** incrementa en cada (re)conexión para descartar resultados de intentos viejos */
  generacion: number
  ultimoStderr: string
}

export interface GestorMcp {
  sincronizar(servidores: McpServerConfig[]): Promise<void>
  status(): McpServerStatus[]
  reconnect(id: string): Promise<McpServerStatus>
  herramientas(): Herramienta[]
  cerrar(): Promise<void>
}

const firmaDe = (c: McpServerConfig): string => JSON.stringify([c.command ?? '', c.args ?? [], c.env ?? {}, c.url ?? '', c.name])

function conTiempo<T>(p: Promise<T>, ms: number, mensaje: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<T>((_r, rej) => (t = setTimeout(() => rej(new Error(mensaje)), ms)))]).finally(() => clearTimeout(t))
}

export function crearGestorMcp(opciones: { alCambiar?: () => void; fabrica?: FabricaMcp } = {}): GestorMcp {
  const fabrica = opciones.fabrica ?? fabricaReal
  const conexiones = new Map<string, Conexion>()
  let configurados: McpServerConfig[] = []
  let cerrado = false
  const avisar = (): void => opciones.alCambiar?.()

  const desconectar = async (c: Conexion): Promise<void> => {
    c.generacion++
    if (c.reintento) clearTimeout(c.reintento)
    c.reintento = null
    const cli = c.cliente
    c.cliente = null
    c.herramientas = []
    c.estado = { id: c.config.id, connected: false, tools: [] }
    if (cli) {
      cli.onclose = undefined
      await cli.close().catch(() => undefined)
    }
  }

  const programarReintento = (c: Conexion): void => {
    if (cerrado || c.reintento || c.intentos >= ESPERAS_REINTENTO.length) return
    const espera = ESPERAS_REINTENTO[c.intentos]!
    c.intentos++
    c.reintento = setTimeout(() => {
      c.reintento = null
      void conectar(c)
    }, espera)
    c.reintento.unref?.()
  }

  const conectar = async (c: Conexion): Promise<void> => {
    await desconectar(c)
    if (cerrado) return
    const gen = c.generacion
    const nombreServidor = c.config.name || c.config.id
    try {
      const cliente = fabrica.cliente()
      const { transporte, stderr } = fabrica.transporte(c.config)
      c.ultimoStderr = ''
      // hay que leer stderr siempre: si se llena el búfer, el proceso hijo se bloquea
      stderr?.on('data', (d: Buffer | string) => {
        c.ultimoStderr = (c.ultimoStderr + String(d)).slice(-2000)
      })
      c.cliente = cliente
      await conTiempo(cliente.connect(transporte), TIEMPO_CONEXION_MS, `El servidor MCP «${nombreServidor}» no respondió a tiempo.`)
      const lista: { name: string; description?: string; inputSchema?: unknown }[] = []
      let cursor: string | undefined
      for (let pagina = 0; pagina < 20; pagina++) {
        const r = await conTiempo(cliente.listTools(cursor ? { cursor } : undefined), TIEMPO_CONEXION_MS, 'Tiempo agotado listando herramientas.')
        lista.push(...r.tools)
        cursor = r.nextCursor
        if (!cursor || lista.length >= MAX_HERRAMIENTAS_POR_SERVIDOR) break
      }
      if (gen !== c.generacion) return
      const usados = new Set<string>()
      for (const otra of conexiones.values()) if (otra !== c) for (const h of otra.herramientas) usados.add(h.name)
      c.herramientas = lista.slice(0, MAX_HERRAMIENTAS_POR_SERVIDOR).map((t) => {
        const esquema = (t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {}) as Partial<JsonSchema>
        const original = t.name
        return {
          name: nombreMcp(c.config.id, original, usados),
          description: `${(t.description ?? original).slice(0, 1000)} (servidor MCP «${nombreServidor}»)`,
          parameters: { type: 'object', properties: (esquema.properties as Record<string, unknown>) ?? {}, required: Array.isArray(esquema.required) ? esquema.required : undefined },
          risk: 'moderado',
          source: `mcp:${c.config.id}`,
          timeoutMs: TIEMPO_LLAMADA_MS + 5000,
          async run(args, { signal }) {
            const cli = c.cliente
            if (!cli || !c.estado.connected) return fallo(`El servidor MCP «${nombreServidor}» no está conectado.`)
            const r = await cli.callTool({ name: original, arguments: args }, undefined, { timeout: TIEMPO_LLAMADA_MS, signal })
            return formatearResultadoMcp(r)
          }
        } satisfies Herramienta
      })
      c.estado = { id: c.config.id, connected: true, tools: c.herramientas.map((h) => h.name) }
      c.intentos = 0
      cliente.onclose = () => {
        if (gen !== c.generacion || cerrado) return
        c.cliente = null
        c.herramientas = []
        c.estado = { id: c.config.id, connected: false, tools: [], error: 'La conexión se cerró; reintentando…' }
        avisar()
        programarReintento(c)
      }
      cliente.onerror = (e) => console.warn(`[zenpas] MCP ${nombreServidor}:`, e?.message ?? e)
      avisar()
    } catch (e) {
      if (gen !== c.generacion) return
      const detalle = c.ultimoStderr.trim().split(/\r?\n/).slice(-2).join(' ')
      const cli = c.cliente
      c.cliente = null
      if (cli) {
        cli.onclose = undefined
        await cli.close().catch(() => undefined)
      }
      c.herramientas = []
      c.estado = { id: c.config.id, connected: false, tools: [], error: `${(e as Error).message}${detalle ? ` — ${detalle.slice(0, 300)}` : ''}` }
      avisar()
      programarReintento(c)
    }
  }

  return {
    async sincronizar(servidores) {
      if (cerrado) return
      configurados = Array.isArray(servidores) ? servidores.filter((s) => s && typeof s.id === 'string') : []
      const activos = new Map(configurados.filter((s) => s.enabled && (s.command || s.url)).map((s) => [s.id, s]))
      const tareas: Promise<void>[] = []
      for (const [id, c] of conexiones) {
        const nueva = activos.get(id)
        if (!nueva || firmaDe(nueva) !== c.firma) {
          conexiones.delete(id)
          tareas.push(desconectar(c))
        }
      }
      await Promise.all(tareas)
      for (const [id, s] of activos) {
        if (conexiones.has(id)) {
          conexiones.get(id)!.config = s
          continue
        }
        const c: Conexion = { config: s, firma: firmaDe(s), cliente: null, estado: { id, connected: false, tools: [], error: 'Conectando…' }, herramientas: [], intentos: 0, reintento: null, generacion: 0, ultimoStderr: '' }
        conexiones.set(id, c)
        void conectar(c)
      }
      avisar()
    },
    status() {
      return configurados.map((s) => {
        const c = conexiones.get(s.id)
        if (c) return { ...c.estado, tools: [...c.estado.tools] }
        return { id: s.id, connected: false, tools: [], error: s.enabled ? 'Falta el comando o la URL.' : 'Desactivado' }
      })
    },
    async reconnect(id) {
      const s = configurados.find((x) => x.id === id)
      if (!s) return { id, connected: false, tools: [], error: 'No existe ese servidor MCP.' }
      if (!s.enabled) return { id, connected: false, tools: [], error: 'El servidor está desactivado.' }
      let c = conexiones.get(id)
      if (!c) {
        c = { config: s, firma: firmaDe(s), cliente: null, estado: { id, connected: false, tools: [] }, herramientas: [], intentos: 0, reintento: null, generacion: 0, ultimoStderr: '' }
        conexiones.set(id, c)
      }
      c.intentos = 0
      await conectar(c)
      return { ...c.estado, tools: [...c.estado.tools] }
    },
    herramientas: () => [...conexiones.values()].flatMap((c) => (c.estado.connected ? c.herramientas : [])),
    async cerrar() {
      cerrado = true
      await Promise.all([...conexiones.values()].map((c) => desconectar(c)))
      conexiones.clear()
    }
  }
}
