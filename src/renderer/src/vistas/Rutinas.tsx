/** Rutinas: una frase («buenos días», «modo trabajo») o una hora dispara varias acciones seguidas. */
import { Desplegable } from '../componentes/Desplegable'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Routine, ToolDefinition } from '@shared/types'
import { useZenpas } from '../estado/ZenpasContexto'
import { Interruptor, Seccion } from '../componentes/Controles'
import { IconoAlerta, IconoCerrar, IconoEditar, IconoNuevo, IconoPapelera, IconoReloj, IconoRutinas } from '../componentes/Iconos'
import {
  aBorrador,
  camposDesdeEsquema,
  conEsquemasDemo,
  DIAS_SEMANA,
  deBorrador,
  describirHorario,
  etiquetaCampo,
  haceCuanto,
  moverPaso,
  pasoVacio,
  resumenPaso,
  TIPOS_PASO,
  type BorradorRutina,
  type CampoEsquema,
  type PasoBorrador,
  type TipoPaso
} from '../estado/rutinas'
import { parametros } from '../mock/zenpasMock'
import './rutinas.css'

/** herramientas que no tiene sentido usar dentro de una rutina */
const OCULTAS = new Set(['ejecutar_rutina', 'crear_rutina', 'listar_rutinas'])

const IconoPlay = ({ tam = 14 }: { tam?: number }): React.JSX.Element => (
  <svg width={tam} height={tam} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.5-7.2a.8.8 0 0 0 0-1.4L8.2 4.1a.8.8 0 0 0-1.2.7Z" fill="currentColor" />
  </svg>
)
const IconoFlecha = ({ arriba }: { arriba?: boolean }): React.JSX.Element => (
  <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={arriba ? 'm6 14.5 6-6 6 6' : 'm6 9.5 6 6 6-6'} />
  </svg>
)

/* ───────────── frases como chips ───────────── */

function EntradaFrases({ valor, onCambiar }: { valor: string[]; onCambiar(v: string[]): void }): React.JSX.Element {
  const [texto, setTexto] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const anadir = (t: string): void => {
    const existentes = new Set(valor.map((x) => x.toLocaleLowerCase('es')))
    const nuevas = t
      .split(',')
      .map((x) => x.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es'))
      .filter((x) => x && !existentes.has(x) && (existentes.add(x), true))
    if (nuevas.length) onCambiar([...valor, ...nuevas])
    setTexto('')
  }
  return (
    <div className="entrada entrada-chips" onClick={() => ref.current?.focus()}>
      {valor.map((f) => (
        <span key={f} className="chip-alias" title={f}>
          <span className="chip-alias-texto">{f}</span>
          <button type="button" aria-label={`Quitar la frase ${f}`} onClick={() => onCambiar(valor.filter((x) => x !== f))}>
            <IconoCerrar tam={11} />
          </button>
        </span>
      ))}
      <input
        ref={ref}
        value={texto}
        aria-label="Nueva frase de activación"
        placeholder={valor.length ? 'Añadir otra…' : 'buenos días, empieza mi día…'}
        onChange={(e) => (e.target.value.includes(',') ? anadir(e.target.value) : setTexto(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (texto.trim()) anadir(texto)
          } else if (e.key === 'Backspace' && !texto && valor.length) onCambiar(valor.slice(0, -1))
        }}
        onBlur={() => texto.trim() && anadir(texto)}
      />
    </div>
  )
}

/* ───────────── argumentos de una acción ───────────── */

function CampoJson({ valor, onCambiar, etiqueta, filas = 3 }: { valor: string; onCambiar(texto: string, ok: boolean): void; etiqueta: string; filas?: number }): React.JSX.Element {
  const [texto, setTexto] = useState(valor)
  const [error, setError] = useState(false)
  useEffect(() => setTexto(valor), [valor])
  return (
    <>
      <textarea
        className={`entrada mono campo-json ${error ? 'invalida' : ''}`}
        rows={filas}
        spellCheck={false}
        aria-label={etiqueta}
        aria-invalid={error}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => {
          let ok = true
          try {
            JSON.parse(texto.trim() || 'null')
          } catch {
            ok = false
          }
          setError(!ok)
          onCambiar(texto, ok)
        }}
      />
      {error && <span className="campo-ayuda texto-aviso">No es un JSON válido.</span>}
    </>
  )
}

