import { Desplegable } from './Desplegable'
/** Controles de formulario reutilizables con el estilo de Zenpas. */
import { useEffect, useId, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import type { RiskLevel } from '@shared/types'

export function Interruptor({
  activo,
  onCambiar,
  etiqueta,
  deshabilitado
}: {
  activo: boolean
  onCambiar(v: boolean): void
  etiqueta: string
  deshabilitado?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      disabled={deshabilitado}
      className="interruptor"
      onClick={() => onCambiar(!activo)}
    >
      <span className="interruptor-pista">
        <span className="interruptor-bola" />
      </span>
    </button>
  )
}

/** Fila de ajuste: título, descripción y control a la derecha. */
export function Fila({ titulo, descripcion, children, apilada }: { titulo: string; descripcion?: ReactNode; children: ReactNode; apilada?: boolean }): React.JSX.Element {
  return (
    <div className={`fila ${apilada ? 'fila-apilada' : ''}`}>
      <div className="fila-texto">
        <div className="fila-titulo">{titulo}</div>
        {descripcion && <div className="fila-desc">{descripcion}</div>}
      </div>
      <div className="fila-control">{children}</div>
    </div>
  )
}

/** Campo de texto que guarda al salir del foco o al pulsar Enter. */
export function CampoTexto({
  valor,
  onGuardar,
  placeholder,
  tipo = 'text',
  multilinea,
  filas = 4,
  ancho,
  etiqueta,
  mono
}: {
  valor: string
  onGuardar(v: string): void
  placeholder?: string
  tipo?: string
  multilinea?: boolean
  filas?: number
  ancho?: number | string
  etiqueta?: string
  mono?: boolean
}): React.JSX.Element {
  const [borrador, setBorrador] = useState(valor)
  useEffect(() => setBorrador(valor), [valor])
  const guardar = (): void => {
    if (borrador !== valor) onGuardar(borrador)
  }
  const comun = {
    value: borrador,
    placeholder,
    'aria-label': etiqueta ?? placeholder,
    className: `entrada ${mono ? 'mono' : ''}`,
    style: ancho ? { width: ancho } : undefined,
    onBlur: guardar,
    spellCheck: false
  }
  return multilinea ? (
    <textarea {...comun} rows={filas} onChange={(e) => setBorrador(e.target.value)} />
  ) : (
    <input
      {...comun}
      type={tipo}
      onChange={(e) => setBorrador(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') setBorrador(valor)
      }}
    />
  )
}

export function Deslizador({
  valor,
  min,
  max,
  paso,
  onCambiar,
  formato,
  etiqueta
}: {
  valor: number
  min: number
  max: number
  paso: number
  onCambiar(v: number): void
  formato?: (v: number) => string
  etiqueta: string
}): React.JSX.Element {
  const [v, setV] = useState(valor)
  useEffect(() => setV(valor), [valor])
  const pct = ((v - min) / (max - min)) * 100
  return (
    <div className="deslizador">
      <input
        type="range"
        min={min}
        max={max}
        step={paso}
        value={v}
        aria-label={etiqueta}
        style={{ '--pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => setV(Number(e.target.value))}
        onPointerUp={() => onCambiar(v)}
        onKeyUp={() => onCambiar(v)}
        onBlur={() => v !== valor && onCambiar(v)}
      />
      <span className="deslizador-valor mono">{formato ? formato(v) : v}</span>
    </div>
  )
}

export function Segmentado<T extends string>({
  opciones,
  valor,
  onCambiar,
  etiqueta
}: {
  opciones: { valor: T; texto: string }[]
  valor: T
  onCambiar(v: T): void
  etiqueta: string
}): React.JSX.Element {
  return (
    <div className="segmentado" role="radiogroup" aria-label={etiqueta}>
      {opciones.map((o) => (
        <button key={o.valor} type="button" role="radio" aria-checked={o.valor === valor} className={o.valor === valor ? 'activo' : ''} onClick={() => onCambiar(o.valor)}>
          {o.texto}
        </button>
      ))}
    </div>
  )
}

export function Selector<T extends string>({
  valor,
  opciones,
  onCambiar,
  etiqueta
}: {
  valor: T
  opciones: { valor: T; texto: string }[]
  onCambiar(v: T): void
  etiqueta: string
}): React.JSX.Element {
  return <Desplegable valor={valor} opciones={opciones} onCambiar={(v) => onCambiar(v as T)} etiqueta={etiqueta} />
}

const TEXTO_RIESGO: Record<RiskLevel, string> = { seguro: 'Seguro', moderado: 'Moderado', peligroso: 'Peligroso' }
export function InsigniaRiesgo({ riesgo }: { riesgo: RiskLevel }): React.JSX.Element {
  return <span className={`insignia riesgo-${riesgo}`}>{TEXTO_RIESGO[riesgo]}</span>
}

/** Medidor de nivel de audio en vivo: lee la ref en cada fotograma sin re-render. */
export function MedidorNivel({ nivelRef, umbral }: { nivelRef: MutableRefObject<number>; umbral?: number }): React.JSX.Element {
  const barra = useRef<HTMLDivElement>(null)
  const pico = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    let max = 0
    const paso = (): void => {
      const v = Math.max(0, Math.min(1, nivelRef.current))
      max = Math.max(v, max - 0.008)
      if (barra.current) barra.current.style.transform = `scaleX(${v})`
      if (pico.current) pico.current.style.left = `${max * 100}%`
      raf = requestAnimationFrame(paso)
    }
    raf = requestAnimationFrame(paso)
    return () => cancelAnimationFrame(raf)
  }, [nivelRef])
  return (
    <div className="medidor" role="meter" aria-label="Nivel del micrófono" aria-valuemin={0} aria-valuemax={1}>
      <div className="medidor-barra" ref={barra} />
      <div className="medidor-pico" ref={pico} />
      {umbral !== undefined && <div className="medidor-umbral" style={{ left: `${(1 - umbral) * 100}%` }} title="Umbral de detección" />}
    </div>
  )
}

/** Captura una combinación de teclas en formato de acelerador de Electron. */
export function CampoAtajo({ valor, onGuardar, etiqueta }: { valor: string; onGuardar(v: string): void; etiqueta: string }): React.JSX.Element {
  const [grabando, setGrabando] = useState(false)
  return (
    <button
      type="button"
      className={`entrada atajo mono ${grabando ? 'grabando' : ''}`}
      aria-label={`${etiqueta}: ${valor || 'sin asignar'}. Pulsa para cambiar`}
      onClick={() => setGrabando(true)}
      onBlur={() => setGrabando(false)}
      onKeyDown={(e) => {
        if (!grabando) return
        e.preventDefault()
        if (e.key === 'Escape') return setGrabando(false)
        if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return
        const partes: string[] = []
        if (e.ctrlKey) partes.push('Control')
        if (e.altKey) partes.push('Alt')
        if (e.shiftKey) partes.push('Shift')
        if (e.metaKey) partes.push('Super')
        const tecla = e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
        partes.push(tecla)
        onGuardar(partes.join('+'))
        setGrabando(false)
      }}
    >
      {grabando ? 'Pulsa la combinación…' : valor.split('+').map((k, i) => <kbd key={i}>{k === 'Control' ? 'Ctrl' : k === 'Space' ? 'Espacio' : k}</kbd>)}
    </button>
  )
}

export function Seccion({ titulo, descripcion, children, acciones }: { titulo: string; descripcion?: ReactNode; children: ReactNode; acciones?: ReactNode }): React.JSX.Element {
  return (
    <section className="seccion">
      <header className="seccion-cabecera">
        <div>
          <h3>{titulo}</h3>
          {descripcion && <p className="seccion-desc">{descripcion}</p>}
        </div>
        {acciones && <div className="seccion-acciones">{acciones}</div>}
      </header>
      <div className="seccion-cuerpo">{children}</div>
    </section>
  )
}
