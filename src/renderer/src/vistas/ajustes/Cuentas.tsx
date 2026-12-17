/** Ajustes › Correo y calendario: cuentas de Google, Microsoft o cualquier correo IMAP. */
import { useCallback, useEffect, useState } from 'react'
import type { AccountInfo, AccountProvider, ImapAccountInput } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { Seccion } from '../../componentes/Controles'
import { IconoCalendario, IconoCheck, IconoCorreo, IconoEnlace, IconoEscudo, IconoInfo, IconoPapelera } from '../../componentes/Iconos'
import './cuentas.css'

type Opcion = 'google' | 'microsoft' | 'imap'

const SECRETO_GOOGLE = 'google-client-secret'

const NOMBRE: Record<AccountProvider, string> = { google: 'Google', microsoft: 'Microsoft', imap: 'IMAP' }
const SUBTITULO: Record<AccountProvider, string> = { google: 'Gmail y Google Calendar', microsoft: 'Outlook y Microsoft 365', imap: 'Correo con contraseña de aplicación' }

const msj = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function Logo({ proveedor }: { proveedor: AccountProvider }): React.JSX.Element {
  if (proveedor === 'google')
    return (
      <span className="cuentas-logo google" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20">
          <path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" />
          <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z" />
          <path fill="#FBBC05" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z" />
          <path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6Z" />
        </svg>
      </span>
    )
  if (proveedor === 'microsoft')
    return (
      <span className="cuentas-logo microsoft" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
          <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
          <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
          <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
        </svg>
      </span>
    )
  return (
    <span className="cuentas-logo imap" aria-hidden="true">
      <IconoCorreo tam={19} />
    </span>
  )
}

/* ───────────────────────── Cuentas conectadas ───────────────────────── */

function FilaCuenta({ cuenta, onQuitar }: { cuenta: AccountInfo; onQuitar(): Promise<void> }): React.JSX.Element {
  const [confirmar, setConfirmar] = useState(false)
  const [quitando, setQuitando] = useState(false)
  return (
    <li className={`cuentas-fila ${cuenta.error ? 'con-error' : ''}`}>
      <Logo proveedor={cuenta.provider} />
      <div className="cuentas-fila-texto">
        <span className="cuentas-email">{cuenta.email}</span>
        <span className="cuentas-sub">
          {NOMBRE[cuenta.provider]}
          {cuenta.services.map((s) => (
            <span key={s} className="cuentas-servicio">
              {s === 'correo' ? <IconoCorreo tam={13} /> : <IconoCalendario tam={13} />}
              {s === 'correo' ? 'Correo' : 'Calendario'}
            </span>
          ))}
        </span>
        {cuenta.error && <span className="cuentas-error">{cuenta.error}</span>}
      </div>
      {confirmar ? (
        <div className="cuentas-confirmar">
          <span className="tenue">¿Quitar esta cuenta?</span>
          <button type="button" className="boton fantasma pequeno" onClick={() => setConfirmar(false)} disabled={quitando}>
            Cancelar
          </button>
          <button
            type="button"
            className="boton peligro pequeno"
            disabled={quitando}
            onClick={() => {
              setQuitando(true)
              void onQuitar().finally(() => setQuitando(false))
            }}
          >
            {quitando ? 'Quitando…' : 'Quitar'}
          </button>
        </div>
      ) : (
        <button type="button" className="boton secundario pequeno" onClick={() => setConfirmar(true)} aria-label={`Quitar ${cuenta.email}`}>
          <IconoPapelera tam={14} /> Quitar
        </button>
      )}
    </li>
  )
}

/* ───────────────────────── Guías ───────────────────────── */

function Enlace({ url, children }: { url: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <button type="button" className="cuentas-enlace" onClick={() => void window.zenpas.system.openExternal(url)}>
      {children}
      <IconoEnlace tam={12} />
    </button>
  )
}

