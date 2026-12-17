/**
 * Ajustes › Apariencia: acento y estilo del orbe, temas predefinidos, colores por estado
 * (con vista previa en vivo) y orbe flotante.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OrbState, Settings } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { Deslizador, Fila, Interruptor, Seccion, Segmentado } from '../../componentes/Controles'
import { IconoCheck, IconoRecargar } from '../../componentes/Iconos'
import { Orbe, ETIQUETAS_ESTADO } from '../../orbe/Orbe'
import { useNivelSimulado } from '../../orbe/nivelSimulado'
import {
  DEFAULT_STATE_COLORS,
  ESTADOS_ORBE,
  TEMAS_ORBE,
  esPersonalizado,
  limpiarColores,
  normalizarHex,
  resolverColorEstado,
  resolverColoresEstado,
  temaActivo,
  type TemaPredefinido
} from '../../orbe/colores'
import { TAM_MAX_WIDGET, TAM_MIN_WIDGET, tamanoWidget } from '../../../../main/widget/posicion'
import '../../estilos/apariencia.css'

type Tema = Settings['theme']

const MUESTRAS = ['#38e1ff', '#4d8dff', '#9a7bff', '#ff5cc8', '#ffb547', '#3dffa8', '#f2f5f8']
const MUESTRAS_ESTADO = ['#38e1ff', '#4d8dff', '#9a7bff', '#ff5cc8', '#ff4d5e', '#ffb547', '#3dffa8', '#f2f5f8']
const ESTILOS: { valor: Tema['orbStyle']; texto: string; desc: string }[] = [
  { valor: 'nucleo', texto: 'Núcleo', desc: 'Corazón brillante con instrumentación tipo JARVIS.' },
  { valor: 'anillos', texto: 'Reactor', desc: 'Anillos y segmentos HUD alrededor de un núcleo pequeño.' },
  { valor: 'plasma', texto: 'Plasma', desc: 'Una esfera grande de energía turbulenta, sin anillos.' },
  { valor: 'aro', texto: 'Aro de luz', desc: 'Un aro que gira y se enciende al escuchar, como un altavoz inteligente.' },
  { valor: 'ondas', texto: 'Ondas', desc: 'Curvas de luz que bailan con tu voz y la del asistente.' },
  { valor: 'galaxia', texto: 'Galaxia', desc: 'Brazos de estrellas que giran y se enroscan al pensar.' },
  { valor: 'cristal', texto: 'Cristal', desc: 'Un poliedro de luz que rota y crece al hablar.' },
  { valor: 'ecualizador', texto: 'Ecualizador', desc: 'Barras en círculo que suben con tu voz: ves al instante cuándo te oye.' },
  { valor: 'radar', texto: 'Radar', desc: 'Un barrido que gira y enciende ecos, más rápido al pensar.' },
  { valor: 'minimo', texto: 'Mínimo', desc: 'Un punto de luz que solo late. No distrae y casi no usa la gráfica.' }
]
const ESTADOS_DEMO: OrbState[] = ['reposo', 'escuchando', 'pensando', 'hablando', 'ejecutando']
const NOMBRES: Record<OrbState, string> = {
  reposo: 'En espera',
  escuchando: 'Escuchando',
  pensando: 'Pensando',
  hablando: 'Hablando',
  ejecutando: 'Ejecutando',
  error: 'Error'
}
const DESCRIPCIONES: Record<OrbState, string> = {
  reposo: 'Respira despacio mientras espera la palabra de activación.',
  escuchando: 'Se expande y reacciona a tu voz.',
  pensando: 'Gira en espiral mientras el cerebro responde.',
  hablando: 'Late al ritmo de la voz de Zenpas.',
  ejecutando: 'Segmentos de reactor mientras actúa en tu equipo.',
  error: 'Parpadea cuando algo sale mal.'
}
const ESQUINAS: { valor: Settings['widget']['corner']; texto: string }[] = [
  { valor: 'arriba-izquierda', texto: 'Arriba a la izquierda' },
  { valor: 'arriba-derecha', texto: 'Arriba a la derecha' },
  { valor: 'abajo-izquierda', texto: 'Abajo a la izquierda' },
  { valor: 'abajo-derecha', texto: 'Abajo a la derecha' }
]

/**
 * Borrador local del tema: los cambios se ven al instante y se guardan con un pequeño retardo
 * (el selector de color emite muchos eventos al arrastrar).
 */
