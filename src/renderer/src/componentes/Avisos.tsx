/** Notificaciones tipo toast propias (errores del cerebro, confirmaciones de guardado…). */
import { useZenpas } from '../estado/ZenpasContexto'
import { IconoAlerta, IconoCerrar, IconoCheck, IconoInfo } from './Iconos'

export function Avisos(): React.JSX.Element {
  const { avisos, cerrarAviso } = useZenpas()
  return (
    <div className="avisos" role="region" aria-live="polite" aria-label="Notificaciones">
      {avisos.map((a) => (
        <div key={a.id} className={`aviso aviso-${a.tipo}`} role={a.tipo === 'error' ? 'alert' : 'status'}>
          <span className="aviso-icono">{a.tipo === 'error' ? <IconoAlerta tam={18} /> : a.tipo === 'exito' ? <IconoCheck tam={18} /> : <IconoInfo tam={18} />}</span>
          <div className="aviso-texto">
            <strong>{a.titulo}</strong>
            {a.texto && <span>{a.texto}</span>}
          </div>
          <button type="button" className="boton-icono" aria-label="Cerrar notificación" onClick={() => cerrarAviso(a.id)}>
            <IconoCerrar tam={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
