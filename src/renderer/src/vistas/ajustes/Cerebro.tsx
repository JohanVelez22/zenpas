import { useEffect, useMemo, useState } from 'react'
import type { DownloadProgress, EtiquetaModelo, ModelInfo, ProviderConfig, ProviderKind } from '@shared/types'
import { MODELOS_SUGERIDOS } from '@shared/modelosSugeridos'
import { useZenpas } from '../../estado/ZenpasContexto'
import { CampoTexto, Seccion } from '../../componentes/Controles'
import { IconoBuscar, IconoCheck, IconoAlerta, IconoLlave, IconoNuevo, IconoPapelera } from '../../componentes/Iconos'
import { formatoBytes, uid } from '../../estado/utilidades'

const SIGLAS: Record<ProviderKind, string> = {
  local: 'LOC',
  ollama: 'OLL',
  lmstudio: 'LMS',
  openrouter: 'ORT',
  omniroute: 'OMR',
  openai: 'OAI',
  anthropic: 'ANT',
  gemini: 'GEM',
  groq: 'GRQ',
  custom: 'API'
}

const DESCRIPCION: Record<ProviderKind, string> = {
  local: 'Funciona sin internet, dentro de Zenpas. Elige el modelo en Motor local.',
  ollama: 'Usa los modelos que ya tienes instalados en Ollama.',
  lmstudio: 'Conecta con el servidor local de LM Studio.',
  openrouter: 'Cientos de modelos con una sola clave. Varios son gratis.',
  omniroute: 'Enrutador local compatible con OpenAI.',
  openai: 'Modelos GPT de OpenAI.',
  anthropic: 'Modelos Claude de Anthropic.',
  gemini: 'Modelos Gemini de Google.',
  groq: 'Respuestas muy rápidas sobre hardware Groq.',
  custom: 'Cualquier servicio compatible con la API de OpenAI.'
}

const NECESITA_CLAVE: ProviderKind[] = ['openrouter', 'openai', 'anthropic', 'gemini', 'groq', 'omniroute', 'custom']
const LOCALES: ProviderKind[] = ['local', 'ollama', 'lmstudio', 'omniroute']