function useTema(): [Tema, (t: Tema, inmediato?: boolean) => void] {
  const { settings, actualizar } = useZenpas()
  const [borrador, setBorrador] = useState<Tema>(settings.theme)
  const pendiente = useRef<{ t: ReturnType<typeof setTimeout>; tema: Tema } | null>(null)

  useEffect(() => {
    if (!pendiente.current) setBorrador(settings.theme)
  }, [settings.theme])

  const guardar = useCallback((t: Tema) => void actualizar({ theme: { ...t, stateColors: limpiarColores(t.stateColors) } }), [actualizar])

  const cambiar = useCallback(
    (t: Tema, inmediato = false) => {
      setBorrador(t)
      if (pendiente.current) clearTimeout(pendiente.current.t)
      if (inmediato) {
        pendiente.current = null
        guardar(t)
        return
      }
      pendiente.current = {
        tema: t,
        t: setTimeout(() => {
          pendiente.current = null
          guardar(t)
        }, 280)
      }
    },
    [guardar]
  )

  // si se sale de la pestaña con un cambio pendiente, se guarda igualmente
  useEffect(
    () => () => {
      if (pendiente.current) {
        clearTimeout(pendiente.current.t)
        guardar(pendiente.current.tema)
      }
    },
    [guardar]
  )
  return [borrador, cambiar]
}

export function AjustesApariencia(): React.JSX.Element {
  const [tema, cambiarTema] = useTema()
  return (
    <>
      <SeccionAcento tema={tema} cambiarTema={cambiarTema} />
      <SeccionTemas tema={tema} cambiarTema={cambiarTema} />
      <SeccionColoresEstado tema={tema} cambiarTema={cambiarTema} />
      <SeccionOrbeFlotante />
    </>
  )
}

interface PropsTema {
  tema: Tema
  cambiarTema(t: Tema, inmediato?: boolean): void
}

/* ───────────────────────── Acento y estilo ───────────────────────── */

