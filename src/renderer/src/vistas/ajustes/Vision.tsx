/** Ajustes › Visión: qué proveedor y modelo miran la pantalla, las imágenes y la cámara. */
import { useEffect, useMemo, useState } from 'react'
import type { ModelInfo, ProviderKind, VisionSettings } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { CampoTexto, Fila, Interruptor, Seccion, Selector } from '../../componentes/Controles'
import { IconoBuscar, IconoCamara, IconoCheck, IconoEscudo, IconoPantalla } from '../../componentes/Iconos'
import { formatoBytes } from '../../estado/utilidades'
import { pareceDeVision, SUGERENCIAS_VISION } from '../../estado/vision'
import { ModelosVision } from '../../componentes/ModelosVision'

const LOCALES: ProviderKind[] = ['local', 'ollama', 'lmstudio']

function ListaModelos({
  providerId,
  modeloActual,
  onElegir,
  campo,
  entre
}: {
  providerId: string
  modeloActual: string
  onElegir(id: string): void
  campo: React.ReactNode
  /** se dibuja entre el campo y la lista (las sugerencias) */
  entre?: React.ReactNode
}): React.JSX.Element {
  const { notificar } = useZenpas()
  const [modelos, setModelos] = useState<ModelInfo[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [filtro, setFiltro] = useState('')
  const [soloVision, setSoloVision] = useState(true)
  const [soloGratis, setSoloGratis] = useState(false)
  useEffect(() => {
    setModelos(null)
    setFiltro('')
  }, [providerId])

  const cargar = async (): Promise<void> => {
    setCargando(true)
    try {
      setModelos(await window.zenpas.brain.listModels(providerId))
    } catch (e) {
      notificar('error', 'No se pudo obtener la lista de modelos', String((e as Error)?.message ?? e))
    } finally {
      setCargando(false)
    }
  }

  const visibles = useMemo(() => {
    const f = filtro.toLowerCase()
    return (modelos ?? []).filter(
      (m) => (!soloVision || pareceDeVision(m)) && (!soloGratis || m.free) && (m.id.toLowerCase().includes(f) || m.name.toLowerCase().includes(f))
    )
  }, [modelos, filtro, soloVision, soloGratis])

  return (
    <>
      <div className="campo-linea">
        {campo}
        <button type="button" className="boton secundario" onClick={() => void cargar()} disabled={cargando}>
          {cargando ? 'Cargando…' : modelos ? 'Actualizar lista' : 'Ver modelos del proveedor'}
        </button>
      </div>
      {entre}
      {modelos && (
        <div className="lista-modelos">
          <div className="lista-modelos-filtros">
            <label className="buscador">
              <IconoBuscar tam={15} />
              <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={`Buscar en ${modelos.length} modelos`} aria-label="Buscar modelo de visión" />
            </label>
            <button type="button" className={`chip ${soloVision ? 'activo' : ''}`} aria-pressed={soloVision} onClick={() => setSoloVision((v) => !v)}>
              Con visión
            </button>
            {modelos.some((m) => m.free) && (
              <button type="button" className={`chip ${soloGratis ? 'activo' : ''}`} aria-pressed={soloGratis} onClick={() => setSoloGratis((v) => !v)}>
                Solo gratis
              </button>
            )}
          </div>
          <ul role="listbox" aria-label="Modelos disponibles">
            {visibles.length === 0 && (
              <li className="tenue lista-vacia">{filtro ? `Ningún modelo coincide con «${filtro}».` : 'Ningún modelo parece tener visión. Quita el filtro «Con visión» para verlos todos.'}</li>
            )}
            {visibles.slice(0, 200).map((m) => (
              <li key={m.id}>
                <button type="button" role="option" aria-selected={m.id === modeloActual} className={`modelo ${m.id === modeloActual ? 'activo' : ''}`} onClick={() => onElegir(m.id)}>
                  <span className="modelo-nombre">{m.name}</span>
                  <span className="modelo-id mono">{m.id}</span>
                  <span className="modelo-meta mono">
                    {pareceDeVision(m) && <span className="insignia acento">visión</span>}
                    {m.free && <span className="insignia gratis">gratis</span>}
                    {m.contextLength ? `${Math.round(m.contextLength / 1000)}k ctx` : m.sizeBytes ? formatoBytes(m.sizeBytes) : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

export function AjustesVision(): React.JSX.Element {
  const { settings, actualizar } = useZenpas()
  const v = settings.vision
  const cambiar = (patch: Partial<VisionSettings>): void => void actualizar({ vision: { ...v, ...patch } })
  const cerebro = settings.providers.find((p) => p.id === settings.activeProviderId)
  const proveedor = (v.providerId && settings.providers.find((p) => p.id === v.providerId)) || cerebro
  const modeloEfectivo = v.model || proveedor?.model || ''
  const sugerencias = proveedor ? (SUGERENCIAS_VISION[proveedor.kind] ?? []) : []
  const esLocal = !!proveedor && LOCALES.includes(proveedor.kind)

  const campoModelo = (
    <CampoTexto valor={v.model} onGuardar={(model) => cambiar({ model: model.trim() })} placeholder={modeloEfectivo || 'Identificador del modelo'} mono etiqueta="Modelo de visión" />
  )

  const chipsSugerencias = sugerencias.length > 0 && (
    <div className="sugerencias-vision">
      <span className="tenue">Sugeridos para {proveedor?.name}:</span>
      {sugerencias.map((x) => (
        <button key={x.id} type="button" className={`chip ${modeloEfectivo === x.id ? 'activo' : ''}`} title={x.id} onClick={() => cambiar({ model: x.id })}>
          {modeloEfectivo === x.id && <IconoCheck tam={12} />} {x.texto}
          {x.gratis && <span className="insignia gratis">gratis</span>}
        </button>
      ))}
    </div>
  )

  const opciones = [
    { valor: '', texto: `Igual que el cerebro${cerebro ? ` (${cerebro.name})` : ''}` },
    ...settings.providers.filter((p) => p.enabled).map((p) => ({ valor: p.id, texto: p.name }))
  ]

  return (
    <>
      <Seccion titulo="Visión" descripcion="Zenpas puede mirar tu pantalla, leer imágenes y documentos escaneados, y echar un vistazo por la cámara cuando se lo pides.">
        <Fila titulo="Proveedor de visión" descripcion="Quién analiza las imágenes. Puede ser distinto del cerebro, por ejemplo un modelo gratuito con visión.">
          <Selector valor={v.providerId} opciones={opciones} onCambiar={(providerId) => cambiar({ providerId, model: '' })} etiqueta="Proveedor de visión" />
        </Fila>
        <Fila
          titulo="Modelo con visión"
          apilada
          descripcion={
            v.model ? (
              'Debe entender imágenes; si no, Zenpas te avisará al intentarlo.'
            ) : (
              <>
                Vacío = usa el modelo del proveedor{modeloEfectivo ? <> (<span className="mono">{modeloEfectivo}</span>)</> : ''}. Debe entender imágenes.
              </>
            )
          }
        >
          <div className="campo">
            {proveedor && proveedor.kind !== 'local' ? (
              <ListaModelos providerId={proveedor.id} modeloActual={modeloEfectivo} onElegir={(model) => cambiar({ model })} campo={campoModelo} entre={chipsSugerencias} />
            ) : (
              <>
                <div className="campo-linea">{campoModelo}</div>
                {chipsSugerencias}
              </>
            )}
            {proveedor?.kind === 'local' && (
              <p className="nota">El motor incluido solo ve imágenes si el modelo descargado tiene visión. Si no, elige Ollama (por ejemplo qwen2.5vl o gemma3) o un proveedor en la nube.</p>
            )}
          </div>
        </Fila>
        <Fila
          titulo="Modelos de visión para descargar"
          apilada
          descripcion="Para que Zenpas vea sin internet. El recomendado está elegido según la memoria y la tarjeta gráfica de este equipo."
        >
          <ModelosVision />
        </Fila>
        <Fila titulo="Usar la cámara" descripcion="Permite que Zenpas tome una foto con la cámara web cuando le preguntas «¿qué ves?».">
          <Interruptor activo={v.cameraEnabled} onCambiar={(cameraEnabled) => cambiar({ cameraEnabled })} etiqueta="Usar la cámara" />
        </Fila>
      </Seccion>

      <Seccion titulo="Privacidad">
        <div className="privacidad-vision">
          <div className="privacidad-punto">
            <span className="privacidad-icono">
              <IconoCamara tam={20} />
            </span>
            <div>
              <strong>La cámara solo se enciende un instante</strong>
              <p>Cuando lo pides, toma una única foto y se apaga enseguida. No graba vídeo, no se queda escuchando ni mirando, y la luz de la cámara te avisa mientras está activa.</p>
            </div>
          </div>
          <div className="privacidad-punto">
            <span className="privacidad-icono">
              <IconoPantalla tam={20} />
            </span>
            <div>
              <strong>Tu pantalla, solo cuando preguntas</strong>
              <p>Para «¿qué ves en mi pantalla?» se toma una captura en ese momento y solo se usa para responder a esa pregunta.</p>
            </div>
          </div>
          <div className="privacidad-punto">
            <span className="privacidad-icono">
              <IconoEscudo tam={20} />
            </span>
            <div>
              <strong>{esLocal ? 'Las imágenes no salen de tu equipo' : `Las imágenes se envían a ${proveedor?.name ?? 'tu proveedor'}`}</strong>
              <p>
                {esLocal
                  ? `${proveedor?.name} las analiza en este equipo, sin conexión.`
                  : 'Solo la imagen de esa petición, para describirla. Si prefieres que nada salga de tu equipo, elige Ollama o LM Studio con un modelo con visión.'}
              </p>
            </div>
          </div>
        </div>
      </Seccion>
    </>
  )
}