function ClaveApi({ p }: { p: ProviderConfig }): React.JSX.Element {
  const { recargarAjustes, notificar } = useZenpas()
  const [clave, setClave] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const guardar = async (): Promise<void> => {
    if (!clave.trim()) return
    setOcupado(true)
    try {
      await window.zenpas.settings.setApiKey(p.id, clave.trim())
      setClave('')
      await recargarAjustes()
      notificar('exito', 'Clave guardada', 'Está cifrada en este equipo.')
    } catch (e) {
      notificar('error', 'No se pudo guardar la clave', String(e))
    } finally {
      setOcupado(false)
    }
  }
  const borrar = async (): Promise<void> => {
    await window.zenpas.settings.clearApiKey(p.id)
    await recargarAjustes()
    notificar('info', 'Clave borrada')
  }
  return (
    <div className="campo">
      <label className="campo-etiqueta" htmlFor={`clave-${p.id}`}>
        Clave de API {p.kind === 'omniroute' && <span className="tenue">(opcional)</span>}
      </label>
      {p.hasApiKey && (
        <div className="clave-guardada">
          <IconoLlave tam={16} />
          <span className="mono">•••• guardada</span>
          <button type="button" className="boton fantasma pequeno" onClick={() => void borrar()}>
            <IconoPapelera tam={14} /> Borrar
          </button>
        </div>
      )}
      <div className="campo-linea">
        <input
          id={`clave-${p.id}`}
          className="entrada mono"
          type="password"
          autoComplete="off"
          placeholder={p.hasApiKey ? 'Pega otra clave para reemplazarla' : 'Pega aquí tu clave'}
          value={clave}
          onChange={(e) => setClave(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void guardar()}
        />
        <button type="button" className="boton primario" disabled={!clave.trim() || ocupado} onClick={() => void guardar()}>
          Guardar clave
        </button>
      </div>
      <p className="campo-ayuda">La clave se cifra con la protección de datos de Windows y nunca se vuelve a mostrar.</p>
    </div>
  )
}

const ETIQUETAS: Record<EtiquetaModelo, { texto: string; clase: string; ayuda: string }> = {
  recomendado: { texto: 'Recomendado', clase: 'acento', ayuda: 'El mejor de tus modelos para Zenpas: conversa y usa herramientas.' },
  herramientas: { texto: 'Herramientas', clase: 'ok', ayuda: 'Puede abrir programas, buscar, poner música… por ti.' },
  'sin-herramientas': { texto: 'Sin herramientas', clase: 'riesgo-moderado', ayuda: 'Solo conversa: no podrá hacer acciones en tu equipo.' },
  programacion: { texto: 'Programación', clase: 'riesgo-moderado', ayuda: 'Hecho para escribir código: suele negarse a hacer acciones. No es buena idea para Zenpas.' },
  vision: { texto: 'Visión', clase: '', ayuda: 'Entiende imágenes.' },
  razonamiento: { texto: 'Razona', clase: '', ayuda: 'Piensa antes de responder: más listo, algo más lento.' },
  embeddings: { texto: 'No conversa', clase: 'riesgo-peligroso', ayuda: 'Modelo de embeddings: no sirve para hablar con Zenpas.' }
}

function Etiquetas({ m }: { m: ModelInfo }): React.JSX.Element | null {
  if (!m.etiquetas?.length) return null
  const e = m.etiquetas
  const todo = e.includes('herramientas') && e.includes('vision') && !e.includes('programacion')
  return (
    <span className="modelo-etiquetas">
      {todo && (
        <span className="insignia ok" title="Conversa, usa todas las herramientas y ve la pantalla y la cámara: cubre todas las capacidades de Zenpas.">
          Todo Zenpas
        </span>
      )}
      {m.etiquetas.map((e) => (
        <span key={e} className={`insignia ${ETIQUETAS[e].clase}`} title={ETIQUETAS[e].ayuda}>
          {ETIQUETAS[e].texto}
        </span>
      ))}
    </span>
  )
}

/** Aviso si el modelo elegido no le sirve bien a Zenpas (p. ej. uno de programación). */
function avisoModelo(m: ModelInfo | undefined): string | null {
  const e = m?.etiquetas
  if (!e) return null
  if (e.includes('embeddings')) return 'Este modelo no conversa (es de embeddings). Elige otro.'
  if (e.includes('programacion')) return 'Este modelo es de programación: suele decir que no puede abrir programas o buscar. Para Zenpas elige uno con «Herramientas».'
  if (e.includes('sin-herramientas')) return 'Este modelo no sabe usar herramientas: podrá conversar, pero no hacer acciones en tu equipo.'
  return null
}

/** Modelos sugeridos que aún no están instalados en Ollama, con botón para descargarlos. */
function Sugeridos({ p, instalados, alInstalar }: { p: ProviderConfig; instalados: ModelInfo[]; alInstalar: () => void }): React.JSX.Element | null {
  const { actualizarProveedor, notificar } = useZenpas()
  const [progreso, setProgreso] = useState<Record<string, DownloadProgress>>({})
  useEffect(
    () =>
      window.zenpas.local.onProgress((pr) => {
        if (pr.id.startsWith('ollama:')) setProgreso((x) => ({ ...x, [pr.id.slice(7)]: pr }))
      }),
    []
  )
  const ids = new Set(instalados.map((m) => m.id.replace(/:latest$/, '')))
  const faltan = MODELOS_SUGERIDOS.filter((s) => !ids.has(s.id))
  const hayBueno = instalados.some((m) => m.etiquetas?.includes('recomendado'))
  if (!faltan.length) return null
  const descargar = async (id: string): Promise<void> => {
    setProgreso((x) => ({ ...x, [id]: { id, downloadedBytes: 0, totalBytes: 0, done: false } }))
    try {
      await window.zenpas.brain.pullModel(p.id, id)
      notificar('exito', `Modelo ${id} descargado`, 'Ya lo puedes usar.')
      await actualizarProveedor(p.id, { model: id })
      alInstalar()
    } catch (e) {
      notificar('error', `No se pudo descargar ${id}`, String((e as Error)?.message ?? e))
    }
  }
  return (
    <div className="modelos-sugeridos">
      <p className="tenue">
        {hayBueno ? 'Otros modelos que funcionan muy bien con Zenpas:' : 'Ninguno de tus modelos es ideal para Zenpas. Te recomiendo descargar uno de estos:'}
      </p>
      <ul>
        {faltan.map((s) => {
          const pr = progreso[s.id]
          const bajando = pr && !pr.done
          const pct = pr && pr.totalBytes ? Math.round((pr.downloadedBytes / pr.totalBytes) * 100) : 0
          return (
            <li key={s.id}>
              <span className="mono">{s.id}</span>
              <span className="tenue">{s.nota}</span>
              <button type="button" className="boton secundario pequeno" disabled={bajando} onClick={() => void descargar(s.id)}>
                {bajando ? (pct ? `Descargando ${pct} %` : 'Preparando…') : 'Descargar'}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** modelos que no valen para un asistente que actúa: de programación, embeddings o sin herramientas */
function noApto(m: ModelInfo): boolean {
  const e = m.etiquetas ?? []
  return e.includes('programacion') || e.includes('embeddings') || e.includes('sin-herramientas')
}

function SelectorModelo({ p }: { p: ProviderConfig }): React.JSX.Element {
  const { actualizarProveedor, notificar } = useZenpas()
  const [modelos, setModelos] = useState<ModelInfo[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [filtro, setFiltro] = useState('')
  const [soloGratis, setSoloGratis] = useState(false)
  useEffect(() => {
    setModelos(null)
    setFiltro('')
    // en Ollama la lista es corta y local: se carga sola para mostrar etiquetas y avisos
    if (p.kind === 'ollama') void window.zenpas.brain.listModels(p.id).then(setModelos, () => undefined)
  }, [p.id, p.kind])
  const cargar = async (): Promise<void> => {
    setCargando(true)
    try {
      setModelos(await window.zenpas.brain.listModels(p.id))
    } catch (e) {
      notificar('error', 'No se pudo obtener la lista de modelos', String((e as Error)?.message ?? e))
    } finally {
      setCargando(false)
    }
  }
  // solo los que sirven para Zenpas: fuera los de programación, embeddings o sin herramientas
  // (caso real: qwen2.5-coder contestaba «Abriendo Word...» sin abrir nada)
  const noAptos = useMemo(() => (modelos ?? []).filter((m) => noApto(m) && m.id !== p.model).length, [modelos, p.model])
  const visibles = useMemo(() => {
    const f = filtro.toLowerCase()
    return (modelos ?? []).filter(
      (m) => (!noApto(m) || m.id === p.model) && (!soloGratis || m.free) && (m.id.toLowerCase().includes(f) || m.name.toLowerCase().includes(f))
    )
  }, [modelos, filtro, soloGratis, p.model])
  const hayGratis = modelos?.some((m) => m.free)
  return (
    <div className="campo">
      <label className="campo-etiqueta">Modelo</label>
      <div className="campo-linea">
        <CampoTexto valor={p.model} onGuardar={(v) => void actualizarProveedor(p.id, { model: v.trim() })} placeholder={p.kind === 'ollama' ? 'Automático: el recomendado que tengas instalado' : 'Identificador del modelo'} mono etiqueta="Modelo" />
        <button type="button" className="boton secundario" onClick={() => void cargar()} disabled={cargando}>
          {cargando ? 'Cargando…' : modelos ? 'Actualizar lista' : 'Ver modelos'}
        </button>
      </div>
      {(() => {
        const aviso = avisoModelo(modelos?.find((m) => m.id === p.model))
        return aviso ? (
          <p className="nota aviso-nota">
            <IconoAlerta tam={15} /> {aviso}
          </p>
        ) : null
      })()}
      {(() => {
        // el mejor de los instalados para Zenpas en este equipo (herramientas, cabe en la GPU, visión)
        const mejor = modelos?.find((m) => m.etiquetas?.includes('recomendado'))
        if (!mejor || mejor.id === p.model) return null
        return (
          <p className="nota elegir-mejor">
            Para Zenpas en tu equipo el mejor de tus modelos es <strong className="mono">{mejor.id}</strong>: responde más rápido y usa bien las herramientas.{' '}
            <button type="button" className="boton primario pequeno" onClick={() => void actualizarProveedor(p.id, { model: mejor.id })}>
              Usar el mejor
            </button>
          </p>
        )
      })()}
      {modelos && (
        <div className="lista-modelos">
          <div className="lista-modelos-filtros">
            <label className="buscador">
              <IconoBuscar tam={15} />
              <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={`Buscar en ${modelos.length - noAptos} modelos`} aria-label="Buscar modelo" />
            </label>
            {noAptos > 0 && (
              <span className="texto-tenue" title="De programación, embeddings o sin herramientas: no saben hacer acciones en tu equipo">
                {noAptos === 1 ? '1 modelo oculto: no sirve para Zenpas' : `${noAptos} modelos ocultos: no sirven para Zenpas`}
              </span>
            )}
            {hayGratis && (
              <button type="button" className={`chip ${soloGratis ? 'activo' : ''}`} aria-pressed={soloGratis} onClick={() => setSoloGratis((v) => !v)}>
                Solo gratis
              </button>
            )}
          </div>
          <ul role="listbox" aria-label="Modelos disponibles">
            {visibles.length === 0 && <li className="tenue lista-vacia">Ningún modelo coincide con «{filtro}».</li>}
            {visibles.slice(0, 200).map((m) => (
              <li key={m.id}>
                <button type="button" role="option" aria-selected={m.id === p.model} className={`modelo ${m.id === p.model ? 'activo' : ''}`} onClick={() => void actualizarProveedor(p.id, { model: m.id })}>
                  <span className="modelo-nombre">{m.name}</span>
                  <span className="modelo-id mono">{m.id}</span>
                  <Etiquetas m={m} />
                  <span className="modelo-meta mono">
                    {m.free && <span className="insignia gratis">gratis</span>}
                    {m.contextLength ? `${Math.round(m.contextLength / 1000)}k ctx` : m.sizeBytes ? formatoBytes(m.sizeBytes) : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.kind === 'ollama' && modelos && <Sugeridos p={p} instalados={modelos} alInstalar={() => void cargar()} />}
    </div>
  )
}

function Prueba({ p }: { p: ProviderConfig }): React.JSX.Element {
  const { refrescarInfo } = useZenpas()
  const [res, setRes] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null)
  const [probando, setProbando] = useState(false)
  useEffect(() => setRes(null), [p.id])
  const probar = async (): Promise<void> => {
    setProbando(true)
    setRes(null)
    try {
      setRes(await window.zenpas.brain.testProvider(p.id))
    } catch (e) {
      setRes({ ok: false, message: String((e as Error)?.message ?? e) })
    } finally {
      setProbando(false)
      // la prueba puede haber arrancado Ollama: que desaparezca el «No se detecta…»
      void refrescarInfo()
    }
  }
  return (
    <div className="prueba">
      <button type="button" className="boton secundario" onClick={() => void probar()} disabled={probando}>
        {probando ? <span className="girador" /> : null} Probar conexión
      </button>
      {res && (
        <span className={`prueba-resultado ${res.ok ? 'ok' : 'mal'}`} role="status">
          {res.ok ? <IconoCheck tam={16} /> : <IconoAlerta tam={16} />}
          {res.message}
          {res.latencyMs !== undefined && <span className="mono latencia">{res.latencyMs} ms</span>}
        </span>
      )}
    </div>
  )
}

/** servicios compatibles con la API de OpenAI listos para añadir (el modelo se elige luego con «Ver modelos») */
const PLANTILLAS: { nombre: string; baseUrl: string }[] = [
  { nombre: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { nombre: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { nombre: 'xAI Grok', baseUrl: 'https://api.x.ai/v1' },
  { nombre: 'Together AI', baseUrl: 'https://api.together.xyz/v1' },
  { nombre: 'Cerebras', baseUrl: 'https://api.cerebras.ai/v1' },
  { nombre: 'Perplexity', baseUrl: 'https://api.perplexity.ai' },
  { nombre: 'Otro (compatible con OpenAI)', baseUrl: '' }
]

function AnadirProveedor({ alAnadir }: { alAnadir: (p: ProviderConfig) => void }): React.JSX.Element {
  const [abierto, setAbierto] = useState(false)
  if (!abierto)
    return (
      <button type="button" className="boton fantasma anadir-proveedor" onClick={() => setAbierto(true)}>
        <IconoNuevo tam={15} /> Añadir proveedor
      </button>
    )
  return (
    <div className="plantillas-proveedor" role="group" aria-label="Elegir servicio">
      {PLANTILLAS.map((t) => (
        <button
          key={t.nombre}
          type="button"
          className="boton secundario pequeno"
          onClick={() => {
            setAbierto(false)
            alAnadir({ id: `custom-${uid()}`, kind: 'custom', name: t.nombre.startsWith('Otro') ? 'Mi proveedor' : t.nombre, baseUrl: t.baseUrl, model: '', enabled: true })
          }}
        >
          {t.nombre}
        </button>
      ))}
      <button type="button" className="boton fantasma pequeno" onClick={() => setAbierto(false)}>
        Cancelar
      </button>
    </div>
  )
}

export function AjustesCerebro(): React.JSX.Element {
  const { settings, actualizar, actualizarProveedor, info, irA, refrescarInfo } = useZenpas()
  const [sel, setSel] = useState(settings.activeProviderId)
  const p = settings.providers.find((x) => x.id === sel) ?? settings.providers[0]
  const detectado = (k: ProviderKind): boolean => (k === 'ollama' && !!info?.ollamaDetected) || (k === 'lmstudio' && !!info?.lmstudioDetected)
  // al elegir Ollama como principal, Zenpas lo arranca: se vuelve a comprobar cada 3 s mientras no se detecte
  const sinDetectar = (p.kind === 'ollama' || p.kind === 'lmstudio') && !!info && !detectado(p.kind)
  useEffect(() => {
    if (!sinDetectar) return
    const t = setInterval(() => void refrescarInfo(), 3000)
    return () => clearInterval(t)
  }, [sinDetectar, refrescarInfo])

  return (
    <Seccion titulo="Proveedores de IA" descripcion="Elige qué cerebro usa Zenpas. Puedes tener varios configurados y cambiar cuando quieras.">
      <div className="maestro-detalle">
        <ul className="lista-proveedores" role="listbox" aria-label="Proveedores">
          {settings.providers.map((x) => {
            const principal = x.id === settings.activeProviderId
            return (
              <li key={x.id}>
                <button type="button" role="option" aria-selected={x.id === p.id} className={`proveedor ${x.id === p.id ? 'seleccionado' : ''}`} onClick={() => setSel(x.id)}>
                  <span className="proveedor-sigla mono">{SIGLAS[x.kind]}</span>
                  <span className="proveedor-texto">
                    <span className="proveedor-nombre">{x.name}</span>
                    <span className="proveedor-sub">
                      {principal ? (
                        <span className="insignia acento">Principal</span>
                      ) : detectado(x.kind) ? (
                        <span className="insignia ok">Detectado</span>
                      ) : x.hasApiKey ? (
                        <span className="insignia">Clave guardada</span>
                      ) : LOCALES.includes(x.kind) ? (
                        <span className="tenue">En tu equipo</span>
                      ) : (
                        <span className="tenue">Sin clave</span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
          <li>
            <AnadirProveedor
              alAnadir={(nuevo) => {
                void actualizar({ providers: [...settings.providers, nuevo] })
                setSel(nuevo.id)
              }}
            />
          </li>
        </ul>
        <div className="detalle vidrio-suave esquinas">
          <header className="detalle-cabecera">
            <span className="proveedor-sigla grande mono">{SIGLAS[p.kind]}</span>
            <div className="detalle-titulo">
              <h3>{p.name}</h3>
              <p>{DESCRIPCION[p.kind]}</p>
            </div>
            {p.id === settings.activeProviderId ? (
              <span className="insignia acento grande">
                <IconoCheck tam={14} /> Principal
              </span>
            ) : (
              <button type="button" className="boton primario" onClick={() => void actualizar({ activeProviderId: p.id })}>
                Usar como principal
              </button>
            )}
          </header>
          {detectado(p.kind) && (
            <p className="nota ok">
              <IconoCheck tam={15} /> {p.name} está funcionando en este equipo.
            </p>
          )}
          {(p.kind === 'ollama' || p.kind === 'lmstudio') && info && !detectado(p.kind) && (
            <p className="nota">No se detecta {p.name} en este equipo. Ábrelo y vuelve a probar la conexión.</p>
          )}
          {p.kind === 'local' ? (
            <div className="campo">
              <label className="campo-etiqueta">Modelo</label>
              <p className="mono recortar valor-fijo">{p.model ? p.model.split(/[\\/]/).pop() : 'Ningún modelo seleccionado'}</p>
              <button type="button" className="boton secundario" onClick={() => irA('ajustes', 'local')}>
                Elegir o descargar un modelo
              </button>
            </div>
          ) : (
            <>
              {p.kind === 'custom' && (
                <div className="campo">
                  <label className="campo-etiqueta">Nombre</label>
                  <CampoTexto valor={p.name} onGuardar={(v) => void actualizarProveedor(p.id, { name: v.trim() || 'Mi proveedor' })} placeholder="Mi proveedor" etiqueta="Nombre del proveedor" />
                </div>
              )}
              {NECESITA_CLAVE.includes(p.kind) && <ClaveApi p={p} />}
              <div className="campo">
                <label className="campo-etiqueta">URL base</label>
                <CampoTexto valor={p.baseUrl ?? ''} onGuardar={(v) => void actualizarProveedor(p.id, { baseUrl: v.trim() })} placeholder="https://…/v1" mono etiqueta="URL base" />
              </div>
              <SelectorModelo p={p} />
            </>
          )}
          <Prueba p={p} />
          {p.kind === 'custom' && p.id !== settings.activeProviderId && (
            <button
              type="button"
              className="boton fantasma peligro-texto quitar-proveedor"
              onClick={() => {
                void window.zenpas.settings.clearApiKey(p.id).catch(() => undefined)
                void actualizar({ providers: settings.providers.filter((x) => x.id !== p.id) })
                setSel(settings.activeProviderId)
              }}
            >
              <IconoPapelera tam={15} /> Quitar este proveedor
            </button>
          )}
        </div>
      </div>
    </Seccion>
  )
}
