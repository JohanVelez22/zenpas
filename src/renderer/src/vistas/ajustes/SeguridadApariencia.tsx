import type { RiskLevel } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { Seccion } from '../../componentes/Controles'
import { IconoCheck, IconoEscudo, IconoLlave } from '../../componentes/Iconos'

const NIVELES: { valor: RiskLevel; titulo: string; texto: string }[] = [
  { valor: 'seguro', titulo: 'Siempre', texto: 'Pregunta antes de cualquier acción, incluso abrir una aplicación.' },
  { valor: 'moderado', titulo: 'Acciones con riesgo', texto: 'Pregunta antes de tocar archivos, ajustes o ejecutar comandos. Recomendado.' },
  { valor: 'peligroso', titulo: 'Solo lo peligroso', texto: 'Solo pregunta antes de borrar datos, ejecutar comandos o apagar el equipo.' }
]

export function AjustesSeguridad(): React.JSX.Element {
  const { settings, actualizar } = useZenpas()
  return (
    <>
      <Seccion titulo="Confirmaciones" descripcion="Cuándo te pide permiso Zenpas antes de actuar en tu equipo.">
        <div className="opciones-tarjeta" role="radiogroup" aria-label="Pedir confirmación">
          {NIVELES.map((n) => (
            <button
              key={n.valor}
              type="button"
              role="radio"
              aria-checked={settings.confirmFrom === n.valor}
              className={`opcion-tarjeta riesgo-borde-${n.valor} ${settings.confirmFrom === n.valor ? 'activa' : ''}`}
              onClick={() => void actualizar({ confirmFrom: n.valor })}
            >
              <span className="opcion-marca">{settings.confirmFrom === n.valor && <IconoCheck tam={14} />}</span>
              <strong>{n.titulo}</strong>
              <span>{n.texto}</span>
            </button>
          ))}
        </div>
        <p className="nota">Las acciones peligrosas se confirman siempre, elijas lo que elijas.</p>
      </Seccion>
      <Seccion titulo="Tus claves y datos">
        <div className="explicacion">
          <IconoLlave tam={22} />
          <div>
            <p>
              Las claves de API se cifran con <strong>DPAPI</strong>, la protección de datos de Windows. Solo tu usuario de Windows en este equipo puede
              descifrarlas: si alguien copia el archivo de ajustes a otro equipo, no le sirve.
            </p>
            <p>La interfaz nunca recibe las claves guardadas; solo sabe si existen.</p>
          </div>
        </div>
        <div className="explicacion">
          <IconoEscudo tam={22} />
          <div>
            <p>Con la palabra de activación, el micrófono se analiza en tu equipo. Nada se envía hasta que Zenpas te oye llamarlo.</p>
          </div>
        </div>
      </Seccion>
    </>
  )
}

// La pestaña Apariencia vive en su propio archivo.
export { AjustesApariencia } from './Apariencia'