function CampoArgumento({ campo, valor, onCambiar }: { campo: CampoEsquema; valor: unknown; onCambiar(v: unknown): void }): React.JSX.Element {
  const etiqueta = etiquetaCampo(campo.nombre)
  const marcador = campo.defecto !== undefined ? `Por defecto: ${String(campo.defecto)}` : campo.requerido ? '' : 'Opcional'
  let control: React.JSX.Element
  switch (campo.tipo) {
    case 'texto':
      control = <input className="entrada" value={valor === undefined ? '' : String(valor)} placeholder={marcador} aria-label={etiqueta} onChange={(e) => onCambiar(e.target.value === '' ? undefined : e.target.value)} />
      break
    case 'numero':
    case 'entero':
      control = (
        <input
          className="entrada mono"
          type="number"
          inputMode="decimal"
          min={campo.min}
          max={campo.max}
          step={campo.tipo === 'entero' ? 1 : 'any'}
          value={typeof valor === 'number' ? valor : ''}
          placeholder={marcador}
          aria-label={etiqueta}
          onChange={(e) => onCambiar(e.target.value === '' ? undefined : campo.tipo === 'entero' ? Math.round(Number(e.target.value)) : Number(e.target.value))}
        />
      )
      break
    case 'booleano': {
      const actual = valor === true ? 'si' : valor === false ? 'no' : ''
      const opciones = [...(campo.requerido ? [] : [{ v: '', t: 'Por defecto' }]), { v: 'si', t: 'Sí' }, { v: 'no', t: 'No' }]
      control = (
        <div className="segmentado pequeno" role="radiogroup" aria-label={etiqueta}>
          {opciones.map((o) => (
            <button key={o.v} type="button" role="radio" aria-checked={actual === o.v} className={actual === o.v ? 'activo' : ''} onClick={() => onCambiar(o.v === '' ? undefined : o.v === 'si')}>
              {o.t}
            </button>
          ))}
        </div>
      )
      break
    }
    case 'opciones':
      control = (
        <Desplegable
          valor={valor === undefined ? '' : String(valor)}
          etiqueta={etiqueta}
          opciones={[
            { valor: '', texto: campo.requerido ? 'Elige…' : campo.defecto !== undefined ? `Por defecto (${String(campo.defecto)})` : 'Por defecto' },
            ...campo.opciones!.map((o) => ({ valor: o, texto: o.replace(/_/g, ' ') }))
          ]}
          onCambiar={(v) => onCambiar(v === '' ? undefined : v)}
        />
      )
      break
    default:
      control = (
        <CampoJson
          etiqueta={etiqueta}
          filas={2}
          valor={valor === undefined ? '' : JSON.stringify(valor, null, 2)}
          onCambiar={(t, ok) => {
            if (!ok) return
            onCambiar(t.trim() ? JSON.parse(t) : undefined)
          }}
        />
      )
  }
  return (
    <label className={`campo campo-arg ${campo.tipo === 'texto' || campo.tipo === 'json' ? 'ancho' : ''}`}>
      <span className="campo-etiqueta">
        {etiqueta}
        {campo.requerido && (
          <span className="requerido" aria-label="obligatorio">
            *
          </span>
        )}
      </span>
      {control}
      {campo.descripcion && <span className="campo-ayuda">{campo.descripcion}</span>}
    </label>
  )
}

