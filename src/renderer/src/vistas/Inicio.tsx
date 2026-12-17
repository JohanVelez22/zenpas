/** Vista principal: el orbe, los widgets HUD, los subtítulos, la entrada y el panel de chat. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Orbe } from '../orbe/Orbe'
import { useZenpas } from '../estado/ZenpasContexto'
import { formatoHora, textoParaVoz } from '../estado/utilidades'
import { Markdown } from '../componentes/Markdown'
import { IconoChat, IconoCerrar, IconoCheck, IconoEnviar, IconoMicro, IconoNuevo, IconoParar, IconoAlerta } from '../componentes/Iconos'
import type { MensajeUI, TarjetaHerramienta } from '../estado/tipos'
import { describirHerramienta } from '../estado/herramientas'
import { HistorialEntrada } from '../estado/historialEntrada'
import { IconoHerramienta } from '../componentes/IconoHerramienta'
import { ChipNavegador } from '../componentes/ChipNavegador'

export function formatoAtajo(a: string): string {
  return a
    .split('+')
    .map((k) => (k === 'Control' ? 'Ctrl' : k === 'Space' ? 'Espacio' : k === 'CommandOrControl' ? 'Ctrl' : k))
    .join('+')
}

const capitalizar = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

function Reloj(): React.JSX.Element {
  const { settings, actualizar } = useZenpas()
  const formato = settings.timeFormat ?? '12h'
  const [ahora, setAhora] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 1000 * 15)
    return () => clearInterval(t)
  }, [])
  // «3:11 p. m.»: la hora grande y «p. m.» pequeño al lado (en monoespaciada quedaba muy separada)
  const texto = formatoHora(ahora, formato).replace(/\u00a0|\u202f/g, ' ')
  const [, hora = texto, sufijo = ''] = /^(\d{1,2}:\d{2})\s*(.*)$/.exec(texto) ?? []
  return (
    <div className="hud hud-reloj">
      <button
        type="button"
        className="hud-hora"
        title={`Cambiar a ${formato === '12h' ? '24' : '12'} horas`}
        onClick={() => void actualizar({ timeFormat: formato === '12h' ? '24h' : '12h' })}
      >
        {/* los dos puntos laten cada segundo, como en un reloj de sistema */}
        <span>
          {hora.split(':').map((parte, i) => (
            <span key={i}>
              {i > 0 && <span className="hud-dos-puntos">:</span>}
              {parte}
            </span>
          ))}
        </span>
        {sufijo && <span className="hud-sufijo">{sufijo.replace(/\s/g, '')}</span>}
      </button>
      <div className="hud-pequeno">{capitalizar(ahora.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>
    </div>
  )
}

function WidgetCerebro(): React.JSX.Element {
  const { settings, irA } = useZenpas()
  const p = settings.providers.find((x) => x.id === settings.activeProviderId)
  // local, Ollama y LM Studio eligen solos el modelo instalado si no hay ninguno seleccionado
  const autoModelo = p && (p.kind === 'local' || p.kind === 'ollama' || p.kind === 'lmstudio')
  const modelo = p?.model ? (p.kind === 'local' ? p.model.split(/[\\/]/).pop()?.replace(/\.gguf$/i, '') : p.model) : autoModelo ? 'modelo automático' : 'sin modelo'
  return (
    <button type="button" className="hud hud-cerebro" onClick={() => irA('ajustes', 'cerebro')} title="Cambiar el cerebro">
      <div className="hud-etiqueta">Cerebro</div>
      <div className="hud-valor">{p?.name ?? 'Sin configurar'}</div>
      <div className="hud-pequeno mono recortar">{modelo}</div>
    </button>
  )
}

function WidgetMemoria(): React.JSX.Element | null {
  const { info } = useZenpas()
  if (!info) return null
  const usada = Math.max(0, info.totalRamGB - info.freeRamGB)
  const d = info.disco
  const discoUsado = d ? Math.max(0, d.totalGB - d.libreGB) : 0
  return (
    <div className="hud hud-ram">
      <Medidor etiqueta="Memoria del equipo" usado={usada} total={info.totalRamGB} />
      {d && d.totalGB > 0 && <Medidor etiqueta={`Disco ${d.unidad}`} usado={discoUsado} total={d.totalGB} libre={d.libreGB} />}
    </div>
  )
}

