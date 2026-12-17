/** Registro de eventos: qué ha pasado por dentro de Zenpas y, sobre todo, qué falló exactamente. */
import { Desplegable } from '../componentes/Desplegable'
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { LogEntry, LogFilter, LogLevel } from '@shared/types'
import { useZenpas } from '../estado/ZenpasContexto'
import { Seccion } from '../componentes/Controles'
import { IconoBuscar, IconoCarpeta, IconoCerrar, IconoCopiar, IconoPapelera, IconoPausa, IconoRecargar, IconoRegistro, IconoReproducir } from '../componentes/Iconos'
import { copiarTexto, ETIQUETA_NIVEL, fechaCompleta, filtrarEntradas, horaEntrada, NIVELES, nombreModulo, textoEntrada } from '../estado/registro'
import { parametros } from '../mock/zenpasMock'
import './registro.css'

/** entradas que se piden al proceso principal (su buffer guarda ~2000) */
const MAX_ENTRADAS = 2000
/** filas que se pintan de golpe; «Cargar más» añade otras tantas */
const PAGINA = 150

const msj = (e: unknown): string => String((e as Error)?.message ?? e)

/** «23:26:21.668» si es de hoy, «8 dic · 23:26:21.668» si es de otro día y «4 nov 2025 · …» si es de otro año */
function fechaFila(ts: number): string {
  const texto = horaEntrada(ts)
  const anio = new Date(ts).getFullYear()
  if (anio === new Date().getFullYear() || !texto.includes(' · ')) return texto
  const [dia, hora] = texto.split(' · ')
  return `${dia} ${anio} · ${hora}`
}

const FilaEvento = memo(function FilaEvento({
  e,
  abierta,
  nueva,
  onAlternar,
  onCopiar
}: {
  e: LogEntry
  abierta: boolean
  nueva: boolean
  onAlternar(id: string): void
  onCopiar(e: LogEntry): void
}): React.JSX.Element {
  const idDetalle = `reg-detalle-${e.id}`
  return (
    <li className={`reg-fila nivel-${e.level} ${abierta ? 'abierta' : ''} ${nueva ? 'nueva' : ''}`}>
      <button type="button" className="reg-resumen" aria-expanded={abierta} aria-controls={idDetalle} onClick={() => onAlternar(e.id)}>
        <span className="reg-hora mono" title={fechaCompleta(e.ts)}>
          {fechaFila(e.ts)}
        </span>
        <span className={`reg-nivel nivel-${e.level}`}>{ETIQUETA_NIVEL[e.level]}</span>
        <span className="reg-modulo recortar" title={e.source}>
          {nombreModulo(e.source)}
        </span>
        <span className="reg-mensaje">{e.message}</span>
        <span className={`reg-flecha ${e.detail ? 'con-detalle' : ''}`} aria-hidden="true" />
      </button>
      {abierta && (
        <div className="reg-detalle" id={idDetalle}>
          <dl className="reg-datos">
            <div>
              <dt>Fecha</dt>
              <dd>{fechaCompleta(e.ts)}</dd>
            </div>
            <div>
              <dt>Módulo</dt>
              <dd className="mono">{e.source}</dd>
            </div>
            <div>
              <dt>Id</dt>
              <dd className="mono">{e.id}</dd>
            </div>
          </dl>
          <p className="reg-mensaje-completo">{e.message}</p>
          {e.detail ? <pre className="reg-pila mono">{e.detail}</pre> : <p className="tenue reg-sin-detalle">Sin detalle adicional.</p>}
          <div className="reg-detalle-botones">
            <button type="button" className="boton fantasma pequeno" onClick={() => onCopiar(e)}>
              <IconoCopiar tam={14} /> Copiar entrada
            </button>
          </div>
        </div>
      )}
    </li>
  )
})

