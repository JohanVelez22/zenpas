/**
 * Ajustes › Celular: controlar Zenpas desde el celular.
 *  - En casa (Wi-Fi): web móvil servida por HTTPS en la red local, emparejada con QR o código.
 *  - Fuera de casa (Telegram): bot propio del usuario.
 */
import { useEffect, useState } from 'react'
import type { PairingInfo, RemoteStatus, Settings } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { fechaRelativa } from '../../estado/utilidades'
import { CampoTexto, Fila, Interruptor, Seccion } from '../../componentes/Controles'
import { IconoAlerta, IconoCelular, IconoCopiar, IconoEscudo, IconoLlave, IconoPapelera, IconoTelegram, IconoWifi } from '../../componentes/Iconos'
import './celular.css'

const SECRETO_TELEGRAM = 'telegram-bot'
const ESTADO_VACIO: RemoteStatus = { lan: { running: false, urls: [], devices: [] }, telegram: { running: false } }

function useEstadoRemoto(): RemoteStatus {
  const [estado, setEstado] = useState<RemoteStatus>(ESTADO_VACIO)
  useEffect(() => {
    let vivo = true
    void window.zenpas.remote.status().then((s) => vivo && setEstado(s))
    const quitar = window.zenpas.remote.onStatus((s) => setEstado(s))
    return () => {
      vivo = false
      quitar()
    }
  }, [])
  return estado
}

