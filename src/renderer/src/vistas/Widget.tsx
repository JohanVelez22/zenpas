/**
 * Orbe flotante (?widget=1): solo el orbe sobre fondo transparente.
 *  - Todo el orbe se arrastra con el puntero (arrastre propio: el nativo de Windows hacía cosas raras).
 *  - Clic en el centro: empieza a escuchar (la voz vive en la ventana principal).
 *  - Doble clic: muestra la ventana principal.
 *  - Subtítulo diminuto con la última respuesta, que se desvanece solo.
 * No monta el estado global (ni micrófono ni voz): escucha el estado que publica la principal.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrainEvent, OrbState, Settings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { Orbe, ETIQUETAS_ESTADO } from '../orbe/Orbe'
import { useNivelSimulado } from '../orbe/nivelSimulado'
import { abrirCanalOrbe, activarDesdeWidget, arrastrarWidget, mostrarPrincipalDesdeWidget, type MensajeOrbe } from '../orbe/puenteWidget'
import { calcularPosicionWidget } from '../../../main/widget/posicion'
import { rgbCss, textoParaVoz } from '../estado/utilidades'
import { describirHerramienta } from '../estado/herramientas'
import { parametros } from '../mock/zenpasMock'
import '../estilos/widget.css'

const ESTADOS: OrbState[] = ['reposo', 'escuchando', 'pensando', 'hablando', 'ejecutando', 'error']
const esMock = typeof window !== 'undefined' && !!window.__ZENPAS_MOCK__
/** solo en el mock (capturas): estado fijo y subtítulo de ejemplo */
const estadoMock = ((): OrbState | null => {
  const e = esMock ? parametros.get('estado') : null
  return e && (ESTADOS as string[]).includes(e) ? (e as OrbState) : null
})()
const SUBTITULO_MOCK = 'Listo. He puesto tu lista «Concentración» en Spotify.'
/** tiempo que el subtítulo permanece visible */
const VIDA_SUBTITULO = 7000

function recortar(t: string, max = 90): string {
  const limpio = t.replace(/\s+/g, ' ').trim()
  return limpio.length > max ? limpio.slice(0, max - 1).trimEnd() + '…' : limpio
}