function GuiaGoogle(): React.JSX.Element {
  return (
    <ol className="cuentas-pasos">
      <li>
        Entra en <Enlace url="https://console.cloud.google.com/projectcreate">Google Cloud Console</Enlace> con tu cuenta de Google y crea un proyecto nuevo (por ejemplo,
        «Zenpas»). Es gratis.
      </li>
      <li>
        En <b>APIs y servicios › Biblioteca</b>, busca y <b>habilita</b> la <Enlace url="https://console.cloud.google.com/apis/library/gmail.googleapis.com">Gmail API</Enlace> y la{' '}
        <Enlace url="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Calendar API</Enlace>.
      </li>
      <li>
        Abre la <Enlace url="https://console.cloud.google.com/auth/overview">pantalla de consentimiento de OAuth</Enlace>: tipo de usuario <b>Externo</b>, un nombre de app y tu correo
        de asistencia. Deja la app <b>en modo de prueba</b> y, en <b>Público › Usuarios de prueba</b>, añade <b>tu propio correo</b>.
      </li>
      <li>
        En <Enlace url="https://console.cloud.google.com/apis/credentials">Credenciales</Enlace>, pulsa <b>Crear credenciales › ID de cliente de OAuth</b> y elige el tipo de
        aplicación <b>App de escritorio</b>.
      </li>
      <li>
        Copia el <b>ID de cliente</b> y el <b>Secreto del cliente</b>, pégalos aquí abajo y pulsa <b>Conectar</b>. Se abrirá tu navegador: como la app es tuya y está en
        prueba, Google avisará de que no está verificada; pulsa <b>Continuar</b> y acepta los permisos.
      </li>
    </ol>
  )
}

function GuiaMicrosoft(): React.JSX.Element {
  return (
    <ol className="cuentas-pasos">
      <li>
        Entra en el <Enlace url="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">Centro de administración de Microsoft Entra</Enlace> (sirve
        también tu cuenta personal de Outlook) y abre <b>Registros de aplicaciones › Nuevo registro</b>.
      </li>
      <li>
        Ponle un nombre («Zenpas») y en <b>Tipos de cuenta compatibles</b> elige <b>Cuentas de cualquier directorio organizativo y cuentas personales de Microsoft</b>.
      </li>
      <li>
        En <b>URI de redirección</b> elige la plataforma <b>Aplicaciones móviles y de escritorio</b> (cliente público) y escribe <code className="mono">http://localhost</code>.
        Pulsa <b>Registrar</b>.
      </li>
      <li>
        En <b>Permisos de API › Agregar un permiso › Microsoft Graph › Permisos delegados</b>, añade <code className="mono">offline_access</code>,{' '}
        <code className="mono">Mail.ReadWrite</code>, <code className="mono">Mail.Send</code>, <code className="mono">Calendars.ReadWrite</code> y{' '}
        <code className="mono">User.Read</code>.
      </li>
      <li>
        En <b>Información general</b>, copia el <b>Id. de aplicación (cliente)</b>, pégalo aquí abajo y pulsa <b>Conectar</b>. No hace falta ningún secreto.
      </li>
    </ol>
  )
}

/* ───────────────────────── OAuth (Google y Microsoft) ───────────────────────── */