function useCuentaAtras(hasta: number | null): number {
  const [ahora, setAhora] = useState(Date.now())
  useEffect(() => {
    if (!hasta) return
    const t = setInterval(() => setAhora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [hasta])
  return hasta ? Math.max(0, hasta - ahora) : 0
}

const mmss = (ms: number): string => {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const codigoBonito = (c: string): string => `${c.slice(0, 3)} ${c.slice(3)}`

/** Panel con el QR grande, el código, la URL y la cuenta atrás. */
function PanelEmparejar({ info, onOtro, onCerrar, modo }: { info: PairingInfo; onOtro(): void; onCerrar(): void; modo: 'lan' | 'telegram' }): React.JSX.Element {
  const { notificar } = useZenpas()
  const resta = useCuentaAtras(info.expiresAt)
  const caducado = resta <= 0
  const total = 5 * 60_000
  const copiar = (texto: string, que: string): void => {
    void navigator.clipboard?.writeText(texto).then(
      () => notificar('info', `${que} copiado`),
      () => notificar('error', 'No se pudo copiar')
    )
  }
  return (
    <div className={`emparejar-panel ${caducado ? 'caducado' : ''} ${modo === 'telegram' ? 'solo-codigo' : ''}`} role="region" aria-label="Emparejar celular">
      {modo === 'lan' && (
        <div className="emparejar-qr">
          {info.qr ? <img src={info.qr} alt="Código QR para abrir Zenpas en el celular" /> : <div className="qr-vacio">QR no disponible</div>}
          {caducado && <div className="qr-caducado">Caducó</div>}
        </div>
      )}
      <div className="emparejar-datos">
        {modo === 'lan' ? (
          <ol className="pasos">
            <li>
              Con el celular en <b>el mismo Wi-Fi</b>, abre la cámara y escanea el código.
            </li>
            <li>
              Verás un aviso de <b>conexión no privada</b>. Es normal: toca <b>Configuración avanzada › Continuar</b> (en iPhone: <b>Mostrar detalles › Visitar este sitio web</b>).
            </li>
            <li>Listo. Para tenerlo a mano, usa «Añadir a pantalla de inicio».</li>
          </ol>
        ) : (
          <p className="pasos-telegram">
            Escríbele a tu bot desde tu cuenta de Telegram: <code className="mono">/vincular {info.code}</code>
          </p>
        )}
        <div className="emparejar-codigo">
          <span className="tenue">{modo === 'lan' ? 'o escribe este código en el celular' : 'Código'}</span>
          <strong className="mono" aria-label={`Código ${info.code.split('').join(' ')}`}>
            {codigoBonito(info.code)}
          </strong>
        </div>
        {modo === 'lan' && (
          <div className="emparejar-url">
            <code className="mono recortar" title={info.url}>
              {info.url.replace(/\?p=.*/, '')}
            </code>
            <button type="button" className="boton fantasma pequeno" onClick={() => copiar(info.url, 'Enlace')} aria-label="Copiar enlace">
              <IconoCopiar tam={14} /> Copiar enlace
            </button>
          </div>
        )}
        <div className="emparejar-tiempo">
          <div className="barra-tiempo" aria-hidden="true">
            <span style={{ width: `${(resta / total) * 100}%` }} />
          </div>
          <span className="mono">{caducado ? 'Caducado' : `Caduca en ${mmss(resta)}`}</span>
        </div>
        <div className="fila-botones">
          <button type="button" className="boton secundario pequeno" onClick={onOtro}>
            Generar otro
          </button>
          <button type="button" className="boton fantasma pequeno" onClick={onCerrar}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  )
}

function SeccionLan({ estado, remote, cambiar }: { estado: RemoteStatus; remote: Settings['remote']; cambiar(p: Partial<Settings['remote']>): void }): React.JSX.Element {
  const { notificar } = useZenpas()
  const [info, setInfo] = useState<PairingInfo | null>(null)
  const [generando, setGenerando] = useState(false)
  const [quitando, setQuitando] = useState<string | null>(null)
  const lan = estado.lan

  const emparejar = async (): Promise<void> => {
    setGenerando(true)
    try {
      setInfo(await window.zenpas.remote.pair())
    } catch (e) {
      notificar('error', 'No se pudo generar el código', String((e as Error)?.message ?? e))
    } finally {
      setGenerando(false)
    }
  }
  // al emparejarse un celular nuevo, el panel se cierra solo
  const total = lan.devices.length
  const [previos, setPrevios] = useState(total)
  useEffect(() => {
    if (total > previos && info) {
      setInfo(null)
      notificar('exito', 'Celular vinculado', 'Ya puedes usar Zenpas desde el celular.')
    }
    setPrevios(total)
  }, [total]) // eslint-disable-line react-hooks/exhaustive-deps

  const quitar = async (id: string): Promise<void> => {
    try {
      await window.zenpas.remote.revoke(id)
    } catch (e) {
      notificar('error', 'No se pudo quitar', String((e as Error)?.message ?? e))
    } finally {
      setQuitando(null)
    }
  }

  const insignia = lan.error ? (
    <span className="insignia riesgo-peligroso">Error</span>
  ) : lan.running ? (
    <span className="insignia ok">Activo</span>
  ) : (
    <span className="insignia">Apagado</span>
  )

  return (
    <Seccion
      titulo="En casa (Wi-Fi)"
      descripcion="Abre Zenpas en el navegador del celular cuando esté conectado a la misma red Wi-Fi que este PC: chat, voz y acciones rápidas."
      acciones={insignia}
    >
      <Fila titulo="Permitir el celular en la red local" descripcion="Zenpas abre un servidor cifrado (HTTPS) solo dentro de tu red. Nada queda expuesto a internet.">
        <Interruptor activo={remote.lanEnabled} onCambiar={(v) => cambiar({ lanEnabled: v })} etiqueta="Permitir el celular en la red local" />
      </Fila>
      <Fila titulo="Puerto" descripcion="Cámbialo solo si otro programa ya usa este.">
        <CampoTexto
          valor={String(remote.port)}
          mono
          ancho={110}
          etiqueta="Puerto"
          onGuardar={(v) => {
            const n = Number(v)
            if (Number.isInteger(n) && n >= 1025 && n <= 65535) cambiar({ port: n })
            else notificar('error', 'Puerto no válido', 'Usa un número entre 1025 y 65535.')
          }}
        />
      </Fila>
      {lan.error && (
        <p className="nota aviso-nota celular-error">
          <IconoAlerta tam={15} /> {lan.error}
        </p>
      )}
      {lan.running && lan.urls.length > 0 && (
        <Fila titulo="Dirección en tu red" descripcion="Si el QR no funciona, escríbela en el navegador del celular.">
          <div className="celular-urls">
            {lan.urls.map((u) => (
              <code key={u} className="mono">
                {u}
              </code>
            ))}
          </div>
        </Fila>
      )}
      <Fila titulo="Emparejar celular" descripcion={lan.running ? 'Genera un QR y un código de un solo uso, válidos 5 minutos.' : 'Activa primero la red local.'}>
        <button type="button" className="boton primario" disabled={!lan.running || generando} onClick={() => void emparejar()}>
          <IconoCelular tam={16} /> {info ? 'Generar otro' : 'Emparejar celular'}
        </button>
      </Fila>
      {info && lan.running && <PanelEmparejar info={info} modo="lan" onOtro={() => void emparejar()} onCerrar={() => setInfo(null)} />}

      <div className="nota celular-cert">
        <IconoEscudo tam={16} />
        <span>
          <b>¿Por qué sale un aviso de seguridad?</b> El micrófono del celular solo funciona en conexiones cifradas (HTTPS). Zenpas crea su propio certificado en este PC y el
          navegador no lo conoce, así que avisa la primera vez. La conexión sigue cifrada y solo funciona dentro de tu Wi-Fi.
        </span>
      </div>

      <div className="campo">
        <span className="campo-etiqueta">Celulares vinculados</span>
        {lan.devices.length === 0 ? (
          <p className="vacio-texto">Aún no hay ningún celular vinculado.</p>
        ) : (
          <ul className="lista-items" aria-label="Celulares vinculados">
            {lan.devices.map((d) => (
              <li key={d.id} className="item dispositivo">
                <span className="dispositivo-icono" aria-hidden="true">
                  <IconoCelular tam={18} />
                </span>
                <div className="item-cuerpo">
                  <p className="item-nombre">{d.name}</p>
                  <p className="tenue">
                    Vinculado {fechaRelativa(d.pairedAt)}
                    {d.lastSeen ? ` · usado ${fechaRelativa(d.lastSeen)}` : ''}
                  </p>
                </div>
                {quitando === d.id ? (
                  <div className="confirmar-borrado">
                    <span>¿Quitar?</span>
                    <button type="button" className="boton fantasma pequeno" onClick={() => setQuitando(null)}>
                      No
                    </button>
                    <button type="button" className="boton peligro pequeno" onClick={() => void quitar(d.id)}>
                      Quitar
                    </button>
                  </div>
                ) : (
                  <button type="button" className="boton fantasma pequeno" onClick={() => setQuitando(d.id)} aria-label={`Quitar ${d.name}`}>
                    <IconoPapelera tam={14} /> Quitar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Seccion>
  )
}

function SeccionTelegram({ estado, remote, cambiar }: { estado: RemoteStatus; remote: Settings['remote']; cambiar(p: Partial<Settings['remote']>): void }): React.JSX.Element {
  const { notificar } = useZenpas()
  const [hayToken, setHayToken] = useState(false)
  const [token, setToken] = useState('')
  const [nuevo, setNuevo] = useState('')
  const [info, setInfo] = useState<PairingInfo | null>(null)
  const tg = estado.telegram

  useEffect(() => {
    void window.zenpas.settings.hasSecret(SECRETO_TELEGRAM).then(setHayToken)
  }, [])

  const guardarToken = async (): Promise<void> => {
    const t = token.trim()
    if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(t)) {
      notificar('error', 'Ese token no parece válido', 'Debe tener la forma 123456789:AAH… tal como lo da @BotFather.')
      return
    }
    await window.zenpas.settings.setSecret(SECRETO_TELEGRAM, t)
    setToken('')
    setHayToken(true)
    // reaplica los ajustes para que el bot use el token nuevo
    cambiar({ telegramEnabled: true })
    notificar('exito', 'Token guardado', 'Se guardó cifrado en este equipo y el bot se está conectando.')
  }

  const agregar = (): void => {
    const v = nuevo.trim()
    if (!/^(@[A-Za-z0-9_]{5,32}|\d{3,15})$/.test(v)) {
      notificar('error', 'Usuario no válido', 'Escribe tu @usuario de Telegram o tu id numérico.')
      return
    }
    if (!remote.telegramAllowedUsers.some((x) => x.toLowerCase() === v.toLowerCase())) cambiar({ telegramAllowedUsers: [...remote.telegramAllowedUsers, v] })
    setNuevo('')
  }

  const codigo = async (): Promise<void> => {
    try {
      setInfo(await window.zenpas.remote.pair())
    } catch (e) {
      notificar('error', 'No se pudo generar el código', String((e as Error)?.message ?? e))
    }
  }

  const insignia = !remote.telegramEnabled ? (
    <span className="insignia">Apagado</span>
  ) : tg.error ? (
    <span className="insignia riesgo-peligroso">Error</span>
  ) : tg.running ? (
    <span className="insignia ok">Conectado</span>
  ) : (
    <span className="insignia riesgo-moderado">Conectando…</span>
  )

  return (
    <Seccion
      titulo="Fuera de casa (Telegram)"
      descripcion="Habla con Zenpas desde cualquier lugar a través de un bot de Telegram que es solo tuyo. Solo responde a las cuentas que autorices."
      acciones={insignia}
    >
      <ol className="guia-telegram">
        <li>
          En Telegram busca <b>@BotFather</b> y envíale <code className="mono">/newbot</code>.
        </li>
        <li>
          Elige un nombre y un usuario que termine en <b>bot</b> (por ejemplo, <span className="mono">zenpas_de_ana_bot</span>).
        </li>
        <li>
          Copia el <b>token</b> que te responde (parece <span className="mono">123456789:AAH…</span>) y pégalo abajo.
        </li>
        <li>
          Activa el bot y autorízate: envíale <code className="mono">/vincular</code> con un código, o añade tu @usuario a la lista.
        </li>
      </ol>

      <Fila titulo="Token del bot" descripcion={hayToken ? '•••• guardado y cifrado en este equipo.' : 'Se guarda cifrado en este equipo; nunca sale de él.'}>
        <div className="campo-linea">
          <input
            className="entrada mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={hayToken ? 'Reemplazar token' : 'Pega el token de @BotFather'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void guardarToken()}
            aria-label="Token del bot de Telegram"
          />
          <button type="button" className="boton primario" disabled={!token.trim()} onClick={() => void guardarToken()}>
            <IconoLlave tam={15} /> Guardar
          </button>
        </div>
      </Fila>
      <Fila titulo="Activar el bot" descripcion={hayToken ? 'Zenpas consulta Telegram mientras está abierto, aunque esté en la bandeja.' : 'Guarda primero el token.'}>
        <Interruptor activo={remote.telegramEnabled} deshabilitado={!hayToken && !remote.telegramEnabled} onCambiar={(v) => cambiar({ telegramEnabled: v })} etiqueta="Activar el bot de Telegram" />
      </Fila>
      {remote.telegramEnabled && (
        <div className={`estado-bot ${tg.error ? 'mal' : tg.running ? 'ok' : ''}`} role="status">
          <IconoTelegram tam={18} />
          <div>
            <strong>{tg.botName ?? 'Bot de Telegram'}</strong>
            <span>{tg.error ?? (tg.running ? 'Conectado y escuchando mensajes.' : 'Conectando con Telegram…')}</span>
          </div>
        </div>
      )}

      <Fila
        titulo="Cuentas autorizadas"
        descripcion="Solo estas cuentas pueden darle órdenes. A cualquier otra el bot le responde «No autorizado» y el intento queda registrado."
        apilada
      >
        <div className="chips-usuarios">
          {remote.telegramAllowedUsers.length === 0 && <span className="tenue">Nadie todavía.</span>}
          {remote.telegramAllowedUsers.map((u) => (
            <span key={u} className="chip-usuario mono">
              {u}
              <button
                type="button"
                aria-label={`Quitar ${u}`}
                onClick={() => cambiar({ telegramAllowedUsers: remote.telegramAllowedUsers.filter((x) => x !== u) })}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="campo-linea">
          <input
            className="entrada mono"
            placeholder="@usuario o id numérico"
            value={nuevo}
            onChange={(e) => setNuevo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && agregar()}
            aria-label="Añadir cuenta autorizada"
          />
          <button type="button" className="boton secundario" disabled={!nuevo.trim()} onClick={agregar}>
            Añadir
          </button>
          <button type="button" className="boton secundario" disabled={!remote.telegramEnabled} onClick={() => void codigo()}>
            Código para /vincular
          </button>
        </div>
      </Fila>
      {info && <PanelEmparejar info={info} modo="telegram" onOtro={() => void codigo()} onCerrar={() => setInfo(null)} />}
    </Seccion>
  )
}

export function AjustesCelular(): React.JSX.Element {
  const { settings, actualizar } = useZenpas()
  const estado = useEstadoRemoto()
  const remote = settings.remote
  const cambiar = (p: Partial<Settings['remote']>): void => void actualizar({ remote: { ...remote, ...p } })
  return (
    <>
      <div className="celular-cabecera">
        <IconoWifi tam={18} />
        <p>
          Controla Zenpas desde el celular: en casa por Wi-Fi o fuera con Telegram.{' '}
          <b>Las acciones delicadas</b> (enviar mensajes o correos, borrar archivos, ejecutar comandos…) <b>siempre se aprueban en la pantalla de este PC</b>; desde el celular no
          se pueden aprobar.
        </p>
      </div>
      <SeccionLan estado={estado} remote={remote} cambiar={cambiar} />
      <SeccionTelegram estado={estado} remote={remote} cambiar={cambiar} />
    </>
  )
}
