/**
 * OAuth 2.0 para apps de escritorio (código de autorización + PKCE + redirección loopback)
 * contra Google y Microsoft (tenant «common»), con renovación automática del access token.
 */
import { desafioS256, generarEstado, generarVerificador } from './pkce'
import { iniciarServidorLoopback } from './loopback'
import { ErrorCuenta, type FetchFn } from './tipos'

export type ProveedorOAuth = 'google' | 'microsoft'

export interface ConfigOAuth {
  nombre: string
  authUrl: string
  tokenUrl: string
  scopes: string[]
  host: '127.0.0.1' | 'localhost'
  /** parámetros extra de la URL de autorización */
  extra: Record<string, string>
}

export const CONFIG_OAUTH: Record<ProveedorOAuth, ConfigOAuth> = {
  google: {
    nombre: 'Google',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/calendar.events'
    ],
    host: '127.0.0.1',
    // offline + consent: Google entrega siempre un refresh token
    extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' }
  },
  microsoft: {
    nombre: 'Microsoft',
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['offline_access', 'Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', 'User.Read'],
    host: 'localhost',
    extra: { prompt: 'select_account', response_mode: 'query' }
  }
}

export interface CredencialesCliente {
  clientId: string
  /** Google lo exige para clientes de escritorio aunque no sea realmente secreto; Microsoft (cliente público) no */
  clientSecret?: string
}

export interface Tokens {
  accessToken: string
  /** milisegundos epoch en que caduca */
  expiraEn: number
  refreshToken?: string
}

export function construirUrlAutorizacion(cfg: ConfigOAuth, clientId: string, redirectUri: string, state: string, desafio: string): string {
  const u = new URL(cfg.authUrl)
  const p = u.searchParams
  p.set('client_id', clientId)
  p.set('redirect_uri', redirectUri)
  p.set('response_type', 'code')
  p.set('scope', cfg.scopes.join(' '))
  p.set('state', state)
  p.set('code_challenge', desafio)
  p.set('code_challenge_method', 'S256')
  for (const [k, v] of Object.entries(cfg.extra)) p.set(k, v)
  return u.toString()
}

interface RespuestaToken {
  access_token?: string
  expires_in?: number | string
  refresh_token?: string
  error?: string
  error_description?: string
}

/** Traduce los errores del endpoint de tokens a un mensaje comprensible. */
function errorToken(cfg: ConfigOAuth, estado: number, r: RespuestaToken): ErrorCuenta {
  const codigo = r.error ?? `HTTP ${estado}`
  const desc = (r.error_description ?? '').split('\n')[0].slice(0, 240)
  if (codigo === 'invalid_grant')
    return new ErrorCuenta(`${cfg.nombre} ya no acepta la autorización guardada (caducó o se revocó). Quita la cuenta y vuelve a conectarla en Ajustes > Correo y calendario.`, true)
  if (codigo === 'invalid_client' || codigo === 'unauthorized_client')
    return new ErrorCuenta(`${cfg.nombre} rechazó el Client ID o el Client secret. Revísalos en Ajustes > Correo y calendario.${desc ? ` (${desc})` : ''}`)
  return new ErrorCuenta(`Error de ${cfg.nombre} al obtener el token: ${codigo}${desc ? ` — ${desc}` : ''}`)
}

async function pedirToken(cfg: ConfigOAuth, cuerpo: Record<string, string>, fetchFn: FetchFn): Promise<Tokens> {
  let res: Response
  try {
    res = await fetchFn(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(cuerpo).toString(),
      signal: AbortSignal.timeout(30_000)
    })
  } catch (e) {
    throw new ErrorCuenta(`No pude contactar con ${cfg.nombre}: ${(e as Error).message}. Revisa tu conexión a internet.`)
  }
  let datos: RespuestaToken = {}
  try {
    datos = (await res.json()) as RespuestaToken
  } catch {
    /* respuesta no JSON */
  }
  if (!res.ok || !datos.access_token) throw errorToken(cfg, res.status, datos)
  const segundos = Number(datos.expires_in ?? 3600) || 3600
  return { accessToken: datos.access_token, expiraEn: Date.now() + segundos * 1000, refreshToken: datos.refresh_token || undefined }
}