/** uso de un recurso con barra segmentada (RAM, disco) */
function Medidor({ etiqueta, usado, total, libre }: { etiqueta: string; usado: number; total: number; libre?: number }): React.JSX.Element {
  const frac = total ? usado / total : 0
  const segmentos = 24
  const fmt = (gb: number): string => (gb >= 1000 ? `${(gb / 1024).toFixed(2)} TB` : `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} GB`)
  return (
    <div className="hud-medidor" title={libre !== undefined ? `${fmt(libre)} libres` : undefined}>
      <div className="hud-etiqueta">{etiqueta}</div>
      <div className="hud-valor mono">
        {fmt(usado).replace(/ (GB|TB)$/, '')} <span className="hud-tenue">/ {fmt(total)}</span>
      </div>
      <div className="segmentos" aria-hidden="true">
        {Array.from({ length: segmentos }, (_, i) => (
          <span key={i} className={i / segmentos < frac ? (i / segmentos > 0.85 ? 'lleno alto' : 'lleno') : ''} />
        ))}
      </div>
    </div>
  )
}

function WidgetVoz(): React.JSX.Element {
  const { settings, voz } = useZenpas()
  const palabra = settings.voice.wakeWords[0] ?? 'zenpas'
  let texto = settings.voice.wakeWordEnabled ? `Atento a «${capitalizar(palabra)}»` : 'Palabra de activación apagada'
  if (voz.estado === 'cargando') texto = `Preparando el oído ${Math.round(voz.cargaModelo * 100)} %`
  if (voz.estado === 'inactivo') texto = 'Micrófono en pausa'
  if (voz.error) texto = voz.error
  return (
    <div className="hud hud-voz">
      <div className="hud-etiqueta">Oído</div>
      <div className={`hud-valor ${voz.error ? 'texto-error' : ''}`}>{texto}</div>
      <div className="hud-pequeno mono">Hablar: {formatoAtajo(settings.voice.pushToTalkHotkey)}</div>
    </div>
  )
}

