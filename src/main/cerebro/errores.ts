/**
 * Errores de proveedores de IA con mensajes claros en español para el usuario.
 */
import type { ProviderConfig } from '@shared/types'

export type ProviderErrorCode =
  | 'auth' // 401/403: clave inválida o sin permisos
  | 'payment' // 402: sin créditos
  | 'not-found' // 404: modelo o endpoint inexistente
  | 'rate-limit' // 429
  | 'server' // 5xx
  | 'network' // conexión rechazada, DNS, etc.
  | 'timeout'
  | 'tools-unsupported' // el modelo no admite herramientas
  | 'bad-request' // 400 genérico
  | 'config' // falta clave, modelo, etc.
  | 'aborted' // cancelado por el usuario
  | 'unknown'

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly status?: number
  /** detalle técnico (cuerpo de la respuesta, código de sistema…) */
  readonly detail?: string

  constructor(code: ProviderErrorCode, message: string, opts: { status?: number; detail?: string; cause?: unknown } = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined)
    this.name = 'ProviderError'
    this.code = code
    this.status = opts.status
    this.detail = opts.detail
  }

  /** errores por los que tiene sentido probar otro proveedor */
  get isConnectivity(): boolean {
    return this.code === 'network' || this.code === 'timeout' || this.code === 'server' || this.code === 'rate-limit'
  }
}

export function isAbortError(e: unknown): boolean {
  if (e instanceof ProviderError) return e.code === 'aborted'
  const name = (e as { name?: string } | null)?.name
  return name === 'AbortError'
}

/** Busca un código de sistema (ECONNREFUSED…) en la cadena de causas de un error de fetch. */
export function systemErrorCode(e: unknown, depth = 0): string | undefined {
  if (!e || typeof e !== 'object' || depth > 5) return undefined
  const err = e as { code?: unknown; cause?: unknown; errors?: unknown[] }
  if (typeof err.code === 'string' && /^E[A-Z_]+$/.test(err.code)) return err.code
  if (err.cause) {
    const c = systemErrorCode(err.cause, depth + 1)
    if (c) return c
  }
  if (Array.isArray(err.errors)) {
    for (const sub of err.errors) {
      const c = systemErrorCode(sub, depth + 1)
      if (c) return c
    }
  }
  return undefined
}

const ROOTS_LOCALES: Partial<Record<ProviderConfig['kind'], string>> = {
  ollama: 'Ollama no está en ejecución. Ábrelo (o deja que Zenpas lo inicie) y vuelve a intentarlo.',
  lmstudio:
    'LM Studio no está en ejecución o su servidor local está apagado. En LM Studio ve a "Developer" y pulsa "Start Server".',
  omniroute: 'OmniRoute no está en ejecución en localhost:20128. Inícialo y vuelve a intentarlo.',
  custom: 'El servidor personalizado no responde. Revisa la URL base en Ajustes.'
}

/** Convierte un fallo de red de fetch en un ProviderError con mensaje amigable. */
export function networkError(e: unknown, provider: Pick<ProviderConfig, 'kind' | 'name'>): ProviderError {
  if (e instanceof ProviderError) return e
  if (isAbortError(e)) return new ProviderError('aborted', 'Respuesta detenida.', { cause: e })
  const code = systemErrorCode(e)
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    const local = ROOTS_LOCALES[provider.kind]
    if (code === 'ECONNREFUSED' && local) return new ProviderError('network', local, { detail: code, cause: e })
    return new ProviderError('network', `No se pudo conectar con ${provider.name} (${code}).`, { detail: code, cause: e })
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new ProviderError('network', `Sin conexión a internet o no se encuentra el servidor de ${provider.name}.`, {
      detail: code,
      cause: e
    })
  }
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    return new ProviderError('timeout', `${provider.name} no respondió a tiempo.`, { detail: code, cause: e })
  }
  if (code && /CERT|SSL|TLS/.test(code)) {
    return new ProviderError('network', `Error de certificado al conectar con ${provider.name} (${code}).`, { detail: code, cause: e })
  }
  const msg = e instanceof Error ? e.message : String(e)
  return new ProviderError('network', `No se pudo conectar con ${provider.name}: ${msg}`, { detail: code ?? msg, cause: e })
}

