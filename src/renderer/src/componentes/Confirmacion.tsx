/**
 * Diálogo de confirmación de acciones: el proceso principal pregunta antes de ejecutar una herramienta
 * con riesgo. Enter = Permitir, Escape = Denegar. "No volver a preguntar" se desactiva si es peligroso.
 */
import { useEffect, useRef, useState } from 'react'
import type { ConfirmationRequest } from '@shared/types'
import { vistaPreviaMensaje, type VistaPreviaMensaje } from '../estado/herramientas'
import { iniciales } from '../estado/telefonos'
import { formatoHora } from '../estado/utilidades'
import { useZenpas } from '../estado/ZenpasContexto'
import { IconoAlerta, IconoCheck, IconoClip, IconoEscudo, IconoTelegram, IconoWhatsapp } from './Iconos'

const TITULO_RIESGO = { seguro: 'Acción segura', moderado: 'Acción con riesgo moderado', peligroso: 'Acción peligrosa' } as const
const AYUDA_RIESGO = {
  seguro: 'No modifica nada importante.',
  moderado: 'Puede cambiar archivos o ajustes de tu equipo.',
  peligroso: 'Puede borrar datos o cambiar el sistema. Revisa los detalles antes de permitirla.'
} as const

/** Herramientas que solo miran (no cambian nada): el aviso genérico «puede cambiar archivos» confundía. */
const AYUDA_HERRAMIENTA: Record<string, string> = {
  ver_pantalla: 'Zenpas mirará lo que hay en tu pantalla y lo analizará con IA. No cambia nada.',
  leer_pantalla: 'Zenpas leerá el texto de tu pantalla. No cambia nada.',
  captura_pantalla: 'Zenpas guardará una captura de tu pantalla.',
  ver_camara: 'Zenpas tomará una foto con la cámara y la analizará con IA. No la guarda.'
}

function valorLegible(v: unknown): string {
  if (typeof v === 'string') return v
  return JSON.stringify(v, null, 2)
}

/** Vista previa tipo burbuja de chat para enviar_whatsapp / enviar_telegram. */
function BurbujaMensaje({ v }: { v: VistaPreviaMensaje }): React.JSX.Element {
  const App = v.app === 'whatsapp' ? IconoWhatsapp : IconoTelegram
  const { settings } = useZenpas()
  const hora = formatoHora(new Date(), settings.timeFormat)
  return (
    <div className={`previa-mensaje previa-${v.app}`} aria-label={`Vista previa del mensaje para ${v.destinatario}`}>
      <header className="previa-cabecera">
        <span className="previa-avatar" aria-hidden="true">
          {iniciales(v.destinatario)}
        </span>
        <span className="previa-quien">
          <strong>{v.destinatario}</strong>
          <span className="mono">{v.detalle ?? (v.app === 'whatsapp' ? 'WhatsApp' : 'Telegram')}</span>
        </span>
        <span className="previa-app">
          <App tam={15} /> {v.app === 'whatsapp' ? 'WhatsApp' : 'Telegram'}
        </span>
      </header>
      <div className="previa-hilo">
        {v.adjunto && (
          <div className="burbuja burbuja-adjunto">
            <IconoClip tam={15} />
            <span className="recortar">{v.adjunto}</span>
          </div>
        )}
        <div className="burbuja">
          <p>{v.texto || <span className="tenue">(sin texto)</span>}</p>
          <span className="burbuja-hora mono">
            {hora}
            <IconoCheck tam={12} />
          </span>
        </div>
      </div>
    </div>
  )
}

export function Confirmacion(): React.JSX.Element | null {
  const [cola, setCola] = useState<ConfirmationRequest[]>([])
  const [recordar, setRecordar] = useState(false)
  const permitirRef = useRef<HTMLButtonElement>(null)
  const actual = cola[0]

  useEffect(() => window.zenpas.tools.onConfirm((req) => setCola((c) => [...c, req])), [])
  // el proceso principal la dio por rechazada (caducó o se canceló el turno): se cierra sola
  useEffect(() => window.zenpas.tools.onConfirmClosed?.((id) => setCola((c) => c.filter((r) => r.id !== id))), [])

  useEffect(() => {
    setRecordar(false)
    if (actual) setTimeout(() => permitirRef.current?.focus(), 30)
  }, [actual])

  const responder = (ok: boolean): void => {
    if (!actual) return
    void window.zenpas.tools.respond(actual.id, ok, ok && recordar && actual.risk !== 'peligroso')
    setCola((c) => c.slice(1))
  }

  useEffect(() => {
    if (!actual) return
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        responder(false)
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault()
        responder(true)
      }
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  })

  if (!actual) return null
  const peligroso = actual.risk === 'peligroso'
  const args = Object.entries(actual.arguments ?? {})
  const previa = vistaPreviaMensaje(actual.tool, actual.arguments)
  return (
    <div className="velo" role="presentation">
      <div className={`dialogo confirmacion esquinas riesgo-${actual.risk}`} role="alertdialog" aria-modal="true" aria-labelledby="conf-titulo" aria-describedby="conf-resumen">
        <div className="conf-franja" aria-hidden="true" />
        <header className="conf-cabecera">
          <span className="conf-icono">{peligroso ? <IconoAlerta tam={26} /> : <IconoEscudo tam={26} />}</span>
          <div>
            <p className="conf-nivel">{TITULO_RIESGO[actual.risk]}</p>
            <h2 id="conf-titulo">{previa ? `¿Envío este mensaje a ${previa.destinatario}?` : '¿Permites esta acción?'}</h2>
            <p className="conf-tool mono">{actual.tool}</p>
          </div>
        </header>
        <p id="conf-resumen" className="conf-resumen">
          {actual.summary}
        </p>
        <p className="conf-ayuda">{previa ? 'Revisa el destinatario y el texto: así se enviará.' : (AYUDA_HERRAMIENTA[actual.tool] ?? AYUDA_RIESGO[actual.risk])}</p>
        {previa && <BurbujaMensaje v={previa} />}
        {!previa && args.length > 0 && (
          <dl className="conf-args">
            {args.map(([k, v]) => (
              <div key={k} className="conf-arg">
                <dt>{k}</dt>
                <dd className="mono">{valorLegible(v)}</dd>
              </div>
            ))}
          </dl>
        )}
        <label className={`casilla ${peligroso ? 'deshabilitada' : ''}`} title={peligroso ? 'Las acciones peligrosas siempre se confirman' : undefined}>
          <input type="checkbox" checked={recordar && !peligroso} disabled={peligroso} onChange={(e) => setRecordar(e.target.checked)} />
          <span className="casilla-caja" aria-hidden="true" />
          <span>
            No volver a preguntar en esta sesión
            {peligroso && <small>Las acciones peligrosas siempre se confirman.</small>}
          </span>
        </label>
        <footer className="conf-botones">
          <button type="button" className="boton secundario" onClick={() => responder(false)}>
            Denegar <kbd>Esc</kbd>
          </button>
          <button ref={permitirRef} type="button" className={`boton ${peligroso ? 'peligro' : 'primario'}`} onClick={() => responder(true)}>
            {previa ? 'Enviar' : 'Permitir'} <kbd>Enter</kbd>
          </button>
        </footer>
        {cola.length > 1 && <p className="conf-cola">{cola.length - 1} confirmación(es) más en espera</p>}
      </div>
    </div>
  )
}
