/**
 * Sistema de herramientas de Zenpas: integradas (Windows), plugins y servidores MCP.
 *
 * execute() aplica, en este orden:
 *   1. búsqueda de la herramienta (tolerante a mayúsculas/guiones que inventan algunos modelos);
 *   2. comprobación de que está habilitada;
 *   3. validación y normalización de argumentos contra su JSON Schema;
 *   4. política de confirmación (deps.confirm si riesgo >= settings.confirmFrom; lo peligroso siempre);
 *   5. ejecución con tiempo máximo y cancelación, capturando cualquier excepción;
 *   6. registro de auditoría sin secretos en dataDir/auditoria.log.
 * ctx.confirm se ignora a propósito: la confirmación la decide este módulo con deps.confirm.
 */
import { join } from 'node:path'
import type { CatalogoPlugin, ConfirmationRequest, McpServerStatus, OrbState, PluginInfo, ResultadoInstalacion, Settings, ToolCall, ToolDefinition, ToolResult } from '@shared/types'
import type { MemoryStore, SettingsStore, ToolContext, ToolRegistry } from '../contratos'
import { escribirJsonAtomico, leerJson } from '../memoria/persistencia'
import { crearAuditoria } from './auditoria'
import { crearEntornoReal } from './entorno'
import { crearIntegradas, type Integradas } from './integradas'
import { crearGestorMcp, type FabricaMcp, type GestorMcp } from './mcp'
import { crearGestorPlugins, type GestorPlugins } from './plugins'
import { requiereConfirmacion } from './politica'
import type { Entorno, Herramienta } from './tipos'
import { alinearClaves, validarArgumentos } from './validacion'
export { alinearClaves }

const SIN_PLUGINS: ResultadoInstalacion = { ok: false, mensaje: 'Los plugins aún no están listos.' }

export interface ToolSystem extends ToolRegistry {
  /** todas, incluidas las deshabilitadas (enabled=false) */
  all(): ToolDefinition[]
  /** persiste en settings.disabledTools */
  setEnabled(name: string, enabled: boolean): void
  plugins: {
    list(): PluginInfo[]
    setEnabled(id: string, enabled: boolean): void
    reload(): Promise<PluginInfo[]>
    folder: string
    catalogo(): CatalogoPlugin[]
    instalar(id: string): Promise<ResultadoInstalacion>
    quitar(id: string): Promise<ResultadoInstalacion>
    instalarDesdeCarpeta(carpeta: string): Promise<ResultadoInstalacion>
  }
  mcp: { status(): McpServerStatus[]; reconnect(id: string): Promise<McpServerStatus> }
  init(): Promise<void>
  dispose(): Promise<void>
}

export interface DependenciasToolSystem {
  settings: SettingsStore
  memory: MemoryStore
  setOrb(s: OrbState): void
  confirm(req: Omit<ConfirmationRequest, 'id'>, signal?: AbortSignal): Promise<boolean>
}

/** Opciones extra para pruebas (no forman parte del contrato) */
export interface OpcionesToolSystem {
  entorno?: Entorno
  fabricaMcp?: FabricaMcp
  /** herramientas adicionales (pruebas) */
  extra?: Herramienta[]
}

const TIMEOUT_POR_DEFECTO = 30_000
const MAX_CONTENIDO = 12_000

function definicion(h: Herramienta, enabled: boolean): ToolDefinition {
  return { name: h.name, description: h.description, parameters: h.parameters, risk: h.risk, source: h.source, enabled }
}

function resumenPorDefecto(h: Herramienta, args: Record<string, unknown>): string {
  const texto = JSON.stringify(args)
  return `Ejecutar «${h.name}»${texto && texto !== '{}' ? ` con ${texto.length > 300 ? texto.slice(0, 300) + '…' : texto}` : ''}`
}