function PanelOAuth({ proveedor, onConectada }: { proveedor: 'google' | 'microsoft'; onConectada(c: AccountInfo): void }): React.JSX.Element {
  const { settings, actualizar, notificar } = useZenpas()
  const integ = settings.integrations ?? { googleClientId: '', microsoftClientId: '' }
  const clientIdGuardado = (proveedor === 'google' ? integ.googleClientId : integ.microsoftClientId) ?? ''
  const [tieneSecreto, setTieneSecreto] = useState<boolean | null>(proveedor === 'google' ? null : true)
  const [clientId, setClientId] = useState(clientIdGuardado)
  const [secreto, setSecreto] = useState('')
  const [editando, setEditando] = useState(false)
  const [conectando, setConectando] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => setClientId(clientIdGuardado), [clientIdGuardado])
  useEffect(() => {
    if (proveedor === 'google') void window.zenpas.settings.hasSecret(SECRETO_GOOGLE).then(setTieneSecreto)
  }, [proveedor])

  const configurado = !!clientIdGuardado && tieneSecreto === true
  const mostrarFormulario = !configurado || editando
  const nombre = NOMBRE[proveedor]
  const idValido = proveedor === 'google' ? /^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId.trim()) : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId.trim())
  const faltaSecreto = proveedor === 'google' && !tieneSecreto && !secreto.trim()

  const conectar = async (): Promise<void> => {
    setError('')
    setConectando(true)
    try {
      if (mostrarFormulario) {
        const id = clientId.trim()
        if (id !== clientIdGuardado) {
          await actualizar({ integrations: { ...integ, [proveedor === 'google' ? 'googleClientId' : 'microsoftClientId']: id } })
        }
        if (proveedor === 'google' && secreto.trim()) {
          await window.zenpas.settings.setSecret(SECRETO_GOOGLE, secreto.trim())
          setSecreto('')
          setTieneSecreto(true)
        }
        setEditando(false)
      }
      const cuenta = await window.zenpas.accounts.connectOAuth(proveedor)
      notificar('exito', `Cuenta conectada: ${cuenta.email}`, 'Ya puedes pedirme tus correos y tu agenda.')
      onConectada(cuenta)
    } catch (e) {
      setError(msj(e))
    } finally {
      setConectando(false)
    }
  }

  return (
    <div className="cuentas-panel">
      {mostrarFormulario ? (
        <>
          <details className="cuentas-guia" open={!clientIdGuardado}>
            <summary>
              <IconoInfo tam={16} />
              {clientIdGuardado ? `Cómo crear las credenciales de ${nombre}` : `Antes de conectar: crea tus credenciales de ${nombre} (unos 5 minutos, una sola vez)`}
            </summary>
            <p className="cuentas-guia-intro">
              {proveedor === 'google'
                ? 'Google no permite que una app de escritorio lea Gmail sin un «ID de cliente» propio. Lo creas tú, en tu cuenta, y solo tú lo usas: Zenpas no comparte tus datos con nadie.'
                : 'Microsoft pide que cada app se registre. Lo registras tú, en tu cuenta, y solo tú lo usas: Zenpas no comparte tus datos con nadie.'}
            </p>
            {proveedor === 'google' ? <GuiaGoogle /> : <GuiaMicrosoft />}
          </details>
          <div className="cuentas-campos">
            <label className="campo">
              <span className="campo-etiqueta">{proveedor === 'google' ? 'ID de cliente (Client ID)' : 'Id. de aplicación (cliente)'}</span>
              <input
                className="entrada mono"
                value={clientId}
                spellCheck={false}
                placeholder={proveedor === 'google' ? '1234567890-abc123.apps.googleusercontent.com' : '00000000-0000-0000-0000-000000000000'}
                onChange={(e) => setClientId(e.target.value)}
              />
              {clientId.trim() && !idValido && (
                <span className="campo-ayuda texto-aviso">
                  {proveedor === 'google' ? 'Debería terminar en «.apps.googleusercontent.com».' : 'Debería tener la forma 00000000-0000-0000-0000-000000000000.'}
                </span>
              )}
            </label>
            {proveedor === 'google' && (
              <label className="campo">
                <span className="campo-etiqueta">Secreto del cliente (Client secret)</span>
                <input
                  className="entrada mono"
                  type="password"
                  value={secreto}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={tieneSecreto ? '•••••••• guardado (escribe para cambiarlo)' : 'GOCSPX-…'}
                  onChange={(e) => setSecreto(e.target.value)}
                />
                <span className="campo-ayuda">Se guarda cifrado en este equipo. En las apps de escritorio Google lo exige aunque no sea realmente secreto.</span>
              </label>
            )}
          </div>
        </>
      ) : (
        <p className="cuentas-listo">
          <IconoCheck tam={16} /> Credenciales de {nombre} configuradas.{' '}
          <button type="button" className="cuentas-enlace" onClick={() => setEditando(true)}>
            Cambiar
          </button>
        </p>
      )}
      <div className="cuentas-acciones">
        <button type="button" className="boton primario" disabled={conectando || (mostrarFormulario && (!idValido || faltaSecreto))} onClick={() => void conectar()}>
          {conectando ? 'Esperando al navegador…' : `Conectar con ${nombre}`}
        </button>
        {conectando && <span className="tenue">Autoriza a Zenpas en la ventana del navegador y vuelve aquí.</span>}
      </div>
      {error && <p className="cuentas-error-bloque">{error}</p>}
      <p className="nota">
        <IconoEscudo tam={15} />
        {proveedor === 'google'
          ? 'Mientras la app esté «en prueba», Google caduca el permiso cada 7 días: si deja de funcionar, vuelve a pulsar Conectar.'
          : 'Las cuentas de trabajo o del colegio pueden necesitar que un administrador apruebe los permisos.'}
      </p>
    </div>
  )
}

