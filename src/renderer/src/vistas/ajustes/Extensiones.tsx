/** Memoria, herramientas, plugins y servidores MCP. Se usan en Ajustes y en las vistas de la barra lateral. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogoPlugin, McpServerConfig, McpServerStatus, MemoryItem, PluginInfo, ResultadoInstalacion, ToolDefinition } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { Fila, InsigniaRiesgo, Interruptor, Seccion, Segmentado } from '../../componentes/Controles'
import { IconoBuscar, IconoCarpeta, IconoCheck, IconoDescargar, IconoEditar, IconoNuevo, IconoPapelera, IconoRecargar } from '../../componentes/Iconos'
import { fechaRelativa, uid } from '../../estado/utilidades'
import { PLANTILLAS_MCP, pendientesMcp, type PlantillaMcp } from '@shared/plantillasMcp'

/* ───────────── Memoria ───────────── */

export function AjustesMemoria(): React.JSX.Element {
  const { settings, actualizar, notificar } = useZenpas()
  const [items, setItems] = useState<MemoryItem[]>([])
  const [texto, setTexto] = useState('')
  const [filtro, setFiltro] = useState('')
  const [confirmarTodo, setConfirmarTodo] = useState(false)
  const cargar = useCallback(async () => setItems(await window.zenpas.memory.list()), [])
  useEffect(() => void cargar(), [cargar])

  const anadir = async (): Promise<void> => {
    const t = texto.trim()
    if (!t) return
    const etiquetas = [...t.matchAll(/#([\p{L}\d_-]+)/gu)].map((m) => m[1])
    await window.zenpas.memory.add(t.replace(/#[\p{L}\d_-]+/gu, '').trim(), etiquetas)
    setTexto('')
    await cargar()
  }
  const visibles = items.filter((m) => !filtro || m.text.toLowerCase().includes(filtro.toLowerCase()) || m.tags.some((t) => t.includes(filtro.toLowerCase())))

  return (
    <Seccion
      titulo="Memoria"
      descripcion="Lo que Zenpas recuerda de ti entre conversaciones. Puedes enseñarle cosas o hacer que las olvide."
      acciones={
        <>
          <span className="tenue">{settings.memoryEnabled ? 'Activada' : 'Desactivada'}</span>
          <Interruptor activo={settings.memoryEnabled} onCambiar={(v) => void actualizar({ memoryEnabled: v })} etiqueta="Memoria activada" />
        </>
      }
    >
      <div className="campo-linea">
        <input
          className="entrada"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void anadir()}
          placeholder="Por ejemplo: Prefiero el café sin azúcar #gustos"
          aria-label="Nuevo recuerdo"
        />
        <button type="button" className="boton primario" disabled={!texto.trim()} onClick={() => void anadir()}>
          <IconoNuevo tam={16} /> Recordar
        </button>
      </div>
      <Fila
        titulo="Aprender de lo que me cuentas"
        descripcion="Cuando dices cosas como «me llamo…», «vivo en…», «me gusta…» o «mi hermana se llama…», lo recuerda solo. Aparecen aquí con #aprendido."
      >
        <Interruptor activo={settings.memoryEnabled && settings.autoLearn !== false} onCambiar={(v) => void actualizar({ autoLearn: v })} etiqueta="Aprender de lo que me cuentas" />
      </Fila>
      <div className="barra-herramientas">
        <label className="buscador">
          <IconoBuscar tam={15} />
          <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar recuerdos" aria-label="Buscar recuerdos" />
        </label>
        <span className="tenue mono">{items.length} {items.length === 1 ? 'recuerdo' : 'recuerdos'}</span>
        {items.length > 0 &&
          (confirmarTodo ? (
            <button
              type="button"
              className="boton peligro pequeno"
              onClick={async () => {
                await window.zenpas.memory.clear()
                setConfirmarTodo(false)
                await cargar()
                notificar('info', 'Memoria borrada')
              }}
            >
              Sí, olvidar todo
            </button>
          ) : (
            <button type="button" className="boton fantasma pequeno" onClick={() => setConfirmarTodo(true)}>
              Borrar todo
            </button>
          ))}
      </div>
      {visibles.length === 0 ? (
        <p className="vacio-texto">{items.length ? 'Ningún recuerdo coincide con la búsqueda.' : 'Todavía no recuerda nada. Escribe arriba algo que quieras que sepa.'}</p>
      ) : (
        <ul className="lista-items">
          {visibles.map((m) => (
            <li key={m.id} className="item">
              <div className="item-cuerpo">
                <p>{m.text}</p>
                <div className="item-meta">
                  {m.tags.map((t) => (
                    <span key={t} className="etiqueta">
                      #{t}
                    </span>
                  ))}
                  <span className="tenue mono">
                    {fechaRelativa(m.createdAt)} · usado {m.hits} {m.hits === 1 ? 'vez' : 'veces'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="boton-icono"
                aria-label="Olvidar este recuerdo"
                title="Olvidar"
                onClick={async () => {
                  await window.zenpas.memory.remove(m.id)
                  await cargar()
                }}
              >
                <IconoPapelera tam={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Seccion>
  )
}

/* ───────────── Herramientas ───────────── */

function nombreOrigen(o: string): string {
  if (o === 'integrada' || o === 'builtin') return 'Integradas'
  if (o.startsWith('plugin:')) return `Plugin · ${o.slice(7)}`
  if (o.startsWith('mcp:')) return `MCP · ${o.slice(4)}`
  return o
}

export function AjustesHerramientas(): React.JSX.Element {
  const [tools, setTools] = useState<ToolDefinition[]>([])
  const [filtro, setFiltro] = useState('')
  useEffect(() => void window.zenpas.tools.list().then(setTools), [])
  const grupos = useMemo(() => {
    const g = new Map<string, ToolDefinition[]>()
    for (const t of tools) {
      if (filtro && !`${t.name} ${t.description}`.toLowerCase().includes(filtro.toLowerCase())) continue
      g.set(t.source, [...(g.get(t.source) ?? []), t])
    }
    return [...g.entries()].sort(([a], [b]) => (a === 'integrada' ? -1 : b === 'integrada' ? 1 : a.localeCompare(b)))
  }, [tools, filtro])
  const cambiar = async (t: ToolDefinition, v: boolean): Promise<void> => {
    setTools((x) => x.map((y) => (y.name === t.name ? { ...y, enabled: v } : y)))
    await window.zenpas.tools.setEnabled(t.name, v)
  }
  return (
    <Seccion titulo="Herramientas" descripcion="Acciones que Zenpas puede hacer en tu equipo. Desactiva las que no quieras que use.">
      <label className="buscador ancho">
        <IconoBuscar tam={15} />
        <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={`Buscar entre ${tools.length} herramientas`} aria-label="Buscar herramientas" />
      </label>
      {grupos.map(([origen, lista]) => (
        <div key={origen} className="grupo">
          <h4 className="grupo-titulo">
            {nombreOrigen(origen)} <span className="tenue mono">{lista.length}</span>
          </h4>
          <ul className="lista-items">
            {lista.map((t) => (
              <li key={t.name} className={`item ${t.enabled ? '' : 'apagado'}`}>
                <div className="item-cuerpo">
                  <p className="mono item-nombre">{t.name}</p>
                  <p className="tenue">{t.description}</p>
                </div>
                <InsigniaRiesgo riesgo={t.risk} />
                <Interruptor activo={t.enabled} onCambiar={(v) => void cambiar(t, v)} etiqueta={`Activar ${t.name}`} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {tools.length === 0 && <p className="vacio-texto">Cargando herramientas…</p>}
    </Seccion>
  )
}

/* ───────────── Plugins ───────────── */

export function AjustesPlugins(): React.JSX.Element {
  const { notificar } = useZenpas()
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [catalogo, setCatalogo] = useState<CatalogoPlugin[]>([])
  const [pestana, setPestana] = useState<'instalados' | 'explorar'>(() =>
    new URLSearchParams(location.search).get('plugins') === 'explorar' ? 'explorar' : 'instalados'
  )
  const [recargando, setRecargando] = useState(false)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const refrescar = useCallback(async () => {
    const [l, c] = await Promise.all([window.zenpas.plugins.list(), window.zenpas.plugins.catalog()])
    setPlugins(l)
    setCatalogo(c)
  }, [])
  useEffect(() => void refrescar(), [refrescar])

  const tras = async (r: ResultadoInstalacion): Promise<void> => {
    if (r.mensaje) notificar(r.ok ? 'exito' : 'error', r.mensaje)
    await refrescar()
  }
  const accion = async (id: string, f: () => Promise<ResultadoInstalacion>): Promise<void> => {
    setOcupado(id)
    try {
      await tras(await f())
    } finally {
      setOcupado(null)
    }
  }
  const porInstalar = catalogo.filter((c) => !c.instalado).length
  const enCatalogo = new Set(catalogo.map((c) => c.id))

  return (
    <Seccion
      titulo="Plugins"
      descripcion="Amplían Zenpas con nuevas herramientas. Instálalos desde Explorar con un clic, o añade uno tuyo desde su carpeta."
      acciones={
        <>
          <button type="button" className="boton secundario" onClick={() => void accion('carpeta', () => window.zenpas.plugins.installFromFolder())}>
            <IconoCarpeta tam={16} /> Instalar desde carpeta
          </button>
          <button
            type="button"
            className="boton secundario"
            disabled={recargando}
            title="Vuelve a leer la carpeta de plugins"
            onClick={async () => {
              setRecargando(true)
              try {
                setPlugins(await window.zenpas.plugins.reload())
                setCatalogo(await window.zenpas.plugins.catalog())
                notificar('exito', 'Plugins recargados')
              } finally {
                setRecargando(false)
              }
            }}
          >
            <IconoRecargar tam={16} /> Recargar
          </button>
        </>
      }
    >
      <div className="plugins-pestanas">
        <Segmentado<'instalados' | 'explorar'>
          etiqueta="Ver plugins"
          valor={pestana}
          onCambiar={setPestana}
          opciones={[
            { valor: 'instalados', texto: `Instalados (${plugins.length})` },
            { valor: 'explorar', texto: porInstalar ? `Explorar (${porInstalar} nuevos)` : 'Explorar' }
          ]}
        />
        <button type="button" className="boton fantasma pequeno" onClick={() => void window.zenpas.plugins.openFolder()}>
          Abrir carpeta de plugins
        </button>
      </div>
      {pestana === 'explorar' ? (
        <ul className="catalogo-plugins">
          {catalogo.map((c) => (
            <li key={c.id} className={`plugin-catalogo vidrio-suave ${c.instalado ? 'instalado' : ''}`}>
              <div className="plugin-catalogo-cabeza">
                <strong>{c.nombre}</strong>
                <span className="tenue mono">v{c.version}</span>
              </div>
              <p className="tenue">{c.descripcion}</p>
              <div className="plugin-catalogo-insignias">
                <InsigniaRiesgo riesgo={c.riesgo} />
                <span className="insignia">{c.internet ? 'Usa internet' : 'Sin internet'}</span>
                <span className="insignia">{c.herramientas.length === 1 ? '1 herramienta' : `${c.herramientas.length} herramientas`}</span>
              </div>
              <div className="plugin-catalogo-pie">
                {c.instalado ? (
                  <>
                    <span className="plugin-catalogo-ok">
                      <IconoCheck tam={14} /> Instalado
                    </span>
                    <button
                      type="button"
                      className="boton fantasma pequeno"
                      disabled={ocupado === c.id}
                      onClick={() => void accion(c.id, () => window.zenpas.plugins.uninstall(c.id))}
                    >
                      Quitar
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="boton primario pequeno"
                    disabled={ocupado === c.id}
                    onClick={() => void accion(c.id, () => window.zenpas.plugins.install(c.id))}
                  >
                    <IconoDescargar tam={14} /> {ocupado === c.id ? 'Instalando…' : 'Instalar'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : plugins.length === 0 ? (
        <p className="vacio-texto">No hay plugins instalados. Mira en Explorar para añadir alguno.</p>
      ) : (
        <ul className="lista-items">
          {plugins.map((p) => (
            <li key={p.id} className={`item ${p.enabled ? '' : 'apagado'}`}>
              <div className="item-cuerpo">
                <p>
                  <strong>{p.name}</strong> <span className="tenue mono">v{p.version}</span>
                </p>
                <p className="tenue">{p.description}</p>
                <div className="item-meta">
                  {p.author && <span className="tenue">{p.author}</span>}
                  {p.tools.map((t) => (
                    <span key={t} className="etiqueta mono">
                      {t}
                    </span>
                  ))}
                </div>
                {p.error && <p className="texto-error">{p.error}</p>}
              </div>
              {enCatalogo.has(p.id) && (
                <button
                  type="button"
                  className="boton-icono"
                  title="Quitar"
                  aria-label={`Quitar ${p.name}`}
                  disabled={ocupado === p.id}
                  onClick={() => void accion(p.id, () => window.zenpas.plugins.uninstall(p.id))}
                >
                  <IconoPapelera tam={16} />
                </button>
              )}
              <Interruptor
                activo={p.enabled}
                onCambiar={async (v) => {
                  setPlugins((x) => x.map((y) => (y.id === p.id ? { ...y, enabled: v } : y)))
                  await window.zenpas.plugins.setEnabled(p.id, v)
                }}
                etiqueta={`Activar ${p.name}`}
              />
            </li>
          ))}
        </ul>
      )}
    </Seccion>
  )
}

/* ───────────── MCP ───────────── */

interface Borrador {
  id: string
  name: string
  tipo: 'stdio' | 'http'
  command: string
  args: string
  env: string
  url: string
  headers: string
  enabled: boolean
  plantilla?: PlantillaMcp
}

const lineasClave = (o: Record<string, string> | undefined, sep: string): string =>
  Object.entries(o ?? {})
    .map(([k, v]) => `${k}${sep}${v}`)
    .join('\n')

function leerPares(texto: string, sep: string): Record<string, string> {
  const r: Record<string, string> = {}
  for (const l of texto.split('\n')) {
    const i = l.indexOf(sep)
    if (i > 0) r[l.slice(0, i).trim()] = l.slice(i + sep.length).trim()
  }
  return r
}

const dePlantilla = (p: PlantillaMcp): Borrador => ({
  ...aBorrador({ id: uid(), enabled: true, ...p.config, plantilla: p.id }),
  plantilla: p
})

const aBorrador = (s?: McpServerConfig): Borrador => ({
  id: s?.id ?? uid(),
  name: s?.name ?? '',
  tipo: s?.url ? 'http' : 'stdio',
  command: s?.command ?? 'npx',
  args: (s?.args ?? []).join('\n'),
  env: Object.entries(s?.env ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('\n'),
  url: s?.url ?? '',
  headers: lineasClave(s?.headers, ': '),
  enabled: s?.enabled ?? true,
  plantilla: PLANTILLAS_MCP.find((p) => p.id === s?.plantilla)
})

const deBorrador = (b: Borrador): McpServerConfig => {
  const base = { id: b.id, name: b.name.trim() || 'Servidor MCP', enabled: b.enabled, ...(b.plantilla ? { plantilla: b.plantilla.id } : {}) }
  if (b.tipo === 'http') {
    const headers = leerPares(b.headers, ':')
    return { ...base, url: b.url.trim(), ...(Object.keys(headers).length ? { headers } : {}) }
  }
  const env = leerPares(b.env, '=')
  return {
    ...base,
    command: b.command.trim(),
    args: b.args
      .split('\n')
      .map((a) => a.trim())
      .filter(Boolean),
    env: Object.keys(env).length ? env : undefined
  }
}

function FormularioMcp({ inicial, onGuardar, onCancelar }: { inicial: Borrador; onGuardar(b: Borrador): void; onCancelar(): void }): React.JSX.Element {
  const [b, setB] = useState(inicial)
  const set = (p: Partial<Borrador>): void => setB((x) => ({ ...x, ...p }))
  const faltan = pendientesMcp(b.tipo === 'http' ? { headers: leerPares(b.headers, ':') } : { env: leerPares(b.env, '=') })
  const valido = b.name.trim() && !faltan.length && (b.tipo === 'http' ? /^https?:\/\//.test(b.url.trim()) : b.command.trim())
  const p = b.plantilla
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), [])
  return (
    <form
      ref={ref}
      className="formulario-mcp vidrio-suave"
      onSubmit={(e) => {
        e.preventDefault()
        if (valido) onGuardar(b)
      }}
    >
      {p && (
        <div className="plantilla-aviso">
          <p>
            <strong>Plantilla: {p.nombre}.</strong> {p.nota ?? 'Está lista: solo pulsa Guardar.'}
            {p.necesitaNode && ' Necesita Node.js instalado en el equipo.'}
          </p>
          {p.enlace && (
            <button type="button" className="boton secundario pequeno" onClick={() => void window.zenpas.system.openExternal(p.enlace!.url)}>
              {p.enlace.texto}
            </button>
          )}
        </div>
      )}
      <div className="rejilla-2">
        <label className="campo">
          <span className="campo-etiqueta">Nombre</span>
          <input className="entrada" value={b.name} onChange={(e) => set({ name: e.target.value })} placeholder="GitHub" autoFocus />
        </label>
        <div className="campo">
          <span className="campo-etiqueta">Conexión</span>
          <Segmentado2 valor={b.tipo} onCambiar={(tipo) => set({ tipo })} />
        </div>
      </div>
      {b.tipo === 'http' ? (
        <label className="campo">
          <span className="campo-etiqueta">URL</span>
          <input className="entrada mono" value={b.url} onChange={(e) => set({ url: e.target.value })} placeholder="http://localhost:7300/mcp" />
        </label>
      ) : null}
      {b.tipo === 'http' ? (
        <label className="campo">
          <span className="campo-etiqueta">Cabeceras (Clave: valor, una por línea)</span>
          <textarea className="entrada mono" rows={2} value={b.headers} onChange={(e) => set({ headers: e.target.value })} placeholder="Authorization: Bearer …" />
        </label>
      ) : (
        <>
          <label className="campo">
            <span className="campo-etiqueta">Comando</span>
            <input className="entrada mono" value={b.command} onChange={(e) => set({ command: e.target.value })} placeholder="npx" />
          </label>
          <div className="rejilla-2">
            <label className="campo">
              <span className="campo-etiqueta">Argumentos (uno por línea)</span>
              <textarea className="entrada mono" rows={3} value={b.args} onChange={(e) => set({ args: e.target.value })} placeholder={'-y\n@modelcontextprotocol/server-github'} />
            </label>
            <label className="campo">
              <span className="campo-etiqueta">Variables de entorno (CLAVE=valor)</span>
              <textarea className="entrada mono" rows={3} value={b.env} onChange={(e) => set({ env: e.target.value })} placeholder="GITHUB_TOKEN=…" />
            </label>
          </div>
        </>
      )}
      {faltan.length > 0 && <p className="texto-aviso">Falta completar: {faltan.join(', ')}.</p>}
      <div className="formulario-botones">
        <button type="button" className="boton fantasma" onClick={onCancelar}>
          Cancelar
        </button>
        <button type="submit" className="boton primario" disabled={!valido}>
          Guardar servidor
        </button>
      </div>
    </form>
  )
}

function Segmentado2({ valor, onCambiar }: { valor: 'stdio' | 'http'; onCambiar(v: 'stdio' | 'http'): void }): React.JSX.Element {
  return (
    <div className="segmentado" role="radiogroup" aria-label="Tipo de conexión">
      {(['stdio', 'http'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={valor === v} className={valor === v ? 'activo' : ''} onClick={() => onCambiar(v)}>
          {v === 'stdio' ? 'Comando local' : 'URL (HTTP)'}
        </button>
      ))}
    </div>
  )
}

export function AjustesMcp(): React.JSX.Element {
  const { settings, actualizar, notificar } = useZenpas()
  const [estados, setEstados] = useState<McpServerStatus[]>([])
  const [editando, setEditando] = useState<Borrador | null>(null)
  const [reconectando, setReconectando] = useState<string | null>(null)
  const cargar = useCallback(async () => {
    try {
      setEstados(await window.zenpas.mcp.status())
    } catch {
      /* sin estado */
    }
  }, [])
  useEffect(() => void cargar(), [cargar, settings.mcpServers])

  const guardar = async (b: Borrador): Promise<void> => {
    const cfg = deBorrador(b)
    const existe = settings.mcpServers.some((s) => s.id === cfg.id)
    await actualizar({ mcpServers: existe ? settings.mcpServers.map((s) => (s.id === cfg.id ? cfg : s)) : [...settings.mcpServers, cfg] })
    setEditando(null)
    notificar('exito', existe ? 'Servidor actualizado' : 'Servidor añadido')
  }

  return (
    <Seccion
      titulo="Servidores MCP"
      descripcion="Conecta Zenpas con servicios que hablan el Model Context Protocol para darle nuevas herramientas."
      acciones={
        !editando && (
          <button type="button" className="boton primario" onClick={() => setEditando(aBorrador())}>
            <IconoNuevo tam={16} /> Añadir servidor
          </button>
        )
      }
    >
      {editando && !settings.mcpServers.some((s) => s.id === editando.id) && <FormularioMcp inicial={editando} onGuardar={(b) => void guardar(b)} onCancelar={() => setEditando(null)} />}
      {settings.mcpServers.length === 0 && !editando ? (
        <p className="vacio-texto">No hay servidores. Añade uno para conectar, por ejemplo, GitHub o tus notas.</p>
      ) : (
        <ul className="lista-items">
          {settings.mcpServers.map((s) => {
            const st = estados.find((e) => e.id === s.id)
            if (editando?.id === s.id)
              return (
                <li key={s.id}>
                  <FormularioMcp inicial={editando} onGuardar={(b) => void guardar(b)} onCancelar={() => setEditando(null)} />
                </li>
              )
            return (
              <li key={s.id} className={`item ${s.enabled ? '' : 'apagado'}`}>
                <span className={`luz ${!s.enabled ? '' : st?.connected ? 'ok' : 'mal'}`} title={st?.connected ? 'Conectado' : 'Desconectado'} />
                <div className="item-cuerpo">
                  <p>
                    <strong>{s.name}</strong>{' '}
                    <span className="tenue">{!s.enabled ? 'Desactivado' : st?.connected ? `Conectado · ${st.tools.length} herramientas` : 'Desconectado'}</span>
                  </p>
                  <p className="mono tenue recortar">{s.url ?? [s.command, ...(s.args ?? [])].join(' ')}</p>
                  {s.enabled && st?.error && <p className="texto-error mono">{st.error}</p>}
                </div>
                <button
                  type="button"
                  className="boton-icono"
                  title="Reconectar"
                  aria-label={`Reconectar ${s.name}`}
                  disabled={reconectando === s.id || !s.enabled}
                  onClick={async () => {
                    setReconectando(s.id)
                    try {
                      const r = await window.zenpas.mcp.reconnect(s.id)
                      setEstados((x) => [...x.filter((y) => y.id !== s.id), r])
                      notificar(r.connected ? 'exito' : 'error', r.connected ? `${s.name} conectado` : `No se pudo conectar con ${s.name}`, r.error)
                    } finally {
                      setReconectando(null)
                    }
                  }}
                >
                  <IconoRecargar tam={16} className={reconectando === s.id ? 'girando' : undefined} />
                </button>
                <button type="button" className="boton-icono" title="Editar" aria-label={`Editar ${s.name}`} onClick={() => setEditando(aBorrador(s))}>
                  <IconoEditar tam={16} />
                </button>
                <button
                  type="button"
                  className="boton-icono"
                  title="Quitar"
                  aria-label={`Quitar ${s.name}`}
                  onClick={() => void actualizar({ mcpServers: settings.mcpServers.filter((x) => x.id !== s.id) })}
                >
                  <IconoPapelera tam={16} />
                </button>
                <Interruptor
                  activo={s.enabled}
                  onCambiar={(v) => void actualizar({ mcpServers: settings.mcpServers.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)) })}
                  etiqueta={`Activar ${s.name}`}
                />
              </li>
            )
          })}
        </ul>
      )}
      <PlantillasMcp
        usadas={new Set(settings.mcpServers.map((x) => x.plantilla).filter((x): x is string => !!x))}
        onElegir={(p) => setEditando(dePlantilla(p))}
      />
    </Seccion>
  )
}

function PlantillasMcp({ usadas, onElegir }: { usadas: Set<string>; onElegir(p: PlantillaMcp): void }): React.JSX.Element {
  return (
    <div className="plantillas-mcp">
      <h3 className="subtitulo-seccion">Plantillas</h3>
      <p className="tenue">Servidores oficiales listos para conectar. Elige uno, completa lo que pida y guárdalo.</p>
      <ul className="plantillas-mcp-lista">
        {PLANTILLAS_MCP.map((p) => {
          const anadida = usadas.has(p.id)
          const clave = pendientesMcp(p.config).length > 0
          return (
            <li key={p.id} className="plantilla-mcp vidrio-suave">
              <div className="plantilla-mcp-cabeza">
                <strong>{p.nombre}</strong>
                <span className={`insignia ${clave ? 'riesgo-moderado' : 'ok'}`}>{clave ? 'Necesita clave' : 'Sin clave'}</span>
              </div>
              <p className="tenue">{p.descripcion}</p>
              <p className="plantilla-mcp-ejemplo">«{p.ejemplos[0]}»</p>
              <button type="button" className="boton secundario pequeno" disabled={anadida} onClick={() => onElegir(p)}>
                {anadida ? 'Añadido' : (
                  <>
                    <IconoNuevo tam={14} /> Añadir
                  </>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