function EditorAccion({ paso, herramientas, onCambiar }: { paso: PasoBorrador; herramientas: ToolDefinition[]; onCambiar(p: Partial<PasoBorrador>): void }): React.JSX.Element {
  const herramienta = herramientas.find((t) => t.name === paso.tool)
  const campos = camposDesdeEsquema(herramienta?.parameters)
  const grupos = useMemo(() => {
    const g = new Map<string, ToolDefinition[]>()
    for (const t of herramientas) {
      const fuente = t.source === 'integrada' ? 'Integradas' : t.source.startsWith('plugin:') ? `Plugin · ${t.source.slice(7)}` : t.source.startsWith('mcp:') ? `MCP · ${t.source.slice(4)}` : t.source
      g.set(fuente, [...(g.get(fuente) ?? []), t])
    }
    for (const l of g.values()) l.sort((a, b) => a.name.localeCompare(b.name, 'es'))
    return [...g.entries()]
  }, [herramientas])
  const jsonForzado = !!paso.tool && !campos
  const enJson = paso.modoJson || jsonForzado
  return (
    <div className="paso-accion">
      <div className="paso-accion-cabecera">
        <Desplegable
          className="selector-accion"
          mono
          valor={paso.tool}
          etiqueta="Acción"
          marcador="Elige una acción…"
          opciones={[
            ...(paso.tool && !herramienta ? [{ valor: paso.tool, texto: `${paso.tool} (no disponible)` }] : []),
            ...grupos.flatMap(([g, lista]) => lista.map((t) => ({ valor: t.name, texto: t.name, grupo: g, detalle: t.enabled ? undefined : 'desactivada' })))
          ]}
          onCambiar={(v) => onCambiar({ tool: v, args: {}, json: '{}', modoJson: false })}
        />
        {paso.tool && campos && (
          <button
            type="button"
            className={`boton fantasma pequeno ${paso.modoJson ? 'activo' : ''}`}
            aria-pressed={paso.modoJson}
            onClick={() => {
              if (paso.modoJson) {
                try {
                  const v: unknown = JSON.parse(paso.json || '{}')
                  if (v && typeof v === 'object' && !Array.isArray(v)) onCambiar({ modoJson: false, args: v as Record<string, unknown> })
                  else onCambiar({ modoJson: false })
                } catch {
                  onCambiar({ modoJson: false })
                }
              } else onCambiar({ modoJson: true, json: JSON.stringify(paso.args, null, 2) })
            }}
          >
            {'{ }'} JSON
          </button>
        )}
      </div>
      {herramienta && <p className="paso-desc tenue">{herramienta.description}</p>}
      {paso.tool && !herramienta && (
        <p className="paso-desc texto-aviso">
          <IconoAlerta tam={13} /> Esta acción no existe en este equipo: el paso se omitirá al ejecutar.
        </p>
      )}
      {paso.tool &&
        (enJson ? (
          <div className="campo">
            <span className="campo-etiqueta">Argumentos (JSON)</span>
            <CampoJson etiqueta="Argumentos en JSON" valor={paso.json} filas={4} onCambiar={(json) => onCambiar({ json, modoJson: true })} />
          </div>
        ) : campos && campos.length ? (
          <div className="paso-args">
            {campos.map((c) => (
              <CampoArgumento key={c.nombre} campo={c} valor={paso.args[c.nombre]} onCambiar={(v) => onCambiar({ args: { ...paso.args, [c.nombre]: v } })} />
            ))}
          </div>
        ) : (
          <p className="paso-desc tenue">Esta acción no necesita datos.</p>
        ))}
    </div>
  )
}