function OrbeFlotante({ tamano }: { tamano?: number }): React.JSX.Element {
  const [tema, setTema] = useState<Settings['theme']>(DEFAULT_SETTINGS.theme)
  const [estado, setEstado] = useState<OrbState>(estadoMock ?? 'reposo')
  const [subtitulo, setSubtitulo] = useState<{ texto: string; id: number } | null>(null)
  const [visible, setVisible] = useState(false)
  const nivelExterno = useRef({ nivel: 0, en: -Infinity })
  const nivelRef = useNivelSimulado(estado, nivelExterno)
  const ultimoTexto = useRef('')
  const clicPendiente = useRef<ReturnType<typeof setTimeout> | null>(null)

  const mostrarSubtitulo = useCallback((texto: string) => {
    const t = recortar(texto)
    if (!t || t === ultimoTexto.current) return
    ultimoTexto.current = t
    setSubtitulo({ texto: t, id: Date.now() })
  }, [])

  // ajustes: lectura inicial y refresco periódico (respaldo si el canal no llega)
  useEffect(() => {
    let vivo = true
    const leer = (): void =>
      void window.zenpas.settings
        .get()
        .then((s) => vivo && setTema((t) => (JSON.stringify(t) === JSON.stringify(s.theme) ? t : s.theme)))
        .catch(() => undefined)
    leer()
    const t = setInterval(leer, 5000)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [])

  // estado y respuestas: IPC (reenviado por el main) + canal directo con la ventana principal
  useEffect(() => {
    if (estadoMock) {
      if (esMock && parametros.get('subtitulo') === '1') mostrarSubtitulo(SUBTITULO_MOCK)
      return
    }
    const offOrbe = window.zenpas.system.onOrbState((s) => setEstado(s))
    const offCerebro = window.zenpas.brain.onEvent((e: BrainEvent) => {
      if (e.type === 'end' && e.message.content) mostrarSubtitulo(textoParaVoz(e.message.content))
      // cuenta lo que está haciendo (útil cuando Zenpas se recoge en el orbe mientras trabaja)
      if (e.type === 'tool-start') mostrarSubtitulo(`${describirHerramienta(e.call.name, e.call.arguments, 'ejecutando').texto}…`)
      if (e.type === 'error') setEstado('error')
    })
    const canal = abrirCanalOrbe()
    if (canal) {
      canal.onmessage = (ev: MessageEvent<MensajeOrbe>) => {
        const m = ev.data
        if (m?.tipo === 'estado') setEstado(m.estado)
        else if (m?.tipo === 'nivel') nivelExterno.current = { nivel: m.nivel, en: performance.now() }
        else if (m?.tipo === 'tema') setTema(m.tema)
        else if (m?.tipo === 'respuesta') mostrarSubtitulo(m.texto)
      }
      canal.postMessage({ tipo: 'hola' } satisfies MensajeOrbe)
    }
    return () => {
      offOrbe()
      offCerebro()
      canal?.close()
    }
  }, [mostrarSubtitulo])

  // el subtítulo se desvanece solo
  useEffect(() => {
    if (!subtitulo) return
    setVisible(true)
    if (estadoMock) return
    const t1 = setTimeout(() => setVisible(false), VIDA_SUBTITULO)
    const t2 = setTimeout(() => setSubtitulo(null), VIDA_SUBTITULO + 700)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [subtitulo])

  // acento también en CSS (anillo de enfoque, subtítulo)
  useEffect(() => {
    document.documentElement.style.setProperty('--acento', tema.accent)
    document.documentElement.style.setProperty('--acento-rgb', rgbCss(tema.accent))
  }, [tema.accent])

  // arrastrar desde cualquier parte (también el centro): si el puntero se mueve más de 4 px es un
  // arrastre y no cuenta como clic
  const arrastre = useRef<{ x: number; y: number; movido: boolean } | null>(null)
  const huboArrastre = useRef(false)
  const cuadro = useRef(0)
  const alBajar = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    arrastre.current = { x: e.screenX, y: e.screenY, movido: false }
    huboArrastre.current = false
    arrastrarWidget('inicio')
  }
  const alMover = (e: React.PointerEvent): void => {
    const a = arrastre.current
    if (!a) return
    if (!a.movido && Math.hypot(e.screenX - a.x, e.screenY - a.y) < 4) return
    a.movido = true
    // una petición por fotograma: con ratones de 1000 Hz se encolaban cientos de movimientos
    if (cuadro.current) return
    cuadro.current = requestAnimationFrame(() => {
      cuadro.current = 0
      if (arrastre.current) arrastrarWidget('mover')
    })
  }
  const alSoltar = (e: React.PointerEvent): void => {
    const a = arrastre.current
    if (!a) return
    arrastre.current = null
    if (cuadro.current) cancelAnimationFrame(cuadro.current)
    cuadro.current = 0
    if (a.movido) arrastrarWidget('mover')
    huboArrastre.current = a.movido
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {
      /* ya liberado */
    }
    arrastrarWidget('fin')
  }

  // clic = escuchar; doble clic = ventana principal (se espera al posible segundo clic)
  const alClic = (e: React.MouseEvent): void => {
    if (huboArrastre.current) {
      huboArrastre.current = false
      return
    }
    if (e.detail > 1) return
    if (clicPendiente.current) clearTimeout(clicPendiente.current)
    clicPendiente.current = setTimeout(() => {
      clicPendiente.current = null
      activarDesdeWidget()
    }, 230)
  }
  const alDobleClic = (): void => {
    if (clicPendiente.current) clearTimeout(clicPendiente.current)
    clicPendiente.current = null
    mostrarPrincipalDesdeWidget()
  }
  useEffect(() => () => void (clicPendiente.current && clearTimeout(clicPendiente.current)), [])

  const pequeno = (tamano ?? window.innerWidth) < 124

  return (
    <div className="widget" data-estado={estado}>
      <div className="widget-arrastre" aria-hidden="true" onPointerDown={alBajar} onPointerMove={alMover} onPointerUp={alSoltar} onPointerCancel={alSoltar} onDoubleClick={alDobleClic} />
      <Orbe
        className="widget-orbe"
        estado={estado}
        acento={tema.accent}
        estilo={tema.orbStyle}
        colores={tema.stateColors}
        monocromo={tema.monochrome}
        nivelRef={nivelRef}
        radio={0.235}
        simple
      />
      <button
        type="button"
        className="widget-centro"
        aria-label={`${ETIQUETAS_ESTADO[estado]}. Pulsa para hablar; doble clic para abrir Zenpas`}
        title="Clic: hablar · Doble clic: abrir Zenpas · Arrastra para moverlo"
        onPointerDown={alBajar}
        onPointerMove={alMover}
        onPointerUp={alSoltar}
        onPointerCancel={alSoltar}
        onClick={alClic}
        onDoubleClick={alDobleClic}
      />
      {subtitulo && !pequeno && (
        <p key={subtitulo.id} className={`widget-subtitulo ${visible ? 'visible' : ''}`} aria-live="polite">
          {subtitulo.texto}
        </p>
      )}
    </div>
  )
}

/** Solo en el mock: un escritorio de Windows simulado para ver el widget en contexto. */
function EscritorioSimulado(): React.JSX.Element {
  const [w, setW] = useState<Settings['widget']>(DEFAULT_SETTINGS.widget)
  useEffect(() => {
    void window.zenpas.settings.get().then((s) => setW(s.widget))
  }, [])
  const barra = 48
  const area = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight - barra }
  const r = calcularPosicionWidget(w, [area])
  return (
    <div className="escritorio">
      <div className="escritorio-ventana" aria-hidden="true">
        <div className="escritorio-ventana-barra">
          <span>Informe trimestral.docx — Word</span>
          <i />
          <i />
          <i />
        </div>
        <div className="escritorio-ventana-cuerpo">
          <b style={{ width: '46%' }} />
          {[92, 88, 95, 71, 0, 90, 84, 93, 62, 0, 89, 94, 78].map((a, i) => (a ? <span key={i} style={{ width: `${a}%` }} /> : <br key={i} />))}
        </div>
      </div>
      <div className="escritorio-barra" style={{ height: barra }} aria-hidden="true">
        <div className="escritorio-iconos">
          {['#3b82f6', '#f59e0b', '#22c55e', '#e11d48', '#8b5cf6', '#0ea5e9'].map((c) => (
            <i key={c} style={{ background: c }} />
          ))}
        </div>
        <span className="escritorio-hora">
          10:42
          <br />
          07/12/2026
        </span>
      </div>
      <div className="escritorio-widget" style={{ left: r.x, top: r.y, width: r.width, height: r.height }}>
        <OrbeFlotante tamano={r.width} />
      </div>
    </div>
  )
}

export function Widget(): React.JSX.Element {
  if (esMock && parametros.get('escritorio') === '1') return <EscritorioSimulado />
  return <OrbeFlotante />
}