export function Registro(): React.JSX.Element {
  const { notificar, esMock } = useZenpas()
  const api = window.zenpas.logs
  /** de la más reciente a la más antigua */
  const [entradas, setEntradas] = useState<LogEntry[] | null>(null)
  const [niveles, setNiveles] = useState<LogLevel[]>([])
  const [modulo, setModulo] = useState('')
  const [texto, setTexto] = useState('')
  const textoDiferido = useDeferredValue(texto)
  const [enVivo, setEnVivo] = useState(true)
  const [enEspera, setEnEspera] = useState<LogEntry[]>([])
  const [mostrar, setMostrar] = useState(PAGINA)
  const [abiertas, setAbiertas] = useState<Set<string>>(() => new Set(esMock && parametros.get('expandir') ? [parametros.get('expandir')!] : []))
  const [confirmarVaciar, setConfirmarVaciar] = useState(false)
  const [copiando, setCopiando] = useState(false)
  const enVivoRef = useRef(enVivo)
  enVivoRef.current = enVivo
  /** ids llegados en vivo: se resaltan al aparecer */
  const nuevas = useRef(new Set<string>())

  const cargar = useCallback(async () => {
    try {
      setEntradas(await api.list({ limit: MAX_ENTRADAS }))
      setEnEspera([])
    } catch (e) {
      setEntradas([])
      notificar('error', 'No se pudo leer el registro', msj(e))
    }
  }, [api, notificar])

  useEffect(() => {
    void cargar()
    return api.onEntry((e) => {
      nuevas.current.add(e.id)
      // el resalte solo dura la animación de entrada
      setTimeout(() => nuevas.current.delete(e.id), 1500)
      if (enVivoRef.current) setEntradas((l) => (l ? [e, ...l].slice(0, MAX_ENTRADAS) : l))
      else setEnEspera((p) => [e, ...p].slice(0, MAX_ENTRADAS))
    })
  }, [api, cargar])

  const reanudar = (): void => {
    setEntradas((l) => [...enEspera, ...(l ?? [])].slice(0, MAX_ENTRADAS))
    setEnEspera([])
    setEnVivo(true)
  }

  // contadores por nivel con el resto de filtros aplicados (lo que mostraría cada chip)
  const sinNivel = useMemo(() => filtrarEntradas(entradas ?? [], { source: modulo || undefined, text: textoDiferido }), [entradas, modulo, textoDiferido])
  const cuentas = useMemo(() => {
    const c: Record<LogLevel, number> = { error: 0, aviso: 0, info: 0, debug: 0 }
    for (const e of sinNivel) c[e.level]++
    return c
  }, [sinNivel])
  const visibles = useMemo(() => (niveles.length ? sinNivel.filter((e) => niveles.includes(e.level)) : sinNivel), [sinNivel, niveles])
  const modulos = useMemo(() => {
    const s = new Set((entradas ?? []).map((e) => e.source))
    if (modulo) s.add(modulo)
    return [...s].sort((a, b) => nombreModulo(a).localeCompare(nombreModulo(b), 'es'))
  }, [entradas, modulo])

  // al cambiar los filtros se vuelve a la primera página
  useEffect(() => setMostrar(PAGINA), [niveles, modulo, textoDiferido])

  const filtroActual = (): LogFilter => ({
    ...(niveles.length ? { levels: niveles } : {}),
    ...(modulo ? { source: modulo } : {}),
    ...(texto.trim() ? { text: texto.trim() } : {})
  })
  const hayFiltros = niveles.length > 0 || !!modulo || !!texto.trim()
  const quitarFiltros = (): void => {
    setNiveles([])
    setModulo('')
    setTexto('')
  }

  const alternarNivel = (n: LogLevel): void => setNiveles((l) => (l.includes(n) ? l.filter((x) => x !== n) : [...l, n]))
  const alternarFila = useCallback(
    (id: string) =>
      setAbiertas((s) => {
        const n = new Set(s)
        if (n.has(id)) n.delete(id)
        else n.add(id)
        return n
      }),
    []
  )
  const copiarEntrada = useCallback(
    async (e: LogEntry) => {
      try {
        await copiarTexto(textoEntrada(e))
        notificar('exito', 'Entrada copiada')
      } catch (err) {
        notificar('error', 'No se pudo copiar', msj(err))
      }
    },
    [notificar]
  )

  const copiarInforme = async (): Promise<void> => {
    setCopiando(true)
    try {
      const informe = await api.report(filtroActual())
      await copiarTexto(informe)
      notificar('exito', 'Informe copiado', 'Pégalo donde pidas ayuda: no incluye claves, tokens ni datos personales completos.')
    } catch (e) {
      notificar('error', 'No se pudo preparar el informe', msj(e))
    } finally {
      setCopiando(false)
    }
  }

  const abrirCarpeta = async (): Promise<void> => {
    try {
      await api.openFolder()
    } catch (e) {
      notificar('error', 'No se pudo abrir la carpeta', msj(e))
    }
  }

  const vaciar = async (): Promise<void> => {
    try {
      await api.clear()
      setEntradas([])
      setEnEspera([])
      setAbiertas(new Set())
      setConfirmarVaciar(false)
      notificar('info', 'Registro vaciado')
    } catch (e) {
      notificar('error', 'No se pudo vaciar el registro', msj(e))
    }
  }

  const total = entradas?.length ?? 0
  const pintadas = visibles.slice(0, mostrar)
  const restantes = visibles.length - pintadas.length

  return (
    <div className="pagina pagina-simple">
      <div className="pagina-contenido registro">
        <Seccion
          titulo="Registro de eventos"
          descripcion="Qué ha pasado por dentro, en qué módulo y por qué. Si algo falla, copia el informe y compártelo: las claves y los datos personales salen ocultos."
          acciones={
            <>
              <button type="button" className="boton secundario" onClick={() => void copiarInforme()} disabled={copiando || !total} title="Incluye los eventos que coinciden con los filtros actuales">
                <IconoCopiar tam={16} /> {copiando ? 'Preparando…' : 'Copiar informe'}
              </button>
              <button type="button" className="boton-icono" title="Abrir carpeta" aria-label="Abrir la carpeta del registro" onClick={() => void abrirCarpeta()}>
                <IconoCarpeta tam={17} />
              </button>
              <button
                type="button"
                className="boton-icono"
                title="Vaciar"
                aria-label="Vaciar el registro"
                disabled={!total}
                onClick={() => setConfirmarVaciar(true)}
              >
                <IconoPapelera tam={17} />
              </button>
            </>
          }
        >
          {confirmarVaciar && (
            <div className="reg-confirmar" role="alertdialog" aria-label="Confirmar vaciado del registro">
              <span>
                ¿Vaciar el registro? Se borrarán {total} evento{total === 1 ? '' : 's'} y los archivos de la carpeta. No se puede deshacer.
              </span>
              <button type="button" className="boton fantasma pequeno" onClick={() => setConfirmarVaciar(false)} autoFocus>
                Cancelar
              </button>
              <button type="button" className="boton peligro pequeno" onClick={() => void vaciar()}>
                <IconoPapelera tam={14} /> Vaciar
              </button>
            </div>
          )}

          <div className="reg-filtros">
            <div className="reg-chips" role="group" aria-label="Filtrar por nivel">
              {NIVELES.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`reg-chip nivel-${n} ${niveles.includes(n) ? 'activo' : ''}`}
                  aria-pressed={niveles.includes(n)}
                  onClick={() => alternarNivel(n)}
                >
                  <i aria-hidden="true" />
                  {ETIQUETA_NIVEL[n]}
                  <span className="reg-chip-cuenta mono">{cuentas[n]}</span>
                </button>
              ))}
            </div>
            <Desplegable
              className="reg-selector"
              valor={modulo}
              etiqueta="Filtrar por módulo"
              opciones={[{ valor: '', texto: 'Todos los módulos' }, ...modulos.map((m) => ({ valor: m, texto: nombreModulo(m) }))]}
              onCambiar={setModulo}
            />
          </div>

          <div className="barra-herramientas reg-barra">
            <label className="buscador">
              <IconoBuscar tam={15} />
              <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar en mensajes y detalles" aria-label="Buscar en el registro" />
              {texto && (
                <button type="button" className="reg-limpiar" aria-label="Borrar búsqueda" onClick={() => setTexto('')}>
                  <IconoCerrar tam={13} />
                </button>
              )}
            </label>
            {enVivo ? (
              <button type="button" className="reg-vivo" onClick={() => setEnVivo(false)} title="Pausar la llegada de eventos nuevos" aria-label="En vivo. Pausar">
                <span className="reg-vivo-punto" aria-hidden="true" />
                En vivo
                <IconoPausa tam={13} />
              </button>
            ) : (
              <button type="button" className="reg-vivo pausado" onClick={reanudar} title="Reanudar y mostrar los eventos nuevos" aria-label="Pausado. Reanudar">
                <IconoReproducir tam={13} />
                {enEspera.length ? `${enEspera.length} nuevo${enEspera.length === 1 ? '' : 's'}` : 'Pausado'}
              </button>
            )}
            <button type="button" className="boton-icono" title="Recargar" aria-label="Recargar el registro" onClick={() => void cargar()}>
              <IconoRecargar tam={16} />
            </button>
          </div>

          {entradas === null ? (
            <div className="reg-cargando" aria-busy="true" />
          ) : total === 0 ? (
            <div className="reg-vacio vidrio-suave">
              <IconoRegistro tam={34} />
              <p className="reg-vacio-titulo">Todo en calma</p>
              <p>Aún no hay eventos. Cuando algo falle (un proveedor que no responde, una app que no se abre…) aquí verás qué fue, en qué módulo y por qué.</p>
            </div>
          ) : visibles.length === 0 ? (
            <div className="vacio-texto reg-sin-coincidencias">
              Ningún evento coincide con los filtros.{' '}
              <button type="button" className="boton fantasma pequeno" onClick={quitarFiltros}>
                Quitar filtros
              </button>
            </div>
          ) : (
            <>
              <p className="reg-resumen-lista tenue mono" aria-live="polite">
                {visibles.length === total ? `${total} evento${total === 1 ? '' : 's'}` : `${visibles.length} de ${total} eventos`}
                {hayFiltros && (
                  <button type="button" className="reg-enlace" onClick={quitarFiltros}>
                    quitar filtros
                  </button>
                )}
              </p>
              <ul className="reg-lista" aria-label="Eventos, del más reciente al más antiguo">
                {pintadas.map((e) => (
                  <FilaEvento key={e.id} e={e} abierta={abiertas.has(e.id)} nueva={nuevas.current.has(e.id)} onAlternar={alternarFila} onCopiar={copiarEntrada} />
                ))}
              </ul>
              {restantes > 0 && (
                <div className="reg-mas">
                  <button type="button" className="boton secundario" onClick={() => setMostrar((m) => m + PAGINA)}>
                    Cargar más <span className="tenue mono">({restantes} restantes)</span>
                  </button>
                </div>
              )}
            </>
          )}
        </Seccion>
      </div>
    </div>
  )
}