function EditorPaso({
  paso,
  indice,
  total,
  herramientas,
  onCambiar,
  onMover,
  onQuitar
}: {
  paso: PasoBorrador
  indice: number
  total: number
  herramientas: ToolDefinition[]
  onCambiar(p: Partial<PasoBorrador>): void
  onMover(delta: -1 | 1): void
  onQuitar(): void
}): React.JSX.Element {
  const n = indice + 1
  return (
    <li className={`paso-rutina tipo-${paso.kind}`}>
      <span className="paso-indice mono" aria-hidden="true">
        {String(n).padStart(2, '0')}
      </span>
      <div className="paso-cuerpo">
        <div className="paso-cabecera">
          <div className="segmentado pequeno" role="radiogroup" aria-label={`Tipo del paso ${n}`}>
            {TIPOS_PASO.map((t) => (
              <button key={t.valor} type="button" role="radio" title={t.ayuda} aria-checked={paso.kind === t.valor} className={paso.kind === t.valor ? 'activo' : ''} onClick={() => onCambiar({ kind: t.valor })}>
                {t.texto}
              </button>
            ))}
          </div>
          <div className="paso-botones">
            <button type="button" className="boton-icono" title="Subir" aria-label={`Subir el paso ${n}`} disabled={indice === 0} onClick={() => onMover(-1)}>
              <IconoFlecha arriba />
            </button>
            <button type="button" className="boton-icono" title="Bajar" aria-label={`Bajar el paso ${n}`} disabled={indice === total - 1} onClick={() => onMover(1)}>
              <IconoFlecha />
            </button>
            <button type="button" className="boton-icono" title="Quitar" aria-label={`Quitar el paso ${n}`} onClick={onQuitar}>
              <IconoPapelera tam={15} />
            </button>
          </div>
        </div>
        {paso.kind === 'herramienta' && <EditorAccion paso={paso} herramientas={herramientas} onCambiar={onCambiar} />}
        {paso.kind === 'decir' && (
          <textarea className="entrada" rows={2} value={paso.text} aria-label={`Texto que dirá Zenpas en el paso ${n}`} placeholder="Modo trabajo activado. Yo me encargo de las distracciones." onChange={(e) => onCambiar({ text: e.target.value })} />
        )}
        {paso.kind === 'pedir' && (
          <>
            <textarea
              className="entrada"
              rows={3}
              value={paso.prompt}
              aria-label={`Instrucción para Zenpas en el paso ${n}`}
              placeholder="Resume solo los recordatorios de hoy y dime el titular más importante."
              onChange={(e) => onCambiar({ prompt: e.target.value })}
            />
            <span className="campo-ayuda">Zenpas recibe esta instrucción al final, junto con los resultados de las acciones, y puede usar herramientas para cumplirla.</span>
          </>
        )}
        {paso.kind === 'esperar' && (
          <div className="paso-espera">
            <input
              className="entrada mono"
              type="number"
              min={1}
              max={600}
              value={paso.seconds}
              aria-label={`Segundos de espera del paso ${n}`}
              onChange={(e) => onCambiar({ seconds: Number(e.target.value) })}
            />
            <span className="tenue">segundos antes del siguiente paso</span>
          </div>
        )}
      </div>
    </li>
  )
}

/* ───────────── editor de rutina ───────────── */

