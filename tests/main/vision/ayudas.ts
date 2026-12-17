/** Utilidades para las pruebas de visión (sin red ni Electron). */
import type { Settings } from '@shared/types'
import { ajustesFalsos, carpetaTemporal } from '../herramientas/ayudas'
import type { ImagenPreparada } from '../../../src/main/vision/imagen'

export const PNG_MINIMO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** Procesador falso: devuelve la imagen tal cual como PNG */
export const procesadorFalso = (buf: Buffer): ImagenPreparada => ({ datos: buf, mime: 'image/png', ancho: 1, alto: 1 })

export function ajustesConClaves(inicial: Partial<Settings> = {}, claves: Record<string, string> = {}) {
  const base = ajustesFalsos(carpetaTemporal('zenpas-vision-'), inicial)
  return { ...base, getApiKey: (id: string) => claves[id] ?? null }
}

export interface Llamada {
  url: string
  method: string
  headers: Record<string, string>
  body: any
}

type Ruta = (l: Llamada) => { status?: number; json?: unknown; text?: string } | Error

/** fetch falso que registra las llamadas y responde según la URL */
export function fetchFalso(rutas: Record<string, Ruta>) {
  const llamadas: Llamada[] = []
  const f = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const l: Llamada = {
      url,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    }
    llamadas.push(l)
    const clave = Object.keys(rutas).find((k) => url.includes(k))
    if (!clave) {
      const e = new TypeError('fetch failed') as TypeError & { cause?: unknown }
      e.cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
      throw e
    }
    const r = rutas[clave]!(l)
    if (r instanceof Error) throw r
    const texto = r.text ?? JSON.stringify(r.json ?? {})
    return new Response(texto, { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }
  return { fetch: f as unknown as typeof fetch, llamadas }
}