function TarjetaTool({ t }: { t: TarjetaHerramienta }): React.JSX.Element {
  const [abierta, setAbierta] = useState(false)
  const duracion = t.fin ? `${((t.fin - t.inicio) / 1000).toFixed(1)} s` : ''
  const d = describirHerramienta(t.nombre, t.argumentos, t.estado)
  return (
    <div className={`tarjeta-tool estado-${t.estado} tool-${d.icono}`}>
      <button type="button" className="tool-cabecera" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta} title={t.nombre}>
        <span className="tool-tipo" aria-hidden="true">
          <IconoHerramienta clave={d.icono} tam={16} />
          <span className="tool-indicador">{t.estado === 'ok' ? <IconoCheck tam={10} /> : t.estado === 'error' ? <IconoAlerta tam={10} /> : <span className="girador" />}</span>
        </span>
        <span className="tool-textos">
          <span className="tool-nombre">
            {d.texto}
            {t.estado === 'ejecutando' ? '…' : ''}
          </span>
          {d.extracto && <span className="tool-extracto">{d.extracto}</span>}
        </span>
        <span className="tool-estado">{t.estado === 'ejecutando' ? 'en curso' : t.estado === 'ok' ? duracion || 'hecho' : 'falló'}</span>
      </button>
      {abierta && (
        <div className="tool-detalle mono">
          <div className="tool-sub">Herramienta</div>
          <pre>{t.nombre}</pre>
          <div className="tool-sub">Argumentos</div>
          <pre>{JSON.stringify(t.argumentos, null, 2)}</pre>
          {t.resultado && (
            <>
              <div className="tool-sub">Resultado</div>
              <pre>{t.resultado.length > 1200 ? t.resultado.slice(0, 1200) + '…' : t.resultado}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Mensaje({ m, nombre }: { m: MensajeUI; nombre: string }): React.JSX.Element {
  const { settings } = useZenpas()
  return (
    <article className={`mensaje mensaje-${m.rol}`}>
      <div className="mensaje-autor">
        {m.rol === 'user' ? 'Tú' : nombre}
        <time className="mono">{formatoHora(m.creado, settings.timeFormat)}</time>
      </div>
      {m.herramientas.length > 0 && (
        <div className="mensaje-tools">
          {m.herramientas.map((t) => (
            <TarjetaTool key={t.id} t={t} />
          ))}
        </div>
      )}
      {(m.texto || m.enCurso) && (
        <div className="mensaje-cuerpo">{m.rol === 'user' ? <p>{m.texto}</p> : <Markdown texto={m.texto} enCurso={m.enCurso} />}</div>
      )}
      {m.error && <div className="mensaje-error">{m.error}</div>}
    </article>
  )
}

function PanelChat(): React.JSX.Element {
  const { mensajes, settings, setChatAbierto, nuevaConversacion, enviar } = useZenpas()
  const lista = useRef<HTMLDivElement>(null)
  const pegado = useRef(true)
  useEffect(() => {
    const el = lista.current
    if (el && pegado.current) el.scrollTop = el.scrollHeight
  }, [mensajes])
  const sugerencias = ['¿Qué tiempo hace hoy?', '¿Qué ves en mi pantalla?', 'Pon algo de música', 'Escríbele a mamá por WhatsApp']
  return (
    <aside className="panel-chat vidrio esquinas" aria-label="Conversación">
      <header className="panel-cabecera">
        <h2>Conversación</h2>
        <div className="panel-acciones">
          <button type="button" className="boton-icono" title="Nueva conversación" aria-label="Nueva conversación" onClick={nuevaConversacion}>
            <IconoNuevo tam={17} />
          </button>
          <button type="button" className="boton-icono" title="Cerrar panel" aria-label="Cerrar panel" onClick={() => setChatAbierto(false)}>
            <IconoCerrar tam={16} />
          </button>
        </div>
      </header>
      <div
        className="panel-mensajes"
        ref={lista}
        onScroll={(e) => {
          const el = e.currentTarget
          pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {mensajes.length === 0 ? (
          <div className="vacio">
            <p>Aún no habéis hablado. Escribe abajo, pulsa el orbe o prueba con:</p>
            <div className="sugerencias">
              {sugerencias.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => void enviar(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          mensajes.map((m) => <Mensaje key={m.id} m={m} nombre={settings.assistantName || 'Zenpas'} />)
        )}
      </div>
    </aside>
  )
}

function Entrada(): React.JSX.Element {
  const { enviar, generando, detener, voz, orbe, chatAbierto, setChatAbierto, settings } = useZenpas()
  const [texto, setTexto] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const historial = useRef<HistorialEntrada | null>(null)
  historial.current ??= new HistorialEntrada()
  const mandar = (): void => {
    if (!texto.trim()) return
    historial.current!.anadir(texto)
    void enviar(texto)
    setTexto('')
  }
  /** pone un texto del historial con el cursor al final */
  const poner = (t: string): void => {
    setTexto(t)
    requestAnimationFrame(() => {
      const el = ref.current
      if (el) el.selectionStart = el.selectionEnd = el.value.length
    })
  }
  useEffect(() => {
    // Ctrl+K enfoca la entrada desde cualquier sitio
    const t = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        ref.current?.focus()
      }
    }
    window.addEventListener('keydown', t)
    return () => window.removeEventListener('keydown', t)
  }, [])
  const escuchando = orbe === 'escuchando'
  return (
    <div className="entrada-chat vidrio">
      <button
        type="button"
        className={`boton-micro ${escuchando ? 'activo' : ''}`}
        aria-label={escuchando ? 'Dejar de escuchar' : 'Hablar'}
        title={escuchando ? 'Dejar de escuchar' : `Hablar (${formatoAtajo(settings.voice.pushToTalkHotkey)})`}
        onClick={() => (escuchando ? voz.detener() : voz.activar())}
      >
        <IconoMicro tam={19} />
      </button>
      <textarea
        ref={ref}
        rows={1}
        value={texto}
        placeholder={`Escribe a ${settings.assistantName || 'Zenpas'}… (↑ repite lo último)`}
        aria-label="Mensaje"
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            mandar()
            return
          }
          // ↑ / ↓ recorren lo que ya escribiste (solo en la primera / última línea, como en una terminal)
          const el = e.currentTarget
          if (e.key === 'ArrowUp' && !e.shiftKey && !el.value.slice(0, el.selectionStart).includes('\n')) {
            const t = historial.current!.anterior(el.value)
            if (t !== null) {
              e.preventDefault()
              poner(t)
            }
          } else if (e.key === 'ArrowDown' && !e.shiftKey && !el.value.slice(el.selectionEnd).includes('\n')) {
            const t = historial.current!.siguiente()
            if (t !== null) {
              e.preventDefault()
              poner(t)
            }
          }
        }}
      />
      {generando ? (
        <button type="button" className="boton-enviar parar" aria-label="Detener respuesta" title="Detener" onClick={detener}>
          <IconoParar tam={18} />
        </button>
      ) : (
        <button type="button" className="boton-enviar" aria-label="Enviar" title="Enviar (Enter)" disabled={!texto.trim()} onClick={mandar}>
          <IconoEnviar tam={18} />
        </button>
      )}
      <span className="entrada-separador" aria-hidden="true" />
      <button
        type="button"
        className={`boton-icono ${chatAbierto ? 'activo' : ''}`}
        aria-label={chatAbierto ? 'Ocultar conversación' : 'Mostrar conversación'}
        aria-pressed={chatAbierto}
        title="Conversación"
        onClick={() => setChatAbierto((v) => !v)}
      >
        <IconoChat tam={19} />
      </button>
    </div>
  )
}

export function Inicio(): React.JSX.Element {
  const { orbe, settings, voz, mensajes, ultimaFrase, chatAbierto } = useZenpas()
  const ultimo = [...mensajes].reverse().find((m) => m.rol === 'assistant')
  const herramientaActiva = ultimo?.herramientas.find((h) => h.estado === 'ejecutando')

  const estadoTexto = useMemo(() => {
    const palabra = capitalizar(settings.voice.wakeWords[0] ?? 'zenpas')
    switch (orbe) {
      case 'escuchando':
        return 'Te escucho…'
      case 'pensando':
        return 'Pensando…'
      case 'hablando':
        return 'Pulsa el orbe para interrumpir'
      case 'ejecutando':
        return herramientaActiva ? `${describirHerramienta(herramientaActiva.nombre, herramientaActiva.argumentos, 'ejecutando').texto}…` : 'Ejecutando…'
      case 'error':
        return 'Algo ha fallado. Mira el aviso de la esquina.'
      default:
        return settings.voice.wakeWordEnabled
          ? `Di «${palabra}» o pulsa ${formatoAtajo(settings.voice.pushToTalkHotkey)}`
          : `Pulsa el orbe o ${formatoAtajo(settings.voice.pushToTalkHotkey)} para hablar`
    }
  }, [orbe, settings.voice, herramientaActiva])

  const subtitulo = ultimo?.texto ? textoParaVoz(ultimo.texto.replace(/```[\s\S]*?(```|$)/g, ' ')) : ''
  const subtituloCorto = subtitulo.length > 220 ? '…' + subtitulo.slice(-220).replace(/^\S*\s/, '') : subtitulo

  const alPulsarOrbe = (): void => {
    if (voz.hablando || orbe === 'hablando') voz.callar()
    else if (orbe === 'escuchando') voz.detener()
    else voz.activar()
  }

  return (
    <div className={`inicio ${chatAbierto ? 'con-chat' : ''}`}>
      <section className="escenario" aria-label="Asistente">
        <div className="hud-esquinas">
          <Reloj />
          <WidgetCerebro />
          <WidgetMemoria />
          <WidgetVoz />
        </div>
        <ChipNavegador />
        <div className="escenario-orbe">
          <Orbe estado={orbe} acento={settings.theme.accent} estilo={settings.theme.orbStyle} nivelRef={voz.nivelRef} radio={0.25} onActivar={alPulsarOrbe} />
        </div>
        <div className="escenario-texto">
          <p className="estado-texto" data-estado={orbe} aria-live="polite">
            {estadoTexto}
          </p>
          <div className="subtitulos" aria-live="polite">
            {ultimaFrase && settings.voice.showSubtitles !== false && <p className="subtitulo-usuario">«{ultimaFrase}»</p>}
            {subtituloCorto && settings.voice.showSubtitles !== false && <p className="subtitulo-respuesta">{subtituloCorto}</p>}
          </div>
        </div>
        <Entrada />
      </section>
      {chatAbierto && <PanelChat />}
    </div>
  )
}