/* ───────────────────────── IMAP ───────────────────────── */

interface Preset {
  id: string
  nombre: string
  imapHost: string
  imapPort: number
  smtpHost: string
  smtpPort: number
  ayuda: React.ReactNode
}

const PRESETS: Preset[] = [
  {
    id: 'gmail',
    nombre: 'Gmail (contraseña de aplicación)',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    ayuda: (
      <>
        Activa la verificación en dos pasos y crea una <Enlace url="https://myaccount.google.com/apppasswords">contraseña de aplicación</Enlace>. Para el calendario de Google usa
        mejor la tarjeta Google.
      </>
    )
  },
  {
    id: 'outlook',
    nombre: 'Outlook.com',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp-mail.outlook.com',
    smtpPort: 587,
    ayuda: <>Microsoft ya no acepta contraseñas por IMAP en muchas cuentas. Si falla, usa la tarjeta Microsoft, que además trae el calendario.</>
  },
  {
    id: 'yahoo',
    nombre: 'Yahoo',
    imapHost: 'imap.mail.yahoo.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: 465,
    ayuda: (
      <>
        Genera una <Enlace url="https://login.yahoo.com/account/security">contraseña de aplicación</Enlace> en la seguridad de tu cuenta de Yahoo.
      </>
    )
  },
  {
    id: 'icloud',
    nombre: 'iCloud',
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    ayuda: (
      <>
        Crea una <Enlace url="https://account.apple.com/account/manage">contraseña específica para apps</Enlace> en tu cuenta de Apple.
      </>
    )
  }
]

const VACIO: ImapAccountInput = { email: '', password: '', imapHost: '', imapPort: 993, smtpHost: '', smtpPort: 465, caldavUrl: '' }

