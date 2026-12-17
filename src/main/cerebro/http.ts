/**
 * Utilidades HTTP: timeouts de conexión e inactividad combinados con la señal de cancelación del usuario.
 */
import type { ProviderConfig } from '@shared/types'
import { httpError, networkError, ProviderError } from './errores'
import type { FetchLike } from './tipos'

export interface TimedRequest {
  /** señal combinada (usuario + timeout) que hay que pasar a fetch */
  signal: AbortSignal
  /** reinicia el temporizador (llamar al recibir datos) */
  touch(): void
  /** true si el aborto lo provocó el timeout y no el usuario */
  readonly timedOut: boolean
  dispose(): void
}

/**
 * Crea un controlador que aborta si pasan `ms` milisegundos sin actividad o si `parent` se aborta.
 */
export function timedSignal(ms: number, parent?: AbortSignal): TimedRequest {
  const ctrl = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      ctrl.abort(new ProviderError('timeout', 'Tiempo de espera agotado.'))
    }, ms)
  }
  const onParentAbort = (): void => ctrl.abort(parent?.reason)
  if (parent) {
    if (parent.aborted) ctrl.abort(parent.reason)
    else parent.addEventListener('abort', onParentAbort, { once: true })
  }
  arm()
  return {
    signal: ctrl.signal,
    touch: arm,
    get timedOut() {
      return timedOut
    },
    dispose() {
      if (timer) clearTimeout(timer)
      parent?.removeEventListener('abort', onParentAbort)
    }
  }
}

export interface JsonRequestOptions {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
  fetch: FetchLike
  provider: Pick<ProviderConfig, 'kind' | 'name'>
  model?: string
}

/** Petición JSON con timeout y errores amigables. */
export async function requestJson<T>(url: string, opts: JsonRequestOptions): Promise<T> {
  const t = timedSignal(opts.timeoutMs ?? 15_000, opts.signal)
  try {
    let res: Response
    try {
      res = await opts.fetch(url, {
        method: opts.method ?? 'GET',
        headers: { Accept: 'application/json', ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: t.signal
      })
    } catch (e) {
      throw t.timedOut ? new ProviderError('timeout', `${opts.provider.name} no respondió a tiempo.`, { cause: e }) : networkError(e, opts.provider)
    }
    const text = await res.text()
    if (!res.ok) throw httpError(res.status, text, opts.provider, opts.model)
    try {
      return JSON.parse(text) as T
    } catch {
      throw new ProviderError('unknown', `${opts.provider.name} devolvió una respuesta que no es JSON.`, { detail: text.slice(0, 200) })
    }
  } catch (e) {
    if (e instanceof ProviderError) throw e
    throw t.timedOut ? new ProviderError('timeout', `${opts.provider.name} no respondió a tiempo.`, { cause: e }) : networkError(e, opts.provider)
  } finally {
    t.dispose()
  }
}

/** Une una URL base con una ruta sin duplicar barras. */
export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '')
}
