/**
 * Huevo de pascua «modo Iron Man»: cuando arranca la canción, un barrido de HUD en rojo y dorado
 * cubre la ventana unos segundos. Clic para cerrarlo antes.
 */
import { useEffect, useState } from 'react'

const DURACION_MS = 8000

export function ModoIronMan(): React.JSX.Element | null {
  const [activo, setActivo] = useState(false)

  useEffect(() => {
    const alEfecto = (e: Event): void => {
      if ((e as CustomEvent<string>).detail === 'ironman') setActivo(true)
    }
    window.addEventListener('zenpas:efecto', alEfecto)
    return () => window.removeEventListener('zenpas:efecto', alEfecto)
  }, [])

  useEffect(() => {
    if (!activo) return
    document.body.classList.add('modo-ironman')
    const t = setTimeout(() => setActivo(false), DURACION_MS)
    return () => {
      clearTimeout(t)
      document.body.classList.remove('modo-ironman')
    }
  }, [activo])

  if (!activo) return null
  return (
    <div className="ironman" role="status" aria-live="polite" onClick={() => setActivo(false)} title="Clic para cerrar">
      <div className="ironman-reticula" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="ironman-texto">
        <div className="ironman-rotulo">PROTOCOLO STARK</div>
        <div className="ironman-titulo">MODO IRON MAN</div>
        <div className="ironman-sub">AC/DC · Back in Black</div>
      </div>
    </div>
  )
}
