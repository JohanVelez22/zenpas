/**
 * Envoltorio de la ventana principal para todo lo relativo al orbe:
 *  - provee a cada <Orbe> los colores por estado del tema;
 *  - si el orbe flotante está activado, le publica estado, nivel de audio, tema y última respuesta.
 */
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useZenpas } from '../estado/ZenpasContexto'
import { textoParaVoz } from '../estado/utilidades'
import { TemaOrbeContexto, type TemaOrbe } from './TemaOrbe'
import { abrirCanalOrbe, publicarEstadoPorIpc, type MensajeOrbe } from './puenteWidget'

export function OrbeGlobal({ children }: { children: ReactNode }): React.JSX.Element {
  const { settings, orbe, voz, mensajes } = useZenpas()
  const { stateColors, monochrome } = settings.theme
  const tema = useMemo<TemaOrbe>(() => ({ stateColors, monochrome }), [stateColors, monochrome])
  const widget = settings.widget.enabled

  const canal = useRef<BroadcastChannel | null>(null)
  const ultimo = useRef({ orbe, theme: settings.theme, respuesta: '' })
  ultimo.current.orbe = orbe
  ultimo.current.theme = settings.theme

  const enviar = (m: MensajeOrbe): void => {
    try {
      canal.current?.postMessage(m)
    } catch {
      /* canal cerrado */
    }
  }

  // abre el canal solo mientras el widget esté activado; responde al saludo del widget
  useEffect(() => {
    if (!widget) return
    const c = abrirCanalOrbe()
    canal.current = c
    if (!c) return
    c.onmessage = (e: MessageEvent<MensajeOrbe>) => {
      if (e.data?.tipo !== 'hola') return
      const u = ultimo.current
      c.postMessage({ tipo: 'tema', tema: u.theme } satisfies MensajeOrbe)
      c.postMessage({ tipo: 'estado', estado: u.orbe } satisfies MensajeOrbe)
      if (u.respuesta) c.postMessage({ tipo: 'respuesta', texto: u.respuesta } satisfies MensajeOrbe)
    }
    return () => {
      c.close()
      canal.current = null
    }
  }, [widget])

  useEffect(() => {
    if (!widget) return
    enviar({ tipo: 'estado', estado: orbe })
    publicarEstadoPorIpc(orbe)
  }, [widget, orbe])

  useEffect(() => {
    if (widget) enviar({ tipo: 'tema', tema: settings.theme })
  }, [widget, settings.theme])

  // última respuesta terminada del asistente → subtítulo del widget
  const respuesta = useMemo(() => {
    const m = [...mensajes].reverse().find((x) => x.rol === 'assistant' && !x.enCurso && x.texto)
    return m ? textoParaVoz(m.texto) : ''
  }, [mensajes])
  useEffect(() => {
    ultimo.current.respuesta = respuesta
    if (widget && respuesta) enviar({ tipo: 'respuesta', texto: respuesta })
  }, [widget, respuesta])

  // nivel de audio a ~25 Hz, solo cuando el orbe reacciona a la voz
  const nivelRef = voz.nivelRef
  const reactivo = orbe === 'escuchando' || orbe === 'hablando'
  useEffect(() => {
    if (!widget || !reactivo) return
    const t = setInterval(() => enviar({ tipo: 'nivel', nivel: Math.round(Math.max(0, Math.min(1, nivelRef.current)) * 1000) / 1000 }), 40)
    return () => clearInterval(t)
  }, [widget, reactivo, nivelRef])

  return <TemaOrbeContexto.Provider value={tema}>{children}</TemaOrbeContexto.Provider>
}