export function createToolSystem(deps: DependenciasToolSystem, opciones: OpcionesToolSystem = {}): ToolSystem {
  const { settings, memory } = deps
  const dataDir = settings.dataDir
  // las pruebas inyectan un entorno falso; en la app se usa Electron y el sistema operativo reales
  const entornoCache: Entorno = opciones.entorno ?? crearEntornoReal()
  const auditoria = crearAuditoria(dataDir)

  let integradas: Integradas | null = null
  let gestorPlugins: GestorPlugins | null = null
  let gestorMcp: GestorMcp | null = null
  let iniciado = false
  let quitarEscucha: (() => void) | null = null

  const prepararSincrono = (): void => {
    if (integradas) return
    integradas = crearIntegradas({ entorno: entornoCache, settings, memory })
    gestorPlugins = crearGestorPlugins({ dataDir, entorno: entornoCache, settings })
    gestorMcp = crearGestorMcp({ fabrica: opciones.fabricaMcp })
    aplicarDeshabilitadasPorDefecto()
  }

  /**
   * Las herramientas marcadas defaultDisabled (p. ej. ejecutar_powershell) se añaden a disabledTools
   * la primera vez que se ven. Se apunta en herramientas-estado.json para respetar después la decisión
   * del usuario si la activa.
   */
  const aplicarDeshabilitadasPorDefecto = (): void => {
    const archivo = join(dataDir, 'herramientas-estado.json')
    const estado = leerJson<{ predeterminadasAplicadas?: string[] }>(archivo, {})
    const aplicadas = new Set(estado.predeterminadasAplicadas ?? [])
    const nuevas = (integradas?.herramientas ?? []).filter((h) => h.defaultDisabled && !aplicadas.has(h.name)).map((h) => h.name)
    if (!nuevas.length) return
    const actuales = settings.get().disabledTools ?? []
    const añadir = nuevas.filter((n) => !actuales.includes(n))
    if (añadir.length) settings.update({ disabledTools: [...actuales, ...añadir] })
    for (const n of nuevas) aplicadas.add(n)
    try {
      escribirJsonAtomico(archivo, { predeterminadasAplicadas: [...aplicadas] })
    } catch (e) {
      console.warn('[zenpas] no se pudo guardar el estado de herramientas', e)
    }
  }

  // todo queda listo al momento para que list()/all() funcionen antes de init()
  prepararSincrono()

  const todas = (): Herramienta[] => {
    const lista = [...(integradas?.herramientas ?? []), ...(opciones.extra ?? []), ...(gestorPlugins?.herramientas() ?? []), ...(gestorMcp?.herramientas() ?? [])]
    // nombres únicos: gana la primera (las integradas tienen prioridad)
    const vistos = new Set<string>()
    return lista.filter((h) => (vistos.has(h.name) ? false : (vistos.add(h.name), true)))
  }
  const deshabilitadas = (): Set<string> => new Set(settings.get().disabledTools ?? [])

  const buscar = (nombre: string): Herramienta | undefined => {
    const lista = todas()
    const exacta = lista.find((h) => h.name === nombre)
    if (exacta) return exacta
    const norm = (s: string): string => s.toLowerCase().replace(/[-\s.]/g, '_')
    return lista.find((h) => norm(h.name) === norm(nombre))
  }

  const ejecutar = async (call: ToolCall, ctx: ToolContext): Promise<ToolResult> => {
    const inicio = Date.now()
    const nombre = typeof call?.name === 'string' ? call.name.trim() : ''
    const h = nombre ? buscar(nombre) : undefined
    if (!h) {
      const disponibles = todas()
        .filter((x) => !deshabilitadas().has(x.name))
        .map((x) => x.name)
        .slice(0, 40)
      return { ok: false, content: `La herramienta «${nombre || '(sin nombre)'}» no existe. Disponibles: ${disponibles.join(', ')}.` }
    }
    const registrar = (r: ToolResult, confirmacion: 'no-necesaria' | 'aprobada' | 'rechazada', args: Record<string, unknown>): ToolResult => {
      auditoria.registrar({
        herramienta: h.name,
        origen: h.source,
        riesgo: h.risk,
        argumentos: args,
        confirmacion,
        ok: r.ok,
        ms: Date.now() - inicio,
        error: r.ok ? undefined : r.content.slice(0, 300),
        longitudResultado: r.content.length
      })
      return r
    }
    const argsOriginales = (call.arguments ?? {}) as Record<string, unknown>
    if (deshabilitadas().has(h.name))
      return registrar({ ok: false, content: `La herramienta «${h.name}» está desactivada. El usuario puede activarla en Ajustes › Herramientas.` }, 'no-necesaria', argsOriginales)

    const v = validarArgumentos(h.parameters, alinearClaves(h.parameters, call.arguments))
    if (!v.ok) return registrar({ ok: false, content: `Argumentos no válidos para «${h.name}»: ${v.errores.join('; ')}.` }, 'no-necesaria', argsOriginales)
    const args = v.valor

    let confirmacion: 'no-necesaria' | 'aprobada' | 'rechazada' = 'no-necesaria'
    if (requiereConfirmacion(h.risk, settings.get().confirmFrom)) {
      let aprobada = false
      try {
        let resumen: string
        try {
          resumen = h.resumen ? h.resumen(args) : resumenPorDefecto(h, args)
        } catch {
          resumen = resumenPorDefecto(h, args)
        }
        aprobada = await deps.confirm({ tool: h.name, risk: h.risk, summary: resumen, arguments: args }, ctx?.signal)
      } catch {
        aprobada = false
      }
      confirmacion = aprobada ? 'aprobada' : 'rechazada'
      if (!aprobada) return registrar({ ok: false, content: 'El usuario no autorizó esta acción esta vez. No la repitas en esta respuesta; si más adelante la vuelve a pedir, hazla de nuevo (se le volverá a preguntar).' }, confirmacion, args)
    }
    if (ctx?.signal?.aborted) return registrar({ ok: false, content: 'Cancelado.' }, confirmacion, args)

    const controlador = new AbortController()
    let porTiempo = false
    const alAbortar = (): void => controlador.abort()
    ctx?.signal?.addEventListener('abort', alAbortar, { once: true })
    const limite = h.timeoutMs ?? TIMEOUT_POR_DEFECTO
    const reloj = setTimeout(() => {
      porTiempo = true
      controlador.abort()
    }, limite)
    try {
      deps.setOrb('ejecutando')
    } catch {
      /* la interfaz puede no estar lista */
    }
    let alCancelar: (() => void) | undefined
    try {
      const resultado = await Promise.race([
        h.run(args, { signal: controlador.signal, conversationId: ctx?.conversationId ?? '' }),
        new Promise<ToolResult>((resolve) => {
          alCancelar = () => resolve({ ok: false, content: 'Cancelado.' })
          controlador.signal.addEventListener('abort', alCancelar, { once: true })
        })
      ]).then((r) =>
        // si venció el tiempo o se canceló, ese es el resultado aunque la herramienta respondiera a la vez
        controlador.signal.aborted
          ? { ok: false, content: porTiempo ? `«${h.name}» tardó demasiado (más de ${Math.round(limite / 1000)} s) y se canceló.` : 'Cancelado.' }
          : r
      )
      const r: ToolResult = {
        ...resultado,
        ok: Boolean(resultado?.ok),
        content: typeof resultado?.content === 'string' ? (resultado.content.length > MAX_CONTENIDO ? resultado.content.slice(0, MAX_CONTENIDO) + '… (recortado)' : resultado.content) : String(resultado?.content ?? '')
      }
      return registrar(r, confirmacion, args)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return registrar({ ok: false, content: `Error al ejecutar «${h.name}»: ${msg || 'error desconocido'}` }, confirmacion, args)
    } finally {
      clearTimeout(reloj)
      if (alCancelar) controlador.signal.removeEventListener('abort', alCancelar)
      ctx?.signal?.removeEventListener('abort', alAbortar)
      try {
        deps.setOrb('pensando')
      } catch {
        /* sin interfaz */
      }
    }
  }

  return {
    list() {
      const off = deshabilitadas()
      return todas()
        .filter((h) => !off.has(h.name))
        .map((h) => definicion(h, true))
    },
    all() {
      const off = deshabilitadas()
      return todas().map((h) => definicion(h, !off.has(h.name)))
    },
    execute: ejecutar,
    setEnabled(name, enabled) {
      const actuales = settings.get().disabledTools ?? []
      const siguiente = enabled ? actuales.filter((n) => n !== name) : actuales.includes(name) ? actuales : [...actuales, name]
      if (siguiente.length !== actuales.length) settings.update({ disabledTools: siguiente })
    },
    plugins: {
      list: () => gestorPlugins?.list() ?? [],
      setEnabled: (id, enabled) => gestorPlugins?.setEnabled(id, enabled),
      reload: async () => (gestorPlugins ? gestorPlugins.reload() : []),
      catalogo: () => gestorPlugins?.catalogo() ?? [],
      instalar: async (id) => (gestorPlugins ? gestorPlugins.instalar(id) : SIN_PLUGINS),
      quitar: async (id) => (gestorPlugins ? gestorPlugins.quitar(id) : SIN_PLUGINS),
      instalarDesdeCarpeta: async (c) => (gestorPlugins ? gestorPlugins.instalarDesdeCarpeta(c) : SIN_PLUGINS),
      get folder() {
        return gestorPlugins?.folder ?? join(dataDir, 'plugins')
      }
    },
    mcp: {
      status: () => gestorMcp?.status() ?? [],
      reconnect: async (id) => (gestorMcp ? gestorMcp.reconnect(id) : { id, connected: false, tools: [], error: 'El sistema de herramientas aún no se ha iniciado.' })
    },
    async init() {
      if (iniciado) return
      iniciado = true
      integradas!.iniciar()
      try {
        gestorPlugins!.copiarEjemplos()
      } catch (e) {
        console.warn('[zenpas] plugins de ejemplo', e)
      }
      await gestorPlugins!.reload().catch((e) => console.warn('[zenpas] error cargando plugins', e))
      let firmaMcp = JSON.stringify(settings.get().mcpServers ?? [])
      quitarEscucha = settings.onChange((s: Settings) => {
        const f = JSON.stringify(s.mcpServers ?? [])
        if (f === firmaMcp) return
        firmaMcp = f
        void gestorMcp?.sincronizar(s.mcpServers ?? []).catch((e) => console.warn('[zenpas] MCP', e))
      })
      // MCP en segundo plano: un servidor lento no debe retrasar el arranque
      void gestorMcp!.sincronizar(settings.get().mcpServers ?? []).catch((e) => console.warn('[zenpas] MCP', e))
    },
    async dispose() {
      quitarEscucha?.()
      quitarEscucha = null
      integradas?.detener()
      await gestorMcp?.cerrar().catch(() => undefined)
    }
  }
}

