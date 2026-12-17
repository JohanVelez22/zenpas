/**
 * Chip HUD «Navegador: <título>» mientras el navegador de Zenpas está abierto.
 * Consulta browser.status() cada 3 s solo con la ventana visible, y en cuanto termina
 * una herramienta navegador_* (evento tool-end del cerebro).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserStatus } from '@shared/types'
import { dominio } from '../estado/herramientas'
import { useZenpas } from '../estado/ZenpasContexto'
import { IconoCerrar, IconoExpandir, IconoNavegador } from './Iconos'

const INTERVALO = 3000

export function useEstadoNavegador(): { estado: BrowserStatus | null; refrescar(): Promise<void>; cerrar(): Promise<void>; mostrar(): Promise<void> } {
  const [estado, setEstado] = useState<BrowserStatus | null>(null)
  const vivo = useRef(true)
  const api = window.zenpas

  const refrescar = useCallback(async () => {
    if (!api.browser?.status) return
    try {
      const s = await api.browser.status()
      if (vivo.current) setEstado(s)
    } catch {
      if (vivo.current) setEstado(null)
    }
  }, [api])

  useEffect(() => {
    vivo.current = true
    void refrescar()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void refrescar()
    }, INTERVALO)
    const alCambiarVisibilidad = (): void => {
      if (document.visibilityState === 'visible') void refrescar()
    }
    document.addEventListener('visibilitychange', alCambiarVisibilidad)

    // nombre de cada llamada en curso, para reaccionar al terminar una herramienta navegador_*
    const nombres = new Map<string, string>()
    const off = api.brain.onEvent((e) => {
      if (e.type === 'tool-start') nombres.set(e.call.id, e.call.name)
      else if (e.type === 'tool-end') {
        const n = nombres.get(e.callId)
        nombres.delete(e.callId)
        if (n?.startsWith('navegador_') || n === 'abrir_url') void refrescar()
      }
    })
    return () => {
      vivo.current = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', alCambiarVisibilidad)
      off()
    }
  }, [api, refrescar])

  const cerrar = useCallback(async () => {
    setEstado((s) => (s ? { ...s, open: false } : s))
    try {
      await api.browser.close()
    } finally {
      void refrescar()
    }
  }, [api, refrescar])

  const mostrar = useCallback(async () => {
    await api.browser.show()
  }, [api])

  return { estado, refrescar, cerrar, mostrar }
}

export function ChipNavegador(): React.JSX.Element | null {
  const { notificar } = useZenpas()
  const { estado, cerrar, mostrar } = useEstadoNavegador()
  if (!estado?.open) return null
  const titulo = estado.title?.trim() || (estado.url ? dominio(estado.url) : 'Página en blanco')
  const sitio = estado.url ? dominio(estado.url) : ''
  return (
    <div className="chip-navegador" role="status" aria-label={`Navegador abierto: ${titulo}`}>
      <div className="chip-nav-fila">
        <span className="chip-nav-icono" aria-hidden="true">
          <IconoNavegador tam={16} />
          <span className="chip-nav-pulso" />
        </span>
        <span className="chip-nav-textos">
          <span className="chip-nav-etiqueta">Navegador</span>
          <span className="chip-nav-titulo recortar" title={estado.url}>
            {titulo}
          </span>
        </span>
      </div>
      <div className="chip-nav-pie">
        <span className="chip-nav-sitio mono recortar">{sitio}</span>
        <button
          type="button"
          className="chip-nav-boton"
          title="Mostrar el navegador"
          onClick={() => void mostrar().catch((e) => notificar('error', 'No se pudo mostrar el navegador', String(e)))}
        >
          <IconoExpandir tam={13} /> Mostrar
        </button>
        <button
          type="button"
          className="chip-nav-boton cerrar"
          title="Cerrar el navegador"
          aria-label="Cerrar el navegador"
          onClick={() => void cerrar().catch((e) => notificar('error', 'No se pudo cerrar el navegador', String(e)))}
        >
          <IconoCerrar tam={13} /> Cerrar
        </button>
      </div>
    </div>
  )
}
