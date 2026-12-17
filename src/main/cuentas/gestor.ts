/**
 * Gestor de cuentas de correo y calendario: conecta (OAuth o IMAP), guarda los metadatos en
 * dataDir/cuentas.json (sin secretos) y los secretos cifrados con settings.setSecret.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { AccountInfo, ImapAccountInput } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { crearClienteApi } from './http'
import { autorizarEnNavegador, CONFIG_OAUTH, GestorTokens, type CredencialesCliente, type ProveedorOAuth } from './oauth'
import { BASE_CALENDAR, crearCalendarioGoogle, crearCorreoGoogle, perfilGoogle } from './google'
import { crearCalendarioMicrosoft, crearCorreoMicrosoft, perfilMicrosoft } from './microsoft'
import { crearCorreoImap, fabricasReales, probarImapSmtp, type FabricasImap } from './imap'
import { crearCalendarioCalDav, probarCalDav, validarUrlCalDav } from './caldav'
import { esEmailValido } from './mime'
import { ErrorCuenta, type CuentaGuardada, type FetchFn, type ProveedorCalendario, type ProveedorCorreo, type Servicio } from './tipos'

export interface DependenciasCuentas {
  settings: SettingsStore
  dataDir: string
  abrirExterno(url: string): Promise<void>
  fetch?: FetchFn
  ahora?: () => number
  /** inyectable para pruebas */
  fabricasImap?: FabricasImap
}

export interface AccountManager {
  list(): Promise<AccountInfo[]>
  connectOAuth(provider: ProveedorOAuth): Promise<AccountInfo>
  connectImap(input: ImapAccountInput): Promise<AccountInfo>
  remove(id: string): Promise<void>
  /** metadatos en memoria (síncrono, para resúmenes de confirmación) */
  cuentas(): CuentaGuardada[]
  correo(id: string): ProveedorCorreo
  calendario(id: string): ProveedorCalendario | null
  /** recuerda un fallo de autorización para mostrarlo en Ajustes */
  registrarError(id: string, mensaje: string | null): void
}

export const ARCHIVO_CUENTAS = 'cuentas.json'
export const secretoRefresh = (id: string): string => `cuenta:${id}:refresh`
export const secretoContrasena = (id: string): string => `cuenta:${id}:password`
export const SECRETO_GOOGLE = 'google-client-secret'

const RE_HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i
const puerto = z.coerce.number().int().min(1).max(65535)
const esquemaImap = z.object({
  email: z.string().trim().max(254).refine(esEmailValido, 'La dirección de correo no es válida.'),
  password: z.string().min(1, 'Falta la contraseña de aplicación.').max(1024),
  imapHost: z.string().trim().toLowerCase().regex(RE_HOST, 'El servidor IMAP no es válido.'),
  imapPort: puerto,
  smtpHost: z.string().trim().toLowerCase().regex(RE_HOST, 'El servidor SMTP no es válido.'),
  smtpPort: puerto,
  caldavUrl: z.string().trim().max(2000).optional()
})

const esquemaGuardada = z.object({
  id: z.string().regex(/^[a-f0-9]{8,32}$/),
  provider: z.enum(['google', 'microsoft', 'imap']),
  email: z.string(),
  services: z.array(z.enum(['correo', 'calendario'])),
  creada: z.number().catch(0),
  imap: z
    .object({ imapHost: z.string(), imapPort: z.number(), smtpHost: z.string(), smtpPort: z.number(), caldavUrl: z.string().optional() })
    .optional()
})