function PanelImap({ onConectada }: { onConectada(c: AccountInfo): void }): React.JSX.Element {
  const { notificar } = useZenpas()
  const [f, setF] = useState<ImapAccountInput>(VACIO)
  const [preset, setPreset] = useState<string>('')
  const [conectando, setConectando] = useState(false)
  const [error, setError] = useState('')
  const cambiar = (patch: Partial<ImapAccountInput>): void => setF((x) => ({ ...x, ...patch }))
  const elegido = PRESETS.find((p) => p.id === preset)

  const usarPreset = (p: Preset): void => {
    setPreset(p.id)
    cambiar({ imapHost: p.imapHost, imapPort: p.imapPort, smtpHost: p.smtpHost, smtpPort: p.smtpPort })
  }

  const completo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) && f.password && f.imapHost.trim() && f.smtpHost.trim() && f.imapPort > 0 && f.smtpPort > 0

  const conectar = async (): Promise<void> => {
    setError('')
    setConectando(true)
    try {
      const cuenta = await window.zenpas.accounts.connectImap({ ...f, email: f.email.trim(), caldavUrl: f.caldavUrl?.trim() || undefined })
      notificar('exito', `Cuenta conectada: ${cuenta.email}`, 'La conexión IMAP y SMTP funciona.')
      setF(VACIO)
      setPreset('')
      onConectada(cuenta)
    } catch (e) {
      setError(msj(e))
    } finally {
      setConectando(false)
    }
  }

  const puerto = (v: string): number => Math.max(0, Math.min(65535, Number(v.replace(/\D/g, '')) || 0))

  return (
    <div className="cuentas-panel">
      <div className="cuentas-presets" role="group" aria-label="Rellenar servidores de">
        <span className="tenue">Rellenar para:</span>
        {PRESETS.map((p) => (
          <button key={p.id} type="button" className={`cuentas-chip ${preset === p.id ? 'activo' : ''}`} aria-pressed={preset === p.id} onClick={() => usarPreset(p)}>
            {p.nombre}
          </button>
        ))}
      </div>
      {elegido && <p className="cuentas-ayuda-preset">{elegido.ayuda}</p>}
      <div className="cuentas-rejilla">
        <label className="campo">
          <span className="campo-etiqueta">Correo</span>
          <input className="entrada" type="email" value={f.email} autoComplete="off" spellCheck={false} placeholder="tu@correo.com" onChange={(e) => cambiar({ email: e.target.value })} />
        </label>
        <label className="campo">
          <span className="campo-etiqueta">Contraseña de aplicación</span>
          <input className="entrada mono" type="password" value={f.password} autoComplete="off" placeholder="xxxx xxxx xxxx xxxx" onChange={(e) => cambiar({ password: e.target.value })} />
        </label>
        <label className="campo">
          <span className="campo-etiqueta">Servidor IMAP (recibir)</span>
          <div className="cuentas-servidor">
            <input className="entrada mono" value={f.imapHost} spellCheck={false} placeholder="imap.ejemplo.com" onChange={(e) => cambiar({ imapHost: e.target.value })} />
            <input className="entrada mono cuentas-puerto" inputMode="numeric" aria-label="Puerto IMAP" value={f.imapPort || ''} onChange={(e) => cambiar({ imapPort: puerto(e.target.value) })} />
          </div>
        </label>
        <label className="campo">
          <span className="campo-etiqueta">Servidor SMTP (enviar)</span>
          <div className="cuentas-servidor">
            <input className="entrada mono" value={f.smtpHost} spellCheck={false} placeholder="smtp.ejemplo.com" onChange={(e) => cambiar({ smtpHost: e.target.value })} />
            <input className="entrada mono cuentas-puerto" inputMode="numeric" aria-label="Puerto SMTP" value={f.smtpPort || ''} onChange={(e) => cambiar({ smtpPort: puerto(e.target.value) })} />
          </div>
        </label>
        <label className="campo cuentas-ancho">
          <span className="campo-etiqueta">Calendario CalDAV (opcional)</span>
          <input
            className="entrada mono"
            value={f.caldavUrl ?? ''}
            spellCheck={false}
            placeholder="https://servidor/calendars/usuario/personal/"
            onChange={(e) => cambiar({ caldavUrl: e.target.value })}
          />
          <span className="campo-ayuda">Dirección del calendario concreto (Nextcloud, Fastmail, Zimbra…). Usa el mismo correo y contraseña.</span>
        </label>
      </div>
      <div className="cuentas-acciones">
        <button type="button" className="boton primario" disabled={!completo || conectando} onClick={() => void conectar()}>
          {conectando ? 'Probando la conexión…' : 'Probar y conectar'}
        </button>
        <span className="tenue">Zenpas comprueba IMAP y SMTP antes de guardar. La contraseña se guarda cifrada en este equipo.</span>
      </div>
      {error && <p className="cuentas-error-bloque">{error}</p>}
    </div>
  )
}

/* ───────────────────────── Página ───────────────────────── */

