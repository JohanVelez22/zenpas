/** Llamadas REST autenticadas (Gmail, Google Calendar, Microsoft Graph) con renovación del token ante un 401. */
import type { GestorTokens } from './oauth'
import { ErrorCuenta, type FetchFn } from './tipos'

export interface OpcionesPeticion {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  json?: unknown
  headers?: Record<string, string>
  /** 404 → null en lugar de error */
  nuloSiNoExiste?: boolean
}

export interface ClienteApi {
  pedir<T = unknown>(ruta: string, opc?: OpcionesPeticion): Promise<T>
}

/** Extrae el mensaje de error de las respuestas de Google y de Graph. */
function mensajeError(cuerpo: unknown): string {
  const e = (cuerpo as { error?: unknown })?.error
  if (typeof e === 'string') return e
  if (e && typeof e === 'object') {
    const m = (e as { message?: unknown }).message
    if (typeof m === 'string') return m
  }
  return ''
}

export function crearClienteApi(base: string, tokens: GestorTokens, fetchFn: FetchFn, nombreServicio: string): ClienteApi {
  const intentar = async (url: string, opc: OpcionesPeticion): Promise<Response> => {
    const token = await tokens.token()
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json', ...opc.headers }
    let body: string | undefined
    if (opc.json !== undefined) {
      headers['content-type'] = 'application/json; charset=utf-8'
      body = JSON.stringify(opc.json)
    }
    try {
      return await fetchFn(url, { method: opc.method ?? 'GET', headers, body, signal: AbortSignal.timeout(30_000) })
    } catch (e) {
      throw new ErrorCuenta(`No pude contactar con ${nombreServicio}: ${(e as Error).message}. Revisa tu conexión a internet.`)
    }
  }

  return {
    async pedir<T>(ruta: string, opc: OpcionesPeticion = {}): Promise<T> {
      const u = new URL(ruta.startsWith('https://') ? ruta : base + ruta)
      for (const [k, v] of Object.entries(opc.query ?? {})) if (v !== undefined && v !== '') u.searchParams.set(k, String(v))
      const url = u.toString()
      let res = await intentar(url, opc)
      if (res.status === 401) {
        // el token pudo caducar antes de tiempo o revocarse: se renueva una vez
        tokens.invalidar()
        res = await intentar(url, opc)
      }
      if (res.status === 404 && opc.nuloSiNoExiste) return null as T
      if (res.status === 204 || res.status === 202) return null as T
      const texto = await res.text()
      let cuerpo: unknown = null
      if (texto) {
        try {
          cuerpo = JSON.parse(texto)
        } catch {
          cuerpo = texto
        }
      }
      if (!res.ok) {
        const m = mensajeError(cuerpo).slice(0, 300)
        if (res.status === 401) throw new ErrorCuenta(`${nombreServicio} rechazó la autorización. Vuelve a conectar la cuenta en Ajustes > Correo y calendario.`, true)
        if (res.status === 403)
          throw new ErrorCuenta(
            `${nombreServicio} denegó el acceso${m ? `: ${m}` : ''}. Comprueba que la API está habilitada en tu proyecto y que concediste todos los permisos al conectar la cuenta.`
          )
        if (res.status === 404) throw new ErrorCuenta(`${nombreServicio}: no existe (puede que se haya borrado o que el identificador no sea correcto).`)
        if (res.status === 429) throw new ErrorCuenta(`${nombreServicio} pide esperar un poco (demasiadas peticiones). Inténtalo en unos segundos.`)
        throw new ErrorCuenta(`${nombreServicio} respondió con un error (${res.status})${m ? `: ${m}` : ''}.`)
      }
      return cuerpo as T
    }
  }
}