export function createAccountManager(deps: DependenciasCuentas): AccountManager {
  const { settings } = deps
  const fetchFn: FetchFn = deps.fetch ?? ((...a) => fetch(...a))
  const ahora = deps.ahora ?? Date.now
  const fabricas = deps.fabricasImap ?? fabricasReales
  const ruta = join(deps.dataDir, ARCHIVO_CUENTAS)

  const cargar = (): CuentaGuardada[] => {
    if (!existsSync(ruta)) return []
    try {
      const datos = JSON.parse(readFileSync(ruta, 'utf8')) as unknown
      const lista = Array.isArray(datos) ? datos : []
      return lista.flatMap((c) => {
        const r = esquemaGuardada.safeParse(c)
        return r.success ? [r.data as CuentaGuardada] : []
      })
    } catch {
      return []
    }
  }
  let cuentas = cargar()
  const errores = new Map<string, string>()
  const correos = new Map<string, ProveedorCorreo>()
  const calendarios = new Map<string, ProveedorCalendario | null>()
  let oauthEnCurso: AbortController | null = null

  const guardar = (): void => {
    mkdirSync(deps.dataDir, { recursive: true })
    const tmp = ruta + '.tmp'
    writeFileSync(tmp, JSON.stringify(cuentas, null, 2), 'utf8')
    renameSync(tmp, ruta)
  }

  const info = (c: CuentaGuardada): AccountInfo => {
    const i: AccountInfo = { id: c.id, provider: c.provider, email: c.email, services: [...c.services] }
    const e = errores.get(c.id)
    if (e) i.error = e
    return i
  }

  const credenciales = (p: ProveedorOAuth): CredencialesCliente => {
    const integ = settings.get().integrations ?? { googleClientId: '', microsoftClientId: '' }
    if (p === 'google') return { clientId: (integ.googleClientId ?? '').trim(), clientSecret: settings.getSecret(SECRETO_GOOGLE)?.trim() || undefined }
    return { clientId: (integ.microsoftClientId ?? '').trim() }
  }

  const gestorTokens = (c: { id: string; provider: ProveedorOAuth }): GestorTokens =>
    new GestorTokens(
      CONFIG_OAUTH[c.provider],
      () => credenciales(c.provider),
      () => settings.getSecret(secretoRefresh(c.id)) || null,
      (t) => settings.setSecret(secretoRefresh(c.id), t),
      fetchFn,
      ahora
    )

  const buscar = (id: string): CuentaGuardada => {
    const c = cuentas.find((x) => x.id === id)
    if (!c) throw new ErrorCuenta('Esa cuenta ya no está conectada.')
    return c
  }

  const construir = (c: CuentaGuardada): void => {
    if (c.provider === 'imap') {
      const datos = c.imap
      if (!datos) throw new ErrorCuenta('Faltan los datos del servidor de esta cuenta. Vuelve a conectarla.')
      const pass = (): string | null => settings.getSecret(secretoContrasena(c.id)) || null
      correos.set(c.id, crearCorreoImap({ ...datos, email: c.email }, pass, fabricas))
      calendarios.set(c.id, datos.caldavUrl ? crearCalendarioCalDav({ url: datos.caldavUrl, usuario: c.email, contrasena: pass, fetch: fetchFn }) : null)
      return
    }
    const tokens = gestorTokens({ id: c.id, provider: c.provider })
    if (c.provider === 'google') {
      const api = crearClienteApi('https://gmail.googleapis.com/', tokens, fetchFn, 'Google')
      correos.set(c.id, crearCorreoGoogle(api, () => ({ email: c.email })))
      calendarios.set(c.id, crearCalendarioGoogle(crearClienteApi(BASE_CALENDAR, tokens, fetchFn, 'Google Calendar')))
    } else {
      const api = crearClienteApi('https://graph.microsoft.com/', tokens, fetchFn, 'Microsoft')
      correos.set(c.id, crearCorreoMicrosoft(api))
      calendarios.set(c.id, crearCalendarioMicrosoft(api))
    }
  }

  const nuevoId = (): string => randomBytes(6).toString('hex')

  /** guarda o reemplaza (misma dirección y proveedor) la cuenta */
  const registrar = (datos: Omit<CuentaGuardada, 'id' | 'creada'>, secreto: { nombre: (id: string) => string; valor: string }): CuentaGuardada => {
    const previa = cuentas.find((c) => c.provider === datos.provider && c.email.toLowerCase() === datos.email.toLowerCase())
    const cuenta: CuentaGuardada = { ...datos, id: previa?.id ?? nuevoId(), creada: previa?.creada ?? ahora() }
    settings.setSecret(secreto.nombre(cuenta.id), secreto.valor)
    cuentas = previa ? cuentas.map((c) => (c.id === previa.id ? cuenta : c)) : [...cuentas, cuenta]
    guardar()
    correos.delete(cuenta.id)
    calendarios.delete(cuenta.id)
    errores.delete(cuenta.id)
    return cuenta
  }

  return {
    async list() {
      return cuentas.map(info)
    },

    async connectOAuth(provider) {
      if (provider !== 'google' && provider !== 'microsoft') throw new ErrorCuenta('Proveedor no válido.')
      const cfg = CONFIG_OAUTH[provider]
      const cred = credenciales(provider)
      if (!cred.clientId) throw new ErrorCuenta(`Falta el Client ID de ${cfg.nombre}. Sigue la guía de Ajustes > Correo y calendario para crearlo.`)
      if (provider === 'google' && !cred.clientSecret) throw new ErrorCuenta('Falta el Client secret de Google. Pégalo junto al Client ID en Ajustes > Correo y calendario.')
      // un solo flujo a la vez: un segundo clic cancela el anterior
      oauthEnCurso?.abort()
      const control = new AbortController()
      oauthEnCurso = control
      try {
        const tokens = await autorizarEnNavegador(provider, cred, { abrirExterno: deps.abrirExterno, fetch: fetchFn, signal: control.signal })
        // gestor provisional para leer el perfil con el token recién obtenido
        let refresh = tokens.refreshToken as string
        const provisional = new GestorTokens(cfg, () => cred, () => refresh, (t) => (refresh = t), fetchFn, ahora)
        provisional.sembrar({ ...tokens, expiraEn: ahora() + Math.max(60_000, tokens.expiraEn - Date.now()) })
        const email =
          provider === 'google'
            ? await perfilGoogle(crearClienteApi('https://gmail.googleapis.com/', provisional, fetchFn, 'Google'))
            : await perfilMicrosoft(crearClienteApi('https://graph.microsoft.com/', provisional, fetchFn, 'Microsoft'))
        const cuenta = registrar({ provider, email, services: ['correo', 'calendario'] }, { nombre: secretoRefresh, valor: refresh })
        return info(cuenta)
      } finally {
        if (oauthEnCurso === control) oauthEnCurso = null
      }
    },

    async connectImap(input) {
      const r = esquemaImap.safeParse(input)
      if (!r.success) throw new ErrorCuenta(r.error.issues[0]?.message ?? 'Datos de la cuenta no válidos.')
      const d = r.data
      const caldavUrl = d.caldavUrl ? validarUrlCalDav(d.caldavUrl).toString() : undefined
      const cfg = { email: d.email, imapHost: d.imapHost, imapPort: d.imapPort, smtpHost: d.smtpHost, smtpPort: d.smtpPort }
      await probarImapSmtp(cfg, d.password, fabricas)
      if (caldavUrl) await probarCalDav({ url: caldavUrl, usuario: d.email, contrasena: () => d.password, fetch: fetchFn })
      const servicios: Servicio[] = caldavUrl ? ['correo', 'calendario'] : ['correo']
      const cuenta = registrar(
        { provider: 'imap', email: d.email, services: servicios, imap: { imapHost: d.imapHost, imapPort: d.imapPort, smtpHost: d.smtpHost, smtpPort: d.smtpPort, caldavUrl } },
        { nombre: secretoContrasena, valor: d.password }
      )
      return info(cuenta)
    },

    async remove(id) {
      const c = cuentas.find((x) => x.id === id)
      if (!c) return
      // el almacén no tiene borrado: se sobrescribe con vacío (getSecret devuelve '' y se trata como ausente)
      settings.setSecret(c.provider === 'imap' ? secretoContrasena(id) : secretoRefresh(id), '')
      cuentas = cuentas.filter((x) => x.id !== id)
      guardar()
      correos.delete(id)
      calendarios.delete(id)
      errores.delete(id)
    },

    cuentas: () => cuentas.map((c) => ({ ...c, services: [...c.services] })),

    correo(id) {
      const c = buscar(id)
      if (!correos.has(id)) construir(c)
      return correos.get(id) as ProveedorCorreo
    },

    calendario(id) {
      const c = buscar(id)
      if (!c.services.includes('calendario')) return null
      if (!calendarios.has(id)) construir(c)
      return calendarios.get(id) ?? null
    },

    registrarError(id, mensaje) {
      if (mensaje) errores.set(id, mensaje)
      else errores.delete(id)
    }
  }
}