/** Extrae el mensaje de error de un cuerpo JSON típico ({error:{message}} / {error:"..."} / {message}). */
export function extractErrorMessage(body: string): string {
  const t = body.trim()
  if (!t) return ''
  try {
    const j = JSON.parse(t) as Record<string, unknown>
    const err = j['error']
    if (typeof err === 'string') return err
    if (err && typeof err === 'object') {
      const m = (err as Record<string, unknown>)['message']
      if (typeof m === 'string') return m
    }
    if (typeof j['message'] === 'string') return j['message'] as string
    if (typeof j['detail'] === 'string') return j['detail'] as string
  } catch {
    /* no es JSON */
  }
  return t.slice(0, 300)
}

const TOOLS_UNSUPPORTED_RE =
  /(does not support tools|doesn't support tools|tools? (are |is )?not supported|not support(ed)? (for )?(tool|function)|tool[_ ]?(use|calling|choice)? .*not supported|unsupported.*(tool|function)|no endpoints found that support tool)/i

export function looksLikeToolsUnsupported(message: string): boolean {
  return TOOLS_UNSUPPORTED_RE.test(message)
}

/** Convierte una respuesta HTTP no exitosa en un ProviderError con mensaje amigable. */
export function httpError(
  status: number,
  body: string,
  provider: Pick<ProviderConfig, 'kind' | 'name'>,
  model?: string
): ProviderError {
  const detail = extractErrorMessage(body)
  const name = provider.name
  const suffix = detail ? ` Detalle: ${detail}` : ''
  if ((status === 400 || status === 404 || status === 422 || status === 500) && looksLikeToolsUnsupported(detail)) {
    return new ProviderError('tools-unsupported', model ? `El modelo "${model}" no admite herramientas.` : 'El modelo no admite herramientas.', {
      status,
      detail
    })
  }
  if (status === 401) return new ProviderError('auth', `La clave API de ${name} es inválida o ha caducado (401). Revísala en Ajustes.`, { status, detail })
  if (status === 403) return new ProviderError('auth', `${name} rechazó la petición: clave inválida o sin permisos para este modelo (403).${suffix}`, { status, detail })
  if (status === 402) return new ProviderError('payment', `Tu cuenta de ${name} no tiene créditos suficientes (402).`, { status, detail })
  if (status === 404 && /model ['"]?[^'"]*['"]? not found|model .* not found, try pulling/i.test(detail)) {
    // Ollama: el modelo configurado no está descargado (p. ej. se borró o se cambió de instalación)
    return new ProviderError(
      'not-found',
      `El modelo "${model || 'elegido'}" no está instalado en ${name}. Descárgalo o elige otro en Ajustes > Cerebro > ${name} (te recomiendo qwen3.5:4b, o qwen3.5:9b con una tarjeta de 8 GB).`,
      { status, detail }
    )
  }
  if (status === 404) {
    const what = model ? `El modelo "${model}" no existe en ${name}` : `${name} no reconoce la dirección solicitada`
    return new ProviderError('not-found', `${what} (404). Elige otro modelo o revisa la URL base.${suffix}`, { status, detail })
  }
  if (status === 408) return new ProviderError('timeout', `${name} no respondió a tiempo (408).`, { status, detail })
  if (status === 413) return new ProviderError('bad-request', `La conversación es demasiado larga para ${name} (413). Empieza una nueva.`, { status, detail })
  if (status === 429) return new ProviderError('rate-limit', `Límite de peticiones alcanzado en ${name} (429). Espera un momento e inténtalo de nuevo.`, { status, detail })
  if (status >= 500) return new ProviderError('server', `${name} tiene problemas ahora mismo (error ${status}).${suffix}`, { status, detail })
  if (status === 400 && /context|too long|maximum.*tokens|token limit/i.test(detail)) {
    return new ProviderError('bad-request', `La conversación supera el contexto del modelo en ${name}. Empieza una nueva.${suffix}`, { status, detail })
  }
  return new ProviderError(status === 400 ? 'bad-request' : 'unknown', `${name} devolvió un error (${status}).${suffix}`, { status, detail })
}

/** Mensaje final para mostrar al usuario a partir de cualquier error. */
export function userMessage(e: unknown): string {
  if (e instanceof ProviderError) return e.message
  if (e instanceof Error) return e.message
  return String(e)
}