const OPCIONES: { id: Opcion; titulo: string; servicios: string }[] = [
  { id: 'google', titulo: 'Google', servicios: 'Gmail · Calendar' },
  { id: 'microsoft', titulo: 'Microsoft', servicios: 'Outlook · Calendario' },
  { id: 'imap', titulo: 'Otro correo (IMAP)', servicios: 'Correo · CalDAV opcional' }
]

export function AjustesCuentas(): React.JSX.Element {
  const { notificar, settings } = useZenpas()
  const [cuentas, setCuentas] = useState<AccountInfo[] | null>(null)
  const [abierta, setAbierta] = useState<Opcion | null>(null)

  const cargar = useCallback(async () => {
    try {
      setCuentas(await window.zenpas.accounts.list())
    } catch (e) {
      setCuentas([])
      notificar('error', 'No se pudieron leer las cuentas', msj(e))
    }
  }, [notificar])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const conectada = (): void => {
    setAbierta(null)
    void cargar()
  }

  const integ = settings.integrations ?? { googleClientId: '', microsoftClientId: '' }
  const estado = (o: Opcion): string => {
    if (o === 'google') return integ.googleClientId ? 'Listo para conectar' : 'Requiere crear credenciales'
    if (o === 'microsoft') return integ.microsoftClientId ? 'Listo para conectar' : 'Requiere registrar la app'
    return 'Contraseña de aplicación'
  }

  return (
    <>
      <Seccion
        titulo="Correo y calendario"
        descripcion="Pídeme «¿tengo correos nuevos?», «¿qué tengo mañana?» o «agenda una reunión el viernes a las 10». Enviar, responder o borrar siempre te pide confirmación."
      >
        {cuentas === null ? (
          <p className="tenue">Cargando cuentas…</p>
        ) : cuentas.length === 0 ? (
          <div className="cuentas-vacio">
            <IconoCorreo tam={22} />
            <span>Aún no hay cuentas conectadas. Elige una opción aquí abajo.</span>
          </div>
        ) : (
          <ul className="cuentas-lista" aria-label="Cuentas conectadas">
            {cuentas.map((c) => (
              <FilaCuenta
                key={c.id}
                cuenta={c}
                onQuitar={async () => {
                  try {
                    await window.zenpas.accounts.remove(c.id)
                    notificar('exito', `Cuenta quitada: ${c.email}`, 'Se borraron sus credenciales de este equipo.')
                    await cargar()
                  } catch (e) {
                    notificar('error', 'No se pudo quitar la cuenta', msj(e))
                  }
                }}
              />
            ))}
          </ul>
        )}
      </Seccion>

      <Seccion titulo="Conectar una cuenta" descripcion="Los permisos se guardan cifrados en este equipo y puedes quitarlos cuando quieras.">
        <div className="cuentas-opciones" role="tablist" aria-label="Tipo de cuenta">
          {OPCIONES.map((o) => (
            <button
              key={o.id}
              type="button"
              role="tab"
              aria-selected={abierta === o.id}
              className={`cuentas-opcion ${abierta === o.id ? 'activa' : ''}`}
              onClick={() => setAbierta((a) => (a === o.id ? null : o.id))}
            >
              <Logo proveedor={o.id} />
              <span className="cuentas-opcion-texto">
                <span className="cuentas-opcion-titulo">{o.titulo}</span>
                <span className="cuentas-opcion-sub">{o.id === 'imap' ? SUBTITULO.imap : o.servicios}</span>
                <span className={`cuentas-opcion-estado ${o.id !== 'imap' && estado(o.id).startsWith('Listo') ? 'listo' : ''}`}>{estado(o.id)}</span>
              </span>
            </button>
          ))}
        </div>
        {abierta === 'google' && <PanelOAuth key="google" proveedor="google" onConectada={conectada} />}
        {abierta === 'microsoft' && <PanelOAuth key="microsoft" proveedor="microsoft" onConectada={conectada} />}
        {abierta === 'imap' && <PanelImap onConectada={conectada} />}
      </Seccion>
    </>
  )
}
