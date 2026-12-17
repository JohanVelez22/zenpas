/** Modo compacto: solo el orbe flotante, pequeño y siempre encima. */
import { useZenpas } from '../estado/ZenpasContexto'
import { Orbe } from '../orbe/Orbe'
import { IconoExpandir, IconoCerrar } from '../componentes/Iconos'
import { TEXTO_ESTADO } from '../componentes/Marco'
import { textoParaVoz } from '../estado/utilidades'

export function Compacto(): React.JSX.Element {
  const { orbe, settings, voz, setCompacto, mensajes } = useZenpas()
  const ultimo = [...mensajes].reverse().find((m) => m.rol === 'assistant' && m.texto)
  const texto = ultimo ? textoParaVoz(ultimo.texto) : ''
  const alPulsar = (): void => {
    if (voz.hablando) voz.callar()
    else if (orbe === 'escuchando') voz.detener()
    else voz.activar()
  }
  return (
    <div className="compacto">
      <div className="compacto-barra">
        <span className="barra-estado" data-estado={orbe}>
          {TEXTO_ESTADO[orbe]}
        </span>
        <span className="arrastre" />
        <button type="button" className="boton-ventana" aria-label="Volver a la ventana completa" title="Ventana completa" onClick={() => setCompacto(false)}>
          <IconoExpandir tam={15} />
        </button>
        <button type="button" className="boton-ventana cerrar" aria-label="Ocultar" title="Ocultar" onClick={() => window.zenpas.window.hide()}>
          <IconoCerrar tam={15} />
        </button>
      </div>
      <div className="compacto-orbe">
        <Orbe estado={orbe} acento={settings.theme.accent} estilo={settings.theme.orbStyle} nivelRef={voz.nivelRef} radio={0.24} simple onActivar={alPulsar} />
      </div>
      <p className="compacto-texto" aria-live="polite">
        {orbe === 'reposo' ? `Di «${settings.voice.wakeWords[0] ?? 'zenpas'}» o pulsa el orbe` : texto.length > 140 ? texto.slice(0, 140) + '…' : texto || TEXTO_ESTADO[orbe]}
      </p>
    </div>
  )
}
