/** Tipos internos del sistema de herramientas. */
import type { JsonSchema, MemoryItem, RiskLevel, ToolResult } from '@shared/types'
import type { MemoryStore, SettingsStore } from '../contratos'
import type { Ejecutor } from './powershell'

/** Contexto que recibe cada herramienta al ejecutarse */
export interface ContextoHerramienta {
  signal: AbortSignal
  conversationId: string
}

export interface Herramienta {
  name: string
  description: string
  parameters: JsonSchema
  risk: RiskLevel
  /** integrada, plugin:<id> o mcp:<servidor> */
  source: string
  /** milisegundos máximos de ejecución (por defecto 30 s) */
  timeoutMs?: number
  /** deshabilitada hasta que el usuario la active expresamente */
  defaultDisabled?: boolean
  /** frase en español para el diálogo de confirmación */
  resumen?(args: Record<string, unknown>): string
  run(args: Record<string, unknown>, ctx: ContextoHerramienta): Promise<ToolResult>
}

/** Servicios del sistema que usan las herramientas (inyectables para pruebas). */
export interface Entorno {
  plataforma: NodeJS.Platform
  ejecutor: Ejecutor
  fetch: typeof fetch
  ahora(): number
  /** carpetas del usuario */
  rutas: {
    inicio: string
    documentos: string
    descargas: string
    escritorio: string
    imagenes: string
    musica: string
    videos: string
  }
  /** carpeta de ejemplos de plugins incluida con la app (o null si no se encuentra) */
  carpetaEjemplosPlugins(): string | null
  /** catálogo de plugins opcionales (Ajustes › Plugins › Explorar) */
  carpetaCatalogoPlugins?(): string | null
  electron: {
    abrirExterno(url: string): Promise<void>
    abrirRuta(ruta: string): Promise<string>
    leerPortapapeles(): Promise<string>
    escribirPortapapeles(texto: string): Promise<void>
    notificar(titulo: string, cuerpo: string): void
    capturarPantalla(): Promise<Buffer>
    /** manda un archivo o carpeta a la papelera de reciclaje (se puede recuperar) */
    aPapelera(ruta: string): Promise<void>
    /**
     * Enseña el resultado de una acción mientras Zenpas trabaja recogido en el orbe: abre el archivo
     * («abrir»), lo señala en el Explorador («señalar») o abre la carpeta donde estaba («carpeta»).
     * Fuera de ese modo no hace nada.
     */
    mostrarTrabajo?(ruta: string, como: 'abrir' | 'señalar' | 'carpeta'): void
  }
}

export interface DependenciasIntegradas {
  entorno: Entorno
  settings: SettingsStore
  memory: MemoryStore
}

export const ok = (content: string, data?: unknown): ToolResult => (data === undefined ? { ok: true, content } : { ok: true, content, data })
export const fallo = (content: string): ToolResult => ({ ok: false, content })
export const SOLO_WINDOWS = 'Esta acción solo está disponible en Windows.'

export type { MemoryItem }