function EditorRutina({
  inicial,
  herramientas,
  onGuardar,
  onCancelar
}: {
  inicial: BorradorRutina
  herramientas: ToolDefinition[]
  onGuardar(b: BorradorRutina): Promise<void>
  onCancelar(): void
}): React.JSX.Element {
  const [b, setB] = useState(inicial)
  const [guardando, setGuardando] = useState(false)
  const [errores, setErrores] = useState<string[]>([])
  const set = (p: Partial<BorradorRutina>): void => setB((x) => ({ ...x, ...p }))
  const setPaso = (i: number, p: Partial<PasoBorrador>): void => setB((x) => ({ ...x, steps: x.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) }))
  const anadirPaso = (kind: TipoPaso): void => setB((x) => ({ ...x, steps: [...x.steps, pasoVacio(kind)] }))
  const alternarDia = (d: number): void => set({ days: b.days.includes(d) ? b.days.filter((x) => x !== d) : [...b.days, d] })

  return (
    <form
      className="editor-rutina"
      aria-label={b.id ? `Editar ${inicial.name}` : 'Nueva rutina'}
      onSubmit={async (e) => {
        e.preventDefault()
        if (guardando) return
        const { errores: errs } = deBorrador(b)
        setErrores(errs)
        if (errs.length) return
        setGuardando(true)
        try {
          await onGuardar(b)
        } finally {
          setGuardando(false)
        }
      }}
    >
      <div className="editor-bloque vidrio-suave esquinas">
        <div className="rejilla-2">
          <label className="campo">
            <span className="campo-etiqueta">Nombre</span>
            <input className="entrada" value={b.name} onChange={(e) => set({ name: e.target.value })} placeholder="Por ejemplo, Modo gaming" autoFocus={!b.id} maxLength={80} />
          </label>
          <div className="campo">
            <span className="campo-etiqueta">Frases que la activan</span>
            <EntradaFrases valor={b.phrases} onCambiar={(phrases) => set({ phrases })} />
            <span className="campo-ayuda">No hace falta decirlas exactas: «activa el modo trabajo» o «buenos días, Zenpas» también valen.</span>
          </div>
        </div>
        <label className="campo">
          <span className="campo-etiqueta">Descripción</span>
          <input className="entrada" value={b.description} onChange={(e) => set({ description: e.target.value })} placeholder="Qué hace, en una frase (opcional)" maxLength={300} />
        </label>
        <div className="editor-fila-horario">
          <div className="horario-titulo">
            <Interruptor activo={b.programar} onCambiar={(programar) => set({ programar })} etiqueta="Programar la rutina" />
            <div>
              <div className="fila-titulo">Programar</div>
              <div className="fila-desc">{b.programar ? `Se ejecutará sola: ${describirHorario({ time: b.time, days: b.days })}.` : 'Solo se ejecuta cuando la pides.'}</div>
            </div>
          </div>
          <div className={`horario-controles ${b.programar ? '' : 'inactivo'}`} aria-disabled={!b.programar}>
            <input className="entrada mono hora" type="time" value={b.time} disabled={!b.programar} aria-label="Hora" onChange={(e) => set({ time: e.target.value })} />
            <div className="dias" role="group" aria-label="Días de la semana">
              {DIAS_SEMANA.map((d) => (
                <button
                  key={d.v}
                  type="button"
                  className={`dia ${b.days.includes(d.v) ? 'activo' : ''}`}
                  aria-pressed={b.days.includes(d.v)}
                  aria-label={d.largo}
                  title={d.largo}
                  disabled={!b.programar}
                  onClick={() => alternarDia(d.v)}
                >
                  {d.corto}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="editor-pasos">
        <header className="editor-pasos-cabecera">
          <h4>Pasos</h4>
          <span className="tenue">Se ejecutan en orden. Si uno falla, la rutina sigue y Zenpas te lo cuenta al final.</span>
        </header>
        {b.steps.length ? (
          <ol className="lista-pasos">
            {b.steps.map((p, i) => (
              <EditorPaso
                key={p.clave}
                paso={p}
                indice={i}
                total={b.steps.length}
                herramientas={herramientas}
                onCambiar={(c) => setPaso(i, c)}
                onMover={(d) => set({ steps: moverPaso(b.steps, i, d) })}
                onQuitar={() => set({ steps: b.steps.filter((_, j) => j !== i) })}
              />
            ))}
          </ol>
        ) : (
          <p className="vacio-texto">Añade el primer paso: una acción, algo que decir o una petición para Zenpas.</p>
        )}
        <div className="anadir-pasos" role="group" aria-label="Añadir paso">
          {TIPOS_PASO.map((t) => (
            <button key={t.valor} type="button" className="boton secundario pequeno" title={t.ayuda} onClick={() => anadirPaso(t.valor)}>
              <IconoNuevo tam={14} /> {t.texto}
            </button>
          ))}
        </div>
      </div>

      <div className="formulario-botones editor-pie">
        {errores.length > 0 && (
          <ul className="editor-errores" role="alert">
            {errores.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <label className="editor-activa">
          <Interruptor activo={b.enabled} onCambiar={(enabled) => set({ enabled })} etiqueta="Rutina activa" />
          <span>{b.enabled ? 'Activa' : 'Desactivada'}</span>
        </label>
        <button type="button" className="boton fantasma" onClick={onCancelar}>
          Cancelar
        </button>
        <button type="submit" className="boton primario" disabled={guardando}>
          {guardando ? 'Guardando…' : b.id ? 'Guardar cambios' : 'Crear rutina'}
        </button>
      </div>
    </form>
  )
}

/* ───────────── tarjeta ───────────── */

function TarjetaRutina({
  r,
  ejecutando,
  borrando,
  onEjecutar,
  onActivar,
  onEditar,
  onPedirBorrar,
  onBorrar,
  onCancelarBorrar
}: {
  r: Routine
  ejecutando: boolean
  borrando: boolean
  onEjecutar(): void
  onActivar(v: boolean): void
  onEditar(): void
  onPedirBorrar(): void
  onBorrar(): void
  onCancelarBorrar(): void
}): React.JSX.Element {
  const pasos = r.steps.map(resumenPaso)
  return (
    <article className={`tarjeta-rutina vidrio-suave ${r.enabled ? '' : 'apagada'} ${ejecutando ? 'en-marcha' : ''}`} aria-label={r.name}>
      <header className="tarjeta-rutina-cabecera">
        <span className="tarjeta-rutina-icono" aria-hidden="true">
          <IconoRutinas tam={18} />
        </span>
        <div className="tarjeta-rutina-titulo">
          <h4>{r.name}</h4>
          {r.builtin && <span className="insignia">Integrada</span>}
        </div>
        <Interruptor activo={r.enabled} onCambiar={onActivar} etiqueta={`${r.enabled ? 'Desactivar' : 'Activar'} ${r.name}`} />
      </header>
      {r.description && <p className="tarjeta-rutina-desc">{r.description}</p>}
      <div className="tarjeta-rutina-frases">
        {r.phrases.length ? (
          r.phrases.map((f) => (
            <span key={f} className="chip-alias estatico" title={f}>
              «{f}»
            </span>
          ))
        ) : (
          <span className="tenue">Sin frases: solo por horario o con el botón.</span>
        )}
      </div>
      <p className="tarjeta-rutina-pasos mono" title={pasos.join(' → ')}>
        {pasos.slice(0, 4).join(' → ')}
        {pasos.length > 4 && ` → +${pasos.length - 4}`}
      </p>
      <footer className="tarjeta-rutina-pie">
        {borrando ? (
          <div className="confirmar-borrado" role="group" aria-label={`Confirmar borrado de ${r.name}`}>
            <span>¿Borrar «{r.name}»?</span>
            <button type="button" className="boton fantasma pequeno" onClick={onCancelarBorrar} autoFocus>
              Cancelar
            </button>
            <button type="button" className="boton peligro pequeno" onClick={onBorrar}>
              <IconoPapelera tam={14} /> Borrar
            </button>
          </div>
        ) : (
          <>
            <div className="tarjeta-rutina-meta">
              <span className={r.schedule ? 'programada' : ''}>
                <IconoReloj tam={14} /> {describirHorario(r.schedule)}
              </span>
              <span className="tenue">{haceCuanto(r.lastRunAt)}</span>
            </div>
            <button type="button" className="boton-icono" title="Editar" aria-label={`Editar ${r.name}`} onClick={onEditar}>
              <IconoEditar tam={16} />
            </button>
            {!r.builtin && (
              <button type="button" className="boton-icono" title="Borrar" aria-label={`Borrar ${r.name}`} onClick={onPedirBorrar}>
                <IconoPapelera tam={16} />
              </button>
            )}
            <button type="button" className="boton primario pequeno boton-ejecutar" disabled={ejecutando} onClick={onEjecutar} aria-label={`Ejecutar ${r.name}`}>
              <IconoPlay /> {ejecutando ? 'Ejecutando…' : 'Ejecutar'}
            </button>
          </>
        )}
      </footer>
    </article>
  )
}

/* ───────────── página ───────────── */

export function Rutinas(): React.JSX.Element {
  const { settings, notificar, esMock, abrirConversacion } = useZenpas()
  const [lista, setLista] = useState<Routine[] | null>(null)
  const [herramientas, setHerramientas] = useState<ToolDefinition[]>([])
  const [editando, setEditando] = useState<BorradorRutina | null>(null)
  const [borrando, setBorrando] = useState<string | null>(null)
  const [ejecutando, setEjecutando] = useState<string | null>(null)
  const nombre = settings.assistantName || 'Zenpas'

  const cargar = useCallback(async () => {
    try {
      setLista(await window.zenpas.routines.list())
    } catch (e) {
      setLista([])
      notificar('error', 'No se pudieron leer las rutinas', String((e as Error)?.message ?? e))
    }
  }, [notificar])
  useEffect(() => void cargar(), [cargar])
  useEffect(() => {
    window.zenpas.tools
      .list()
      .then((l) => setHerramientas((esMock ? conEsquemasDemo(l) : l).filter((t) => !OCULTAS.has(t.name))))
      .catch(() => setHerramientas([]))
  }, [esMock])

  // solo en el mock: abrir directamente el editor (?editar=<id>|nueva)
  useEffect(() => {
    if (!esMock || !lista) return
    const id = parametros.get('editar')
    if (!id) return
    setEditando((e) => e ?? aBorrador(id === 'nueva' ? undefined : lista.find((r) => r.id === id)))
  }, [esMock, lista])

  const guardar = async (b: BorradorRutina): Promise<void> => {
    const { rutina } = deBorrador(b)
    if (!rutina) return
    try {
      const r = await window.zenpas.routines.save(rutina)
      setEditando(null)
      await cargar()
      notificar('exito', b.id ? 'Rutina actualizada' : 'Rutina creada', r.name)
    } catch (e) {
      notificar('error', 'No se pudo guardar la rutina', String((e as Error)?.message ?? e))
    }
  }

  const activar = async (r: Routine, enabled: boolean): Promise<void> => {
    setLista((l) => l?.map((x) => (x.id === r.id ? { ...x, enabled } : x)) ?? l)
    try {
      await window.zenpas.routines.save({ ...r, enabled })
    } catch (e) {
      notificar('error', 'No se pudo cambiar la rutina', String((e as Error)?.message ?? e))
    }
    await cargar()
  }

  const borrar = async (r: Routine): Promise<void> => {
    try {
      await window.zenpas.routines.remove(r.id)
      setBorrando(null)
      await cargar()
      notificar('info', `Rutina «${r.name}» borrada`)
    } catch (e) {
      notificar('error', 'No se pudo borrar la rutina', String((e as Error)?.message ?? e))
    }
  }

  const ejecutar = async (r: Routine): Promise<void> => {
    setEjecutando(r.id)
    try {
      const { conversationId } = await window.zenpas.routines.run(r.id)
      notificar('info', `Rutina «${r.name}» en marcha`, `${nombre} te cuenta el resultado en el chat.`)
      await abrirConversacion(conversationId)
    } catch (e) {
      notificar('error', `No se pudo ejecutar «${r.name}»`, String((e as Error)?.message ?? e))
      await cargar()
    } finally {
      setEjecutando(null)
    }
  }

  if (editando)
    return (
      <div className="pagina pagina-simple">
        <div className="pagina-contenido">
          <Seccion
            titulo={editando.id ? `Editar «${editando.name}»` : 'Nueva rutina'}
            descripcion={editando.builtin ? 'Rutina integrada: puedes cambiarla o desactivarla, pero no borrarla.' : `Una frase o una hora y ${nombre} encadena las acciones por ti.`}
            acciones={
              <button type="button" className="boton fantasma" onClick={() => setEditando(null)}>
                <IconoCerrar tam={15} /> Cerrar
              </button>
            }
          >
            <EditorRutina inicial={editando} herramientas={herramientas} onGuardar={guardar} onCancelar={() => setEditando(null)} />
          </Seccion>
        </div>
      </div>
    )

  const activas = lista?.filter((r) => r.enabled).length ?? 0
  return (
    <div className="pagina pagina-simple">
      <div className="pagina-contenido">
        <Seccion
          titulo="Rutinas"
          descripcion={
            <>
              Una frase dispara varias acciones. Di <em>«buenos días»</em> y {nombre} te da la hora, el tiempo, tus recordatorios y las noticias; o prográmalas a una hora.
            </>
          }
          acciones={
            <button type="button" className="boton primario" onClick={() => setEditando(aBorrador())}>
              <IconoNuevo tam={16} /> Nueva rutina
            </button>
          }
        >
          <div className="barra-herramientas">
            <span className="tenue mono">{lista ? `${lista.length} rutina${lista.length === 1 ? '' : 's'} · ${activas} activa${activas === 1 ? '' : 's'}` : '…'}</span>
          </div>
          {lista && lista.length === 0 ? (
            <div className="vacio-contactos vidrio-suave">
              <IconoRutinas tam={34} />
              <p>No hay rutinas. Crea la primera: una frase y las acciones que quieras encadenar.</p>
              <button type="button" className="boton secundario" onClick={() => setEditando(aBorrador())}>
                <IconoNuevo tam={16} /> Crear rutina
              </button>
            </div>
          ) : (
            <div className="rejilla-rutinas">
              {lista?.map((r) => (
                <TarjetaRutina
                  key={r.id}
                  r={r}
                  ejecutando={ejecutando === r.id}
                  borrando={borrando === r.id}
                  onEjecutar={() => void ejecutar(r)}
                  onActivar={(v) => void activar(r, v)}
                  onEditar={() => {
                    setBorrando(null)
                    setEditando(aBorrador(r))
                  }}
                  onPedirBorrar={() => setBorrando(r.id)}
                  onCancelarBorrar={() => setBorrando(null)}
                  onBorrar={() => void borrar(r)}
                />
              ))}
            </div>
          )}
          <p className="nota contactos-nota">
            <span>
              También por voz: <em>«crea una rutina llamada modo lectura que baje el brillo al 50 % y diga buena lectura»</em>. Las acciones delicadas siguen pidiendo confirmación.
            </span>
          </p>
        </Seccion>
      </div>
    </div>
  )
}