function SeccionAcento({ tema, cambiarTema }: PropsTema): React.JSX.Element {
  const [vista, setVista] = useState<OrbState>('reposo')
  const [demo, setDemo] = useState(false)
  // la vista previa «habla» y «escucha» con un nivel de voz simulado (sin depender del micrófono)
  const nivelVista = useNivelSimulado(vista)
  // demostración: recorre todos los estados para ver cada animación
  useEffect(() => {
    if (!demo) return
    const t = setInterval(() => setVista((v) => ESTADOS_DEMO[(ESTADOS_DEMO.indexOf(v) + 1) % ESTADOS_DEMO.length]!), 2600)
    return () => clearInterval(t)
  }, [demo])
  return (
    <Seccion titulo="Apariencia" descripcion="Personaliza el color y el carácter del orbe.">
      <div className="apariencia">
        <div className="apariencia-vista">
          <div className="vista-previa">
            <Orbe
              estado={vista}
              acento={tema.accent}
              estilo={tema.orbStyle}
              colores={tema.stateColors}
              monocromo={tema.monochrome}
              nivelRef={nivelVista}
              radio={0.24}
            />
          </div>
          <Segmentado<OrbState>
            etiqueta="Estado de la vista previa"
            valor={vista}
            onCambiar={(v) => {
              setDemo(false)
              setVista(v)
            }}
            opciones={[
              { valor: 'reposo', texto: 'Reposo' },
              { valor: 'escuchando', texto: 'Escucha' },
              { valor: 'pensando', texto: 'Piensa' },
              { valor: 'hablando', texto: 'Habla' },
              { valor: 'ejecutando', texto: 'Actúa' }
            ]}
          />
          <button type="button" className={`boton secundario boton-demo ${demo ? 'activo' : ''}`} aria-pressed={demo} onClick={() => setDemo((d) => !d)}>
            {demo ? 'Detener demostración' : 'Ver todas las animaciones'}
          </button>
        </div>
        <div className="apariencia-controles">
          <div className="campo">
            <span className="campo-etiqueta">Color de acento</span>
            <div className="muestras">
              {MUESTRAS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`muestra ${tema.accent.toLowerCase() === c ? 'activa' : ''}`}
                  style={{ '--muestra': c } as React.CSSProperties}
                  aria-label={`Color ${c}`}
                  aria-pressed={tema.accent.toLowerCase() === c}
                  onClick={() => cambiarTema({ ...tema, accent: c }, true)}
                />
              ))}
              <label className="muestra personalizada" title="Elegir otro color">
                <input type="color" value={normalizarHex(tema.accent) ?? '#38e1ff'} onChange={(e) => cambiarTema({ ...tema, accent: e.target.value })} aria-label="Color personalizado" />
                <span className="mono">{tema.accent}</span>
              </label>
            </div>
          </div>
          <div className="campo">
            <span className="campo-etiqueta">Estilo del orbe</span>
            <div className="estilos-orbe" role="radiogroup" aria-label="Estilo del orbe">
              {ESTILOS.map((e) => (
                <button
                  key={e.valor}
                  type="button"
                  role="radio"
                  aria-checked={tema.orbStyle === e.valor}
                  className={`opcion-tarjeta ${tema.orbStyle === e.valor ? 'activa' : ''}`}
                  onClick={() => cambiarTema({ ...tema, orbStyle: e.valor }, true)}
                >
                  <span className="opcion-marca">{tema.orbStyle === e.valor && <IconoCheck tam={14} />}</span>
                  <span className="estilo-miniatura" aria-hidden="true">
                    <Orbe estado={vista} acento={tema.accent} estilo={e.valor} colores={tema.stateColors} monocromo={tema.monochrome} nivelRef={nivelVista} radio={0.3} simple />
                  </span>
                  <span className="estilo-texto">
                    <strong>{e.texto}</strong>
                    <span>{e.desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Seccion>
  )
}

/* ───────────────────────── Temas predefinidos ───────────────────────── */

function MiniaturaTema({ t }: { t: TemaPredefinido }): React.JSX.Element {
  return (
    <span className="tema-miniatura" style={{ '--c1': t.accent, '--c2': t.stateColors.pensando, '--c3': t.stateColors.hablando } as React.CSSProperties} aria-hidden="true">
      <span className="tema-miniatura-nucleo" />
      {ESTADOS_ORBE.map((e, i) => (
        <span key={e} className="tema-miniatura-punto" style={{ '--c': t.stateColors[e], '--a': `${i * 60 - 90}deg` } as React.CSSProperties} />
      ))}
    </span>
  )
}

function SeccionTemas({ tema, cambiarTema }: PropsTema): React.JSX.Element {
  const activo = temaActivo(tema)
  return (
    <Seccion titulo="Temas" descripcion="Un clic cambia el acento y los colores de todos los estados. Luego puedes retocar cada uno.">
      <div className="temas-orbe" role="radiogroup" aria-label="Temas predefinidos">
        {TEMAS_ORBE.map((t) => {
          const sel = activo?.id === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={sel}
              className={`tema-orbe ${sel ? 'activa' : ''}`}
              style={{ '--tema': t.accent } as React.CSSProperties}
              onClick={() => cambiarTema({ ...tema, accent: t.accent, stateColors: { ...t.stateColors }, monochrome: false }, true)}
            >
              <span className="opcion-marca">{sel && <IconoCheck tam={14} />}</span>
              <MiniaturaTema t={t} />
              <strong>{t.nombre}</strong>
              <span className="tema-orbe-desc">{t.descripcion}</span>
              <span className="tema-orbe-paleta" aria-hidden="true">
                {ESTADOS_ORBE.map((e) => (
                  <i key={e} style={{ background: t.stateColors[e] }} />
                ))}
              </span>
            </button>
          )
        })}
      </div>
    </Seccion>
  )
}

/* ───────────────────────── Colores por estado ───────────────────────── */

function FilaColorEstado({
  estado,
  tema,
  activo,
  onCambiar,
  onRestablecer,
  onEnfocar
}: {
  estado: OrbState
  tema: Tema
  activo: boolean
  onCambiar(c: string, inmediato?: boolean): void
  onRestablecer(): void
  onEnfocar(): void
}): React.JSX.Element {
  const color = resolverColorEstado(estado, tema)
  const propio = esPersonalizado(estado, tema)
  const bloqueado = tema.monochrome
  const origen = bloqueado ? 'Acento (monocromo)' : propio ? 'Personalizado' : DEFAULT_STATE_COLORS[estado] === null ? 'De serie: el acento' : 'De serie'
  return (
    <div
      className={`color-estado ${activo ? 'activo' : ''} ${bloqueado ? 'bloqueado' : ''}`}
      style={{ '--c': color } as React.CSSProperties}
      onPointerEnter={onEnfocar}
      onFocusCapture={onEnfocar}
      role="group"
      aria-label={`Color del estado ${NOMBRES[estado]}`}
    >
      <span className="color-estado-muestra" aria-hidden="true" />
      <div className="color-estado-texto">
        <strong>{NOMBRES[estado]}</strong>
        <span title={DESCRIPCIONES[estado]}>
          {origen}
          {propio && !bloqueado && <span className="color-estado-marca" aria-hidden="true" />}
        </span>
      </div>
      <div className="color-estado-rapidas">
        {MUESTRAS_ESTADO.map((c) => (
          <button
            key={c}
            type="button"
            disabled={bloqueado}
            className={`muestra mini ${color === c ? 'activa' : ''}`}
            style={{ '--muestra': c } as React.CSSProperties}
            aria-label={`${NOMBRES[estado]}: ${c}`}
            aria-pressed={color === c}
            onClick={() => onCambiar(c, true)}
          />
        ))}
      </div>
      <label className={`muestra personalizada ${bloqueado ? 'deshabilitada' : ''}`} title="Elegir otro color">
        <input type="color" value={color} disabled={bloqueado} onChange={(e) => onCambiar(e.target.value)} aria-label={`Color personalizado para ${NOMBRES[estado]}`} />
        <span className="mono">{color}</span>
      </label>
      <button type="button" className="boton fantasma pequeno" disabled={bloqueado || !propio} onClick={onRestablecer} title="Volver al color de serie">
        Restablecer
      </button>
    </div>
  )
}

function SeccionColoresEstado({ tema, cambiarTema }: PropsTema): React.JSX.Element {
  const [vista, setVista] = useState<OrbState>('reposo')
  const [ciclo, setCiclo] = useState(true)
  const nivelRef = useNivelSimulado(vista)
  const colores = resolverColoresEstado(tema)
  const hayPropios = ESTADOS_ORBE.some((e) => esPersonalizado(e, tema))

  useEffect(() => {
    if (!ciclo) return
    const t = setInterval(() => setVista((v) => ESTADOS_ORBE[(ESTADOS_ORBE.indexOf(v) + 1) % ESTADOS_ORBE.length]), 2600)
    return () => clearInterval(t)
  }, [ciclo])

  const elegir = (e: OrbState): void => {
    setCiclo(false)
    setVista(e)
  }
  const cambiarColor = (e: OrbState, c: string, inmediato?: boolean): void => {
    const hex = normalizarHex(c)
    if (hex) cambiarTema({ ...tema, stateColors: { ...tema.stateColors, [e]: hex } }, inmediato)
  }
  const restablecer = (e: OrbState): void => {
    const resto = { ...tema.stateColors }
    delete resto[e]
    cambiarTema({ ...tema, stateColors: resto }, true)
  }

  return (
    <Seccion
      titulo="Colores por estado"
      descripcion="Cada estado del orbe puede tener su propio color. Los cambios se ven al instante en la vista previa y en todas las ventanas."
      acciones={
        <button type="button" className="boton secundario pequeno" disabled={!hayPropios && !tema.monochrome} onClick={() => cambiarTema({ ...tema, stateColors: {}, monochrome: false }, true)}>
          <IconoRecargar tam={14} /> Restablecer todos
        </button>
      }
    >
      <div className="colores-estado">
        <div className="colores-estado-vista">
          <div className="vista-previa vista-previa-estado" style={{ '--c': colores[vista] } as React.CSSProperties}>
            <Orbe estado={vista} acento={tema.accent} estilo={tema.orbStyle} colores={tema.stateColors} monocromo={tema.monochrome} nivelRef={nivelRef} radio={0.22} />
            <span className="vista-previa-etiqueta mono" aria-live="polite">
              <i />
              {NOMBRES[vista]}
            </span>
            <button
              type="button"
              className={`boton-icono vista-previa-ciclo ${ciclo ? 'activo' : ''}`}
              aria-pressed={ciclo}
              aria-label={ciclo ? 'Detener el recorrido por los estados' : 'Recorrer los estados automáticamente'}
              title={ciclo ? 'Detener el recorrido' : 'Recorrer los estados'}
              onClick={() => setCiclo((c) => !c)}
            >
              <IconoRecargar tam={16} className={ciclo ? 'girando' : ''} />
            </button>
          </div>
          <div className="chips-estado" role="radiogroup" aria-label="Estado a previsualizar">
            {ESTADOS_ORBE.map((e) => (
              <button
                key={e}
                type="button"
                role="radio"
                aria-checked={vista === e}
                className={`chip-estado ${vista === e ? 'activo' : ''}`}
                style={{ '--c': colores[e] } as React.CSSProperties}
                onClick={() => elegir(e)}
                title={ETIQUETAS_ESTADO[e]}
              >
                <i aria-hidden="true" />
                {NOMBRES[e]}
              </button>
            ))}
          </div>
        </div>
        <div className="colores-estado-lista">
          <Fila titulo="Monocromo" descripcion="Solo el color de acento: los estados se distinguen por el movimiento y la intensidad.">
            <Interruptor etiqueta="Monocromo (solo color de acento)" activo={tema.monochrome} onCambiar={(v) => cambiarTema({ ...tema, monochrome: v }, true)} />
          </Fila>
          {ESTADOS_ORBE.map((e) => (
            <FilaColorEstado
              key={e}
              estado={e}
              tema={tema}
              activo={vista === e}
              onCambiar={(c, inm) => cambiarColor(e, c, inm)}
              onRestablecer={() => restablecer(e)}
              onEnfocar={() => elegir(e)}
            />
          ))}
        </div>
      </div>
    </Seccion>
  )
}

/* ───────────────────────── Orbe flotante ───────────────────────── */

function SeccionOrbeFlotante(): React.JSX.Element {
  const { settings, actualizar } = useZenpas()
  const w = settings.widget
  const movido = Number.isFinite(w.x) && Number.isFinite(w.y)
  const guardar = (patch: Partial<Settings['widget']>): void => void actualizar({ widget: { ...w, ...patch } })
  const aEsquina = (corner: Settings['widget']['corner']): void => guardar({ corner, x: undefined, y: undefined })
  return (
    <Seccion titulo="Orbe flotante" descripcion="Un orbe pequeño siempre visible sobre las demás ventanas. Pulsa su centro para hablar; doble clic para abrir Zenpas.">
      <Fila titulo="Mostrar el orbe flotante" descripcion="Se queda encima de todo, sin ocupar sitio en la barra de tareas.">
        <Interruptor etiqueta="Mostrar el orbe flotante" activo={w.enabled} onCambiar={(v) => guardar({ enabled: v })} />
      </Fila>
      <Fila titulo="Recogerse en el orbe al trabajar" descripcion="Al crear, editar, borrar o abrir algo, Zenpas se esconde en el orbe flotante para que veas lo que hace, y te enseña el archivo o la carpeta. Doble clic en el orbe para volver.">
        <Interruptor etiqueta="Recogerse en el orbe al trabajar" activo={w.alTrabajar !== false} onCambiar={(v) => guardar({ alTrabajar: v })} />
      </Fila>
      <div className={`orbe-flotante-opciones ${w.enabled ? '' : 'apagado'}`}>
        <Fila titulo="Tamaño" descripcion="Lado de la ventana del orbe.">
          <Deslizador
            etiqueta="Tamaño del orbe flotante"
            valor={tamanoWidget(w.size)}
            min={TAM_MIN_WIDGET}
            max={TAM_MAX_WIDGET}
            paso={4}
            formato={(v) => `${v} px`}
            onCambiar={(v) => guardar({ size: tamanoWidget(v) })}
          />
        </Fila>
        <Fila
          titulo="Esquina"
          descripcion={
            movido ? (
              <>
                Lo moviste a mano: está donde lo dejaste.{' '}
                <button type="button" className="enlace" onClick={() => aEsquina(w.corner)}>
                  Volver a la esquina
                </button>
              </>
            ) : (
              'También puedes arrastrarlo por su borde a cualquier sitio.'
            )
          }
        >
          <div className="selector-esquina" role="radiogroup" aria-label="Esquina del orbe flotante">
            <span className="selector-esquina-barra" aria-hidden="true" />
            {ESQUINAS.map((e) => {
              const sel = !movido && w.corner === e.valor
              return (
                <button
                  key={e.valor}
                  type="button"
                  role="radio"
                  aria-checked={sel}
                  aria-label={e.texto}
                  title={e.texto}
                  className={`selector-esquina-punto ${e.valor} ${sel ? 'activo' : ''} ${movido && w.corner === e.valor ? 'previo' : ''}`}
                  onClick={() => aEsquina(e.valor)}
                />
              )
            })}
          </div>
        </Fila>
      </div>
    </Seccion>
  )
}