export function intercambiarCodigo(cfg: ConfigOAuth, cred: CredencialesCliente, codigo: string, verificador: string, redirectUri: string, fetchFn: FetchFn): Promise<Tokens> {
  const cuerpo: Record<string, string> = {
    grant_type: 'authorization_code',
    code: codigo,
    client_id: cred.clientId,
    redirect_uri: redirectUri,
    code_verifier: verificador
  }
  if (cred.clientSecret) cuerpo['client_secret'] = cred.clientSecret
  if (cfg.nombre === 'Microsoft') cuerpo['scope'] = cfg.scopes.join(' ')
  return pedirToken(cfg, cuerpo, fetchFn)
}

export function refrescarToken(cfg: ConfigOAuth, cred: CredencialesCliente, refreshToken: string, fetchFn: FetchFn): Promise<Tokens> {
  const cuerpo: Record<string, string> = { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: cred.clientId }
  if (cred.clientSecret) cuerpo['client_secret'] = cred.clientSecret
  if (cfg.nombre === 'Microsoft') cuerpo['scope'] = cfg.scopes.join(' ')
  return pedirToken(cfg, cuerpo, fetchFn)
}

/**
 * Flujo completo en el navegador del sistema: abre la página de permisos, espera la redirección
 * al servidor loopback y canjea el código. Devuelve los tokens (con refresh token).
 */
export async function autorizarEnNavegador(
  proveedor: ProveedorOAuth,
  cred: CredencialesCliente,
  deps: { abrirExterno(url: string): Promise<void>; fetch: FetchFn; signal?: AbortSignal; timeoutMs?: number }
): Promise<Tokens> {
  const cfg = CONFIG_OAUTH[proveedor]
  const verificador = generarVerificador()
  const state = generarEstado()
  const servidor = await iniciarServidorLoopback({ state, host: cfg.host, timeoutMs: deps.timeoutMs })
  const alAbortar = (): void => servidor.cerrar()
  deps.signal?.addEventListener('abort', alAbortar, { once: true })
  try {
    await deps.abrirExterno(construirUrlAutorizacion(cfg, cred.clientId, servidor.redirectUri, state, desafioS256(verificador)))
    const codigo = await servidor.esperarCodigo()
    const tokens = await intercambiarCodigo(cfg, cred, codigo, verificador, servidor.redirectUri, deps.fetch)
    if (!tokens.refreshToken)
      throw new ErrorCuenta(`${cfg.nombre} no devolvió un token de renovación. Quita el acceso de Zenpas en tu cuenta de ${cfg.nombre} y vuelve a conectarla.`)
    return tokens
  } finally {
    deps.signal?.removeEventListener('abort', alAbortar)
    servidor.cerrar()
  }
}

/**
 * Mantiene un access token válido para una cuenta: lo renueva con el refresh token cuando falta
 * menos de un minuto para que caduque y guarda el refresh token nuevo si el proveedor lo rota.
 */
export class GestorTokens {
  private actual: Tokens | null = null
  private enCurso: Promise<string> | null = null

  constructor(
    private readonly cfg: ConfigOAuth,
    private readonly credenciales: () => CredencialesCliente,
    private readonly leerRefresh: () => string | null,
    private readonly guardarRefresh: (token: string) => void,
    private readonly fetchFn: FetchFn,
    private readonly ahora: () => number = Date.now
  ) {}

  /** usar justo después de autorizar para no pedir un token nuevo enseguida */
  sembrar(t: Tokens): void {
    this.actual = t
  }

  invalidar(): void {
    this.actual = null
  }

  async token(): Promise<string> {
    if (this.actual && this.actual.expiraEn - 60_000 > this.ahora()) return this.actual.accessToken
    if (!this.enCurso)
      this.enCurso = this.renovar().finally(() => {
        this.enCurso = null
      })
    return this.enCurso
  }

  private async renovar(): Promise<string> {
    const refresh = this.leerRefresh()
    if (!refresh) throw new ErrorCuenta(`Falta la autorización guardada de ${this.cfg.nombre}. Vuelve a conectar la cuenta en Ajustes > Correo y calendario.`, true)
    const cred = this.credenciales()
    if (!cred.clientId) throw new ErrorCuenta(`Falta el Client ID de ${this.cfg.nombre} en Ajustes > Correo y calendario.`)
    const t = await refrescarToken(this.cfg, cred, refresh, this.fetchFn)
    if (t.refreshToken && t.refreshToken !== refresh) this.guardarRefresh(t.refreshToken)
    // el reloj inyectable manda sobre Date.now() para que las pruebas sean deterministas
    const vida = t.expiraEn - Date.now()
    this.actual = { ...t, expiraEn: this.ahora() + vida }
    return t.accessToken
  }
}
