import { useContext, useEffect, useRef, type MutableRefObject } from 'react'
import type { OrbState } from '@shared/types'
import { MotorOrbe, type EstiloOrbe } from './motor'
import { TemaOrbeContexto } from './TemaOrbe'
import './orbe.css'

const ETIQUETAS: Record<OrbState, string> = {
  reposo: 'En reposo',
  escuchando: 'Escuchando',
  pensando: 'Pensando',
  hablando: 'Hablando',
  ejecutando: 'Ejecutando una acción',
  error: 'Error'
}

interface Props {
  estado: OrbState
  acento: string
  estilo: EstiloOrbe
  /** nivel de audio 0..1, leído en cada fotograma sin provocar re-render */
  nivelRef?: MutableRefObject<number>
  /** fracción del lado menor usada como radio del núcleo */
  radio?: number
  simple?: boolean
  /** colores por estado; si se omite se usan los del tema (contexto) */
  colores?: Partial<Record<OrbState, string>>
  /** todos los estados con el acento; si se omite se usa el del tema (contexto) */
  monocromo?: boolean
  onActivar?: () => void
  className?: string
}

/** El orbe: pieza central de Zenpas. Clic o Enter para empezar a escuchar. */
export function Orbe({ estado, acento, estilo, nivelRef, radio, simple, colores: coloresProp, monocromo: monocromoProp, onActivar, className }: Props): React.JSX.Element {
  const tema = useContext(TemaOrbeContexto)
  const colores = coloresProp ?? tema?.stateColors
  const monocromo = monocromoProp ?? tema?.monochrome ?? false
  const caja = useRef<HTMLDivElement>(null)
  const lienzoNucleo = useRef<HTMLCanvasElement>(null)
  const lienzoHud = useRef<HTMLCanvasElement>(null)
  const motor = useRef<MotorOrbe | null>(null)

  useEffect(() => {
    if (!lienzoNucleo.current || !lienzoHud.current || !caja.current) return
    const m = new MotorOrbe(lienzoNucleo.current, lienzoHud.current, { estado, acento, estilo, nivelRef, radio, simple, colores, monocromo })
    motor.current = m
    const medir = (): void => {
      const r = caja.current!.getBoundingClientRect()
      m.redimensionar(r.width, r.height)
    }
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(caja.current)
    m.iniciar()
    return () => {
      ro.disconnect()
      m.detener()
      motor.current = null
    }
    // el motor se crea una vez; los cambios se aplican abajo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    motor.current?.actualizar({ estado, acento, estilo, nivelRef, radio, colores, monocromo })
  }, [estado, acento, estilo, nivelRef, radio, colores, monocromo])

  return (
    <div
      ref={caja}
      className={`orbe ${className ?? ''}`}
      data-estado={estado}
      role={onActivar ? 'button' : 'img'}
      tabIndex={onActivar ? 0 : -1}
      aria-label={onActivar ? `${ETIQUETAS[estado]}. Pulsa para hablar` : ETIQUETAS[estado]}
      onClick={onActivar}
      onKeyDown={(e) => {
        if (onActivar && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onActivar()
        }
      }}
    >
      <canvas ref={lienzoNucleo} className="orbe-capa" />
      <canvas ref={lienzoHud} className="orbe-capa" />
    </div>
  )
}

export { ETIQUETAS as ETIQUETAS_ESTADO }
