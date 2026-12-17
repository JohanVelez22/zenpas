/** Barra de título propia (ventana sin marco) y barra lateral de navegación. */
import type { OrbState } from '@shared/types'
import { useZenpas } from '../estado/ZenpasContexto'
import type { Vista } from '../estado/tipos'
import {
  IconoAjustes,
  IconoCerrar,
  IconoCompacto,
  IconoContactos,
  IconoConversaciones,
  IconoHerramientas,
  IconoMaximizar,
  IconoMemoria,
  IconoMinimizar,
  IconoOrbe,
  IconoRegistro,
  IconoRutinas
} from './Iconos'

export const TEXTO_ESTADO: Record<OrbState, string> = {
  reposo: 'En espera',
  escuchando: 'Escuchando',
  pensando: 'Pensando',
  hablando: 'Hablando',
  ejecutando: 'Ejecutando',
  error: 'Error'
}

export function BarraTitulo(): React.JSX.Element {
  const { settings, orbe, setCompacto } = useZenpas()
  const w = window.zenpas.window
  return (
    <header className="barra-titulo">
      <div className="barra-marca">
        <span className="marca-punto" data-estado={orbe} aria-hidden="true" />
        <span className="marca-nombre">{settings.assistantName || 'Zenpas'}</span>
        <span className="barra-estado" data-estado={orbe}>
          {TEXTO_ESTADO[orbe]}
        </span>
      </div>
      <div className="barra-botones">
        <button type="button" className="boton-ventana" title="Minimizar" aria-label="Minimizar" onClick={() => w.minimize()}>
          <IconoMinimizar tam={16} />
        </button>
        <button type="button" className="boton-ventana" title="Modo compacto" aria-label="Modo compacto" onClick={() => setCompacto(true)}>
          <IconoCompacto tam={16} />
        </button>
        <button type="button" className="boton-ventana" title="Maximizar" aria-label="Maximizar o restaurar" onClick={() => w.toggleMaximize()}>
          <IconoMaximizar tam={14} />
        </button>
        <button type="button" className="boton-ventana cerrar" title="Ocultar en la bandeja" aria-label="Ocultar en la bandeja" onClick={() => w.hide()}>
          <IconoCerrar tam={16} />
        </button>
      </div>
    </header>
  )
}

const ENTRADAS: { vista: Vista; texto: string; Icono: (p: { tam?: number }) => React.JSX.Element }[] = [
  { vista: 'inicio', texto: 'Inicio', Icono: IconoOrbe },
  { vista: 'conversaciones', texto: 'Conversaciones', Icono: IconoConversaciones },
  { vista: 'contactos', texto: 'Contactos', Icono: IconoContactos },
  { vista: 'rutinas', texto: 'Rutinas', Icono: IconoRutinas },
  { vista: 'memoria', texto: 'Memoria', Icono: IconoMemoria },
  { vista: 'herramientas', texto: 'Herramientas y plugins', Icono: IconoHerramientas },
  { vista: 'registro', texto: 'Registro de eventos', Icono: IconoRegistro }
]

export function BarraLateral(): React.JSX.Element {
  const { vista, irA } = useZenpas()
  const boton = (v: Vista, texto: string, Icono: (p: { tam?: number }) => React.JSX.Element): React.JSX.Element => (
    <button
      key={v}
      type="button"
      className={`lateral-boton ${vista === v ? 'activo' : ''}`}
      aria-current={vista === v ? 'page' : undefined}
      aria-label={texto}
      onClick={() => irA(v)}
    >
      <Icono tam={21} />
      <span className="lateral-tip">{texto}</span>
    </button>
  )
  return (
    <nav className="barra-lateral" aria-label="Navegación principal">
      <div className="lateral-grupo">{ENTRADAS.map((e) => boton(e.vista, e.texto, e.Icono))}</div>
      <div className="lateral-grupo">{boton('ajustes', 'Ajustes', IconoAjustes)}</div>
    </nav>
  )
}
