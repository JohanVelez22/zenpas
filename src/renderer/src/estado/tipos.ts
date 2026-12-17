import type { ChatMessage } from '@shared/types'

export type Vista = 'inicio' | 'conversaciones' | 'contactos' | 'rutinas' | 'memoria' | 'herramientas' | 'registro' | 'ajustes'

export const VISTAS: Vista[] = ['inicio', 'conversaciones', 'contactos', 'rutinas', 'memoria', 'herramientas', 'registro', 'ajustes']

export type PestanaAjustes =
  | 'general'
  | 'cerebro'
  | 'local'
  | 'voz'
  | 'vision'
  | 'celular'
  | 'cuentas'
  | 'seguridad'
  | 'apariencia'
  | 'memoria'
  | 'herramientas'
  | 'plugins'
  | 'mcp'
  | 'acerca'

/** Tarjeta de una herramienta ejecutada durante una respuesta. */
export interface TarjetaHerramienta {
  id: string
  nombre: string
  argumentos: Record<string, unknown>
  estado: 'ejecutando' | 'ok' | 'error'
  resultado?: string
  inicio: number
  fin?: number
}

export interface MensajeUI {
  id: string
  rol: 'user' | 'assistant'
  texto: string
  creado: number
  enCurso?: boolean
  herramientas: TarjetaHerramienta[]
  error?: string
}

/** Convierte el historial guardado (con mensajes de rol "tool") en mensajes de interfaz. */
export function mensajesDesdeHistorial(lista: ChatMessage[]): MensajeUI[] {
  const salida: MensajeUI[] = []
  const porLlamada = new Map<string, TarjetaHerramienta>()
  for (const m of lista) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      const t = m.toolCallId ? porLlamada.get(m.toolCallId) : undefined
      if (t) {
        t.estado = /^error/i.test(m.content) ? 'error' : 'ok'
        t.resultado = m.content
        t.fin = m.createdAt
      }
      continue
    }
    const tarjetas: TarjetaHerramienta[] = (m.toolCalls ?? []).map((c) => {
      const t: TarjetaHerramienta = { id: c.id, nombre: c.name, argumentos: c.arguments, estado: 'ok', inicio: m.createdAt }
      porLlamada.set(c.id, t)
      return t
    })
    const anterior = salida[salida.length - 1]
    // un mensaje del asistente sin texto que solo llamó herramientas se une al siguiente
    if (m.role === 'assistant' && anterior && anterior.rol === 'assistant' && !anterior.texto) {
      anterior.texto = m.content
      anterior.herramientas.push(...tarjetas)
      anterior.id = m.id
      continue
    }
    salida.push({ id: m.id, rol: m.role, texto: m.content, creado: m.createdAt, herramientas: tarjetas })
  }
  return salida
}
