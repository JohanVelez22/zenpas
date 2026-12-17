/**
 * Ajustes > Voz > «Reconocer mi voz»: registro de la huella vocal, prueba en vivo, interruptor
 * «Solo obedecer a mi voz», exigencia (umbral) y política ante fallos.
 */
import { useEffect, useRef, useState } from 'react'
import type { VoiceSettings } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { Deslizador, Fila, Interruptor, MedidorNivel, Seccion } from '../../componentes/Controles'
import { IconoAlerta, IconoCheck, IconoMicro, IconoPapelera, IconoRecargar, IconoUsuario } from '../../componentes/Iconos'
import { RegistroHuella, type EstadoRegistro } from '../../voz/huella/registro'
import { TAMANO_MODELO_HUELLA_MB, type ApiHuella } from '../../voz/huella/tipos'
import { UMBRAL_MAX, UMBRAL_MIN, porcentaje } from '../../voz/huella/matematicas'
import './huellaVoz.css'

const esCancelacion = (e: unknown): boolean => (e as { name?: string })?.name === 'AbortError'
const textoError = (e: unknown): string => String((e as Error)?.message ?? e)

function fecha(ts?: number): string {
  if (!ts) return ''
  return new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })
}

/* ───────────── asistente de registro ───────────── */

function AsistenteRegistro({ huella, onTerminar }: { huella: ApiHuella; onTerminar(guardada: boolean): void }): React.JSX.Element {
  const { voz } = useZenpas()
  const registroRef = useRef<RegistroHuella | null>(null)
  registroRef.current ??= new RegistroHuella({ extraer: (a) => huella.extraer(a), guardar: (v) => huella.guardar(v) })
  const registro = registroRef.current
  const [est, setEst] = useState<EstadoRegistro>(registro.estado)
  const [empezado, setEmpezado] = useState(false)
  const [grabando, setGrabando] = useState(false)
  const [errorMic, setErrorMic] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => registro.suscribir(setEst), [registro])
  useEffect(() => {
    huella.prepararModelo()
    return () => abortRef.current?.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const bucle = async (): Promise<void> => {
    setEmpezado(true)
    setErrorMic(null)
    abortRef.current?.abort()
    const ctl = new AbortController()
    abortRef.current = ctl
    try {
      while (!ctl.signal.aborted && registro.estado.fase === 'grabando') {
        setGrabando(true)
        const audio = await huella.grabarFrase({ signal: ctl.signal })
        setGrabando(false)
        if (ctl.signal.aborted) return
        await registro.procesarFrase(audio)
      }
    } catch (e) {
      if (!esCancelacion(e)) setErrorMic(textoError(e))
    } finally {
      setGrabando(false)
    }
  }

  const cancelar = (): void => {
    abortRef.current?.abort()
    onTerminar(false)
  }

  const n = est.frases.length
  const hechas = est.estados.filter((e) => e === 'ok').length
  const listo = est.fase === 'completo'
  const estadoTexto =
    est.fase === 'analizando' ? 'Analizando tu voz…' : est.fase === 'guardando' ? 'Guardando la huella…' : grabando ? 'Te escucho: lee la frase en voz alta' : 'Preparado'

  return (
    <div className="huella-asistente" aria-live="polite">
      <div className="huella-asistente-cabecera">
        <span className="huella-paso mono">{listo ? `${n} de ${n}` : `Frase ${est.indice + 1} de ${n}`}</span>
        <ol className="huella-puntos" aria-label="Progreso del registro">
          {est.estados.map((e, i) => (
            <li key={i} className={`${e} ${i === est.indice && !listo ? 'actual' : ''}`} aria-label={`Frase ${i + 1}: ${e === 'ok' ? 'hecha' : e === 'repetir' ? 'repetir' : 'pendiente'}`}>
              {e === 'ok' ? <IconoCheck tam={11} /> : i + 1}
            </li>
          ))}
        </ol>
      </div>
      <div className="huella-barra" role="progressbar" aria-valuemin={0} aria-valuemax={n} aria-valuenow={hechas}>
        <span style={{ width: `${(hechas / n) * 100}%` }} />
      </div>

      {listo ? (
        <div className="huella-final">
          <span className="huella-final-icono">
            <IconoCheck tam={26} />
          </span>
          <p className="huella-frase-final">Ya reconozco tu voz.</p>
          <p className="tenue">
            Consistencia entre frases: <strong className="mono">{porcentaje(est.consistencia ?? 0)} %</strong>. Activa «Solo obedecer a mi voz» y usa «Probar» para ajustar la exigencia.
          </p>
        </div>
      ) : !empezado ? (
        <div className="huella-intro">
          <p>
            Lee en voz alta las <strong>{n} frases</strong> que irán apareciendo, con tu voz de siempre y a la distancia a la que sueles hablarle a Zenpas. Mejor en un sitio tranquilo y sin
            nadie más hablando. Pasa sola a la siguiente cuando terminas.
          </p>
        </div>
      ) : (
        <>
          <blockquote className={`huella-frase ${grabando ? 'escuchando' : ''}`}>{est.frases[est.indice]}</blockquote>
          <div className="huella-escucha">
            <span className={`huella-mic ${grabando ? 'activo' : ''}`}>
              <IconoMicro tam={18} />
            </span>
            <MedidorNivel nivelRef={voz.nivelRef} />
            <span className="huella-estado">{estadoTexto}</span>
          </div>
        </>
      )}

      {(errorMic || est.mensaje) && !listo && (
        <p className={`nota ${est.fase === 'fallido' || errorMic ? 'huella-nota-error' : 'aviso-nota'}`}>
          <IconoAlerta tam={15} /> {errorMic ?? est.mensaje}
        </p>
      )}

      <div className="huella-botones">
        {listo ? (
          <button type="button" className="boton primario" onClick={() => onTerminar(true)}>
            Hecho
          </button>
        ) : (
          <>
            <button type="button" className="boton fantasma" onClick={cancelar}>
              Cancelar
            </button>
            {!empezado && (
              <button type="button" className="boton primario" onClick={() => void bucle()}>
                <IconoMicro tam={15} /> Empezar
              </button>
            )}
            {empezado && errorMic && (
              <button type="button" className="boton secundario" onClick={() => void bucle()}>
                <IconoRecargar tam={15} /> Reintentar
              </button>
            )}
            {est.fase === 'fallido' && (
              <button
                type="button"
                className="boton secundario"
                onClick={() => {
                  registroRef.current = null
                  onTerminar(false)
                }}
              >
                Cerrar y empezar de nuevo
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/* ───────────── prueba en vivo ───────────── */

function PruebaHuella({ huella, umbral, onCerrar }: { huella: ApiHuella; umbral: number; onCerrar(): void }): React.JSX.Element {
  const { voz } = useZenpas()
  const [similitud, setSimilitud] = useState<number | null>(null)
  const [ocupado, setOcupado] = useState<'escuchando' | 'analizando'>('escuchando')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const ctl = new AbortController()
    huella.prepararModelo()
    void (async () => {
      try {
        while (!ctl.signal.aborted) {
          setOcupado('escuchando')
          const audio = await huella.grabarFrase({ signal: ctl.signal })
          setOcupado('analizando')
          const s = await huella.comparar(audio)
          if (!ctl.signal.aborted) setSimilitud(s)
        }
      } catch (e) {
        if (!esCancelacion(e)) setError(textoError(e))
      }
    })()
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const aceptada = similitud !== null && similitud >= umbral
  return (
    <div className="huella-prueba" aria-live="polite">
      <div className="huella-escucha">
        <span className={`huella-mic ${ocupado === 'escuchando' ? 'activo' : ''}`}>
          <IconoMicro tam={18} />
        </span>
        <MedidorNivel nivelRef={voz.nivelRef} />
        <span className="huella-estado">{ocupado === 'escuchando' ? 'Di algo…' : 'Comparando…'}</span>
      </div>
      <div className="huella-similitud">
        <div className="huella-similitud-pista">
          <span className={`huella-similitud-relleno ${similitud === null ? '' : aceptada ? 'ok' : 'mal'}`} style={{ width: `${porcentaje(similitud ?? 0)}%` }} />
          <span className="huella-similitud-umbral" style={{ left: `${porcentaje(umbral)}%` }} title={`Umbral: ${porcentaje(umbral)} %`} />
        </div>
        <div className="huella-similitud-texto">
          {similitud === null ? (
            <span className="tenue">Habla con normalidad para ver cuánto se parece tu voz a la huella.</span>
          ) : (
            <>
              <strong className="mono">{porcentaje(similitud)} %</strong>
              <span className={aceptada ? 'texto-ok' : 'texto-error'}>{aceptada ? 'Te reconozco: obedecería.' : 'No te reconocería con esta exigencia.'}</span>
              <span className="tenue mono">umbral {porcentaje(umbral)} %</span>
            </>
          )}
        </div>
      </div>
      {error && (
        <p className="nota huella-nota-error">
          <IconoAlerta tam={15} /> {error}
        </p>
      )}
      <div className="huella-botones">
        <button type="button" className="boton secundario" onClick={onCerrar}>
          Terminar prueba
        </button>
      </div>
    </div>
  )
}

/* ───────────── sección ───────────── */

export function SeccionHuellaVoz(): React.JSX.Element {
  const { settings, actualizar, voz, notificar } = useZenpas()
  const v = settings.voice
  const sv = v.speakerVerification
  const cambiar = (patch: Partial<VoiceSettings['speakerVerification']>): void =>
    void actualizar({ voice: { ...v, speakerVerification: { ...sv, ...patch } } })
  const [modo, setModo] = useState<'resumen' | 'registro' | 'prueba'>('resumen')
  const [confirmarBorrado, setConfirmarBorrado] = useState(false)
  const huella = voz.huella

  if (!huella) {
    return (
      <Seccion titulo="Reconocer mi voz" descripcion="Que Zenpas obedezca solo a tu voz.">
        <p className="nota">El reconocimiento de tu voz no está disponible con este motor de voz.</p>
      </Seccion>
    )
  }
  const e = huella.estado

  const borrar = async (): Promise<void> => {
    try {
      await huella.borrar()
      if (sv.enabled) cambiar({ enabled: false })
      notificar('info', 'Huella vocal borrada', 'Zenpas vuelve a obedecer a cualquier voz.')
    } catch (err) {
      notificar('error', 'No se pudo borrar la huella', textoError(err))
    } finally {
      setConfirmarBorrado(false)
    }
  }

  const modeloTexto = e.errorModelo
    ? e.errorModelo
    : e.modeloListo
      ? 'Modelo de reconocimiento listo (funciona sin conexión).'
      : e.cargaModelo > 0 && e.cargaModelo < 1
        ? `Descargando el modelo… ${Math.round(e.cargaModelo * 100)} %`
        : `Usa un modelo local de ~${TAMANO_MODELO_HUELLA_MB} MB que se descarga una vez. Tu voz no sale del equipo.`

  return (
    <Seccion
      titulo="Reconocer mi voz"
      descripcion="Zenpas aprende cómo suena tu voz para obedecer solo a ti, no a la tele ni a las visitas."
    >
      {modo === 'registro' ? (
        <AsistenteRegistro
          huella={huella}
          onTerminar={(guardada) => {
            setModo('resumen')
            if (guardada) notificar('exito', 'Voz registrada', 'Ya puedes activar «Solo obedecer a mi voz».')
          }}
        />
      ) : modo === 'prueba' ? (
        <PruebaHuella huella={huella} umbral={sv.threshold} onCerrar={() => setModo('resumen')} />
      ) : (
        <div className={`huella-resumen ${e.registrada ? 'registrada' : ''}`}>
          <span className="huella-icono" aria-hidden="true">
            <IconoUsuario tam={22} />
          </span>
          <div className="huella-resumen-texto">
            {e.registrada ? (
              <>
                <strong>Tu voz está registrada</strong>
                <span className="tenue">
                  {fecha(e.creada)} · {e.muestras} frases · consistencia <span className="mono">{porcentaje(e.consistencia ?? 0)} %</span>
                </span>
                {voz.ultimaVerificacion && (
                  <span className="tenue">
                    Última orden: <span className="mono">{porcentaje(voz.ultimaVerificacion.similitud)} %</span> ·{' '}
                    {voz.ultimaVerificacion.aceptada ? 'reconocida' : 'rechazada'}
                  </span>
                )}
              </>
            ) : (
              <>
                <strong>Aún no has registrado tu voz</strong>
                <span className="tenue">Tardas un minuto: lees 5 frases cortas en voz alta.</span>
              </>
            )}
          </div>
          <div className="huella-acciones">
            {confirmarBorrado ? (
              <div className="confirmar-borrado">
                <span>¿Borrar tu huella?</span>
                <button type="button" className="boton fantasma pequeno" onClick={() => setConfirmarBorrado(false)}>
                  Cancelar
                </button>
                <button type="button" className="boton peligro pequeno" onClick={() => void borrar()}>
                  Borrar
                </button>
              </div>
            ) : e.registrada ? (
              <>
                <button type="button" className="boton secundario" onClick={() => setModo('prueba')}>
                  <IconoMicro tam={15} /> Probar
                </button>
                <button type="button" className="boton secundario" onClick={() => setModo('registro')}>
                  <IconoRecargar tam={15} /> Volver a registrar
                </button>
                <button type="button" className="boton-icono" title="Borrar mi huella" aria-label="Borrar mi huella" onClick={() => setConfirmarBorrado(true)}>
                  <IconoPapelera tam={16} />
                </button>
              </>
            ) : (
              <button type="button" className="boton primario" onClick={() => setModo('registro')}>
                <IconoMicro tam={15} /> Registrar mi voz
              </button>
            )}
          </div>
        </div>
      )}

      <Fila
        titulo="Solo obedecer a mi voz"
        descripcion={e.registrada ? 'Las órdenes de otras voces se ignoran con un tono suave. La palabra de activación sola no se comprueba.' : 'Registra tu voz primero.'}
      >
        <Interruptor activo={sv.enabled && e.registrada} deshabilitado={!e.registrada} onCambiar={(x) => cambiar({ enabled: x })} etiqueta="Solo obedecer a mi voz" />
      </Fila>
      <Fila
        titulo="Exigencia"
        apilada
        descripcion="Más alta: menos órdenes de otras personas o de la tele se cuelan, pero puede que no te reconozca con ruido, resfriado o la voz cansada. Más baja: te reconoce casi siempre, pero una voz parecida podría pasar. Usa «Probar» y deja la marca algo por debajo de tus valores habituales."
      >
        <div className="huella-exigencia">
          <span className="tenue">Permisiva</span>
          <Deslizador
            valor={sv.threshold}
            min={UMBRAL_MIN}
            max={UMBRAL_MAX}
            paso={0.01}
            onCambiar={(x) => cambiar({ threshold: Math.round(x * 100) / 100 })}
            formato={(x) => `${Math.round(x * 100)} %`}
            etiqueta="Exigencia del reconocimiento de voz"
          />
          <span className="tenue">Estricta</span>
        </div>
      </Fila>
      <Fila
        titulo="Si falla la verificación, no obedecer"
        descripcion="Si el modelo no se ha podido descargar o falla, por defecto Zenpas te deja pasar para no quedarse sordo. Actívalo para que, en ese caso, ignore la orden."
      >
        <Interruptor activo={e.noObedecerSiFalla} onCambiar={(x) => huella.setNoObedecerSiFalla(x)} etiqueta="Si falla la verificación, no obedecer" />
      </Fila>
      <p className={`nota ${e.errorModelo ? 'huella-nota-error' : ''}`}>{modeloTexto}</p>
      <p className="nota aviso-nota huella-aviso">
        <IconoAlerta tam={15} />
        <span>
          Es una comodidad, no una medida de seguridad fuerte: una grabación de tu voz o alguien que te imite bien podría engañarlo. Las acciones peligrosas siguen pidiendo confirmación en
          pantalla.
        </span>
      </p>
    </Seccion>
  )
}
