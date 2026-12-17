import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * Desplegable con el estilo de Zenpas: reemplaza al <select> nativo, cuya
 * lista en Windows sale blanca/gris y rompe el tema. Accesible (combobox +
 * listbox), con teclado (flechas, Inicio/Fin, Enter, Esc, letras), grupos,
 * búsqueda cuando hay muchas opciones y apertura hacia arriba si no cabe.
 */
export interface OpcionDesplegable {
  valor: string
  texto: string
  grupo?: string
  detalle?: string
  desactivada?: boolean
}

const UMBRAL_BUSQUEDA = 10
const ALTO_MAXIMO = 320

export function Desplegable({
  valor,
  opciones,
  onCambiar,
  etiqueta,
  marcador = 'Elige…',
  className = '',
  mono = false,
  id
}: {
  valor: string
  opciones: OpcionDesplegable[]
  onCambiar(v: string): void
  etiqueta: string
  marcador?: string
  className?: string
  mono?: boolean
  id?: string
}): React.JSX.Element {
  const idLista = useId()
  const disparador = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const buscador = useRef<HTMLInputElement>(null)
  const [abierto, setAbierto] = useState(false)
  const [filtro, setFiltro] = useState('')
  const [activa, setActiva] = useState(-1)
  const [pos, setPos] = useState<{ left?: number; right?: number; top: number; width: number; arriba: boolean; alto: number } | null>(null)
  const tecleado = useRef({ texto: '', hasta: 0 })

  const seleccionada = opciones.find((o) => o.valor === valor)
  const conBusqueda = opciones.length > UMBRAL_BUSQUEDA
  const visibles = useMemo(() => {
    const f = normalizar(filtro.trim())
    return f ? opciones.filter((o) => normalizar(`${o.texto} ${o.grupo ?? ''} ${o.detalle ?? ''}`).includes(f)) : opciones
  }, [opciones, filtro])

  const colocar = useCallback(() => {
    const r = disparador.current?.getBoundingClientRect()
    if (!r) return
    const abajo = window.innerHeight - r.bottom - 12
    const encima = r.top - 12
    const arriba = abajo < Math.min(ALTO_MAXIMO, 200) && encima > abajo
    const alto = Math.max(120, Math.min(ALTO_MAXIMO, arriba ? encima : abajo))
    const width = Math.max(r.width, 200)
    // la lista puede ser más ancha que el botón para que no se corten las opciones: se ancla por el
    // lado del botón que deja más sitio
    const haciaIzquierda = r.left + r.width / 2 > window.innerWidth / 2
    const lado = haciaIzquierda ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) }
    setPos({ ...lado, top: arriba ? r.top - 6 : r.bottom + 6, width, arriba, alto })
  }, [])

  const abrir = useCallback(() => {
    colocar()
    setFiltro('')
    setActiva(Math.max(0, opciones.findIndex((o) => o.valor === valor)))
    setAbierto(true)
  }, [colocar, opciones, valor])

  const cerrar = useCallback((devolverFoco = true) => {
    setAbierto(false)
    if (devolverFoco) disparador.current?.focus()
  }, [])

  const elegir = useCallback(
    (o: OpcionDesplegable | undefined) => {
      if (!o || o.desactivada) return
      if (o.valor !== valor) onCambiar(o.valor)
      cerrar()
    },
    [valor, onCambiar, cerrar]
  )

  // Cierra al hacer clic fuera, al redimensionar o al desplazar la página.
  useEffect(() => {
    if (!abierto) return
    const fuera = (e: PointerEvent): void => {
      const t = e.target as Node
      if (panel.current?.contains(t) || disparador.current?.contains(t)) return
      cerrar(false)
    }
    const desplazar = (e: Event): void => {
      if (panel.current?.contains(e.target as Node)) return
      cerrar(false)
    }
    const redimensionar = (): void => cerrar(false)
    document.addEventListener('pointerdown', fuera, true)
    window.addEventListener('scroll', desplazar, true)
    window.addEventListener('resize', redimensionar)
    return () => {
      document.removeEventListener('pointerdown', fuera, true)
      window.removeEventListener('scroll', desplazar, true)
      window.removeEventListener('resize', redimensionar)
    }
  }, [abierto, cerrar])

  useLayoutEffect(() => {
    if (!abierto) return
    if (conBusqueda) buscador.current?.focus()
    else panel.current?.focus()
  }, [abierto, conBusqueda])

  // Mantiene visible la opción activa al moverse con el teclado.
  useEffect(() => {
    if (!abierto || activa < 0) return
    panel.current?.querySelector(`[data-indice="${activa}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [abierto, activa])

  const mover = (paso: number, desde = activa): void => {
    if (!visibles.length) return
    let i = desde
    for (let n = 0; n < visibles.length; n++) {
      i = (i + paso + visibles.length) % visibles.length
      if (!visibles[i].desactivada) break
    }
    setActiva(i)
  }

  const teclaLista = (e: React.KeyboardEvent): void => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        mover(1)
        break
      case 'ArrowUp':
        e.preventDefault()
        mover(-1)
        break
      case 'Home':
        if (e.target !== buscador.current) {
          e.preventDefault()
          mover(1, -1)
        }
        break
      case 'End':
        if (e.target !== buscador.current) {
          e.preventDefault()
          mover(-1, visibles.length)
        }
        break
      case 'Enter':
        e.preventDefault()
        elegir(visibles[activa])
        break
      case 'Escape':
        e.preventDefault()
        e.stopPropagation()
        cerrar()
        break
      case 'Tab':
        cerrar(false)
        break
      default:
        if (!conBusqueda && e.key.length === 1) saltarA(e.key)
    }
  }

  // Escribir letras salta a la opción que empieza así (como en un <select>).
  const saltarA = (letra: string): number => {
    const ahora = Date.now()
    const t = tecleado.current
    t.texto = ahora < t.hasta ? t.texto + letra : letra
    t.hasta = ahora + 700
    const buscado = normalizar(t.texto)
    const i = visibles.findIndex((o) => !o.desactivada && normalizar(o.texto).startsWith(buscado))
    if (i >= 0) setActiva(i)
    return i
  }

  const teclaDisparador = (e: React.KeyboardEvent): void => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault()
      abrir()
    }
  }

  let grupoAnterior: string | undefined
  return (
    <>
      <button
        ref={disparador}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={abierto}
        aria-controls={abierto ? idLista : undefined}
        aria-label={etiqueta}
        className={`entrada desplegable ${abierto ? 'abierto' : ''} ${mono ? 'mono' : ''} ${className}`}
        onClick={() => (abierto ? cerrar() : abrir())}
        onKeyDown={teclaDisparador}
      >
        <span className={`desplegable-valor ${seleccionada ? '' : 'vacio'}`}>{seleccionada?.texto ?? marcador}</span>
        <svg className="desplegable-flecha" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {abierto &&
        pos &&
        createPortal(
          <div
            ref={panel}
            className={`desplegable-panel ${pos.arriba ? 'arriba' : ''} ${mono ? 'mono' : ''}`}
            style={{ left: pos.left, right: pos.right, minWidth: pos.width, maxWidth: `min(480px, calc(100vw - 16px))`, maxHeight: pos.alto, ...(pos.arriba ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
            tabIndex={-1}
            onKeyDown={teclaLista}
          >
            {conBusqueda && (
              <div className="desplegable-buscar">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                  <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                <input
                  ref={buscador}
                  value={filtro}
                  placeholder="Buscar…"
                  aria-label={`Buscar en ${etiqueta}`}
                  aria-controls={idLista}
                  aria-activedescendant={activa >= 0 ? `${idLista}-${activa}` : undefined}
                  onChange={(e) => {
                    setFiltro(e.target.value)
                    setActiva(0)
                  }}
                />
              </div>
            )}
            <div className="desplegable-lista" id={idLista} role="listbox" aria-label={etiqueta}>
              {visibles.length === 0 && <div className="desplegable-nada">Sin resultados</div>}
              {visibles.map((o, i) => {
                const cabecera = o.grupo && o.grupo !== grupoAnterior ? o.grupo : null
                grupoAnterior = o.grupo
                const elegida = o.valor === valor
                return (
                  <div key={`${o.grupo ?? ''}:${o.valor}`}>
                    {cabecera && <div className="desplegable-grupo">{cabecera}</div>}
                    <div
                      id={`${idLista}-${i}`}
                      data-indice={i}
                      role="option"
                      aria-selected={elegida}
                      aria-disabled={o.desactivada || undefined}
                      className={`desplegable-opcion ${i === activa ? 'activa' : ''} ${elegida ? 'elegida' : ''} ${o.desactivada ? 'desactivada' : ''}`}
                      onPointerMove={() => i !== activa && !o.desactivada && setActiva(i)}
                      onClick={() => elegir(o)}
                    >
                      <span className="desplegable-texto">
                        {o.texto}
                        {o.detalle && <small>{o.detalle}</small>}
                      </span>
                      {elegida && (
                        <svg className="desplegable-check" viewBox="0 0 12 12" aria-hidden="true">
                          <path d="m2.5 6.2 2.3 2.3 4.7-4.9" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}

function normalizar(s: string): string {
  return s
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}
