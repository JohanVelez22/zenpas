import { useCallback, useEffect, useState } from 'react'
import type { DownloadProgress, LocalModelCatalogEntry } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { Seccion } from '../../componentes/Controles'
import { IconoCheck, IconoDescargar, IconoPapelera, IconoChip } from '../../componentes/Iconos'
import { formatoBytes } from '../../estado/utilidades'
import { modeloRecomendado, modelosFueraDelCatalogo } from '../../estado/modelos'
import { HABILIDADES, coberturaZenpas, esCompleto, habilidadesDe } from '@shared/habilidadesModelo'

export { modeloRecomendado }

type Instalado = { id: string; file: string; sizeBytes: number }

/** Estado del catálogo local con progreso de descargas; compartido con el onboarding. */
export function useMotorLocal(): {
  catalogo: LocalModelCatalogEntry[]
  instalados: Instalado[]
  progreso: Record<string, DownloadProgress>
  descargar(id: string): void
  cancelar(id: string): void
  eliminar(id: string): Promise<void>
  usar(id: string): Promise<void>
} {
  const { actualizar, settings, notificar } = useZenpas()
  const [catalogo, setCatalogo] = useState<LocalModelCatalogEntry[]>([])
  const [instalados, setInstalados] = useState<Instalado[]>([])
  const [progreso, setProgreso] = useState<Record<string, DownloadProgress>>({})
  const local = window.zenpas.local

  const refrescar = useCallback(async () => {
    try {
      const [c, i] = await Promise.all([local.catalog(), local.installed()])
      setCatalogo(c)
      setInstalados(i)
    } catch (e) {
      notificar('error', 'No se pudo leer el catálogo de modelos', String(e))
    }
  }, [local, notificar])

  useEffect(() => {
    void refrescar()
    return local.onProgress((p) => {
      setProgreso((x) => ({ ...x, [p.id]: p }))
      if (p.done) {
        // el motor real avisa «Descarga cancelada.» (el simulado, «Cancelada»): cancelar no es un fallo
        if (p.error && !/cancelad/i.test(p.error)) notificar('error', 'La descarga falló', p.error)
        else if (!p.error) notificar('exito', 'Modelo descargado', 'Ya puedes usarlo.')
        setTimeout(() => setProgreso(({ [p.id]: _, ...resto }) => resto), 400)
        void refrescar()
      }
    })
  }, [local, refrescar, notificar])

  const usar = async (id: string): Promise<void> => {
    const inst = instalados.find((x) => x.id === id)
    if (!inst) return
    const providers = settings.providers.map((p) => (p.kind === 'local' ? { ...p, model: inst.file } : p))
    const localId = settings.providers.find((p) => p.kind === 'local')?.id ?? 'local'
    await actualizar({ providers, activeProviderId: localId })
    notificar('exito', 'Motor local activado', 'Zenpas usará este modelo sin conexión.')
  }

  return {
    catalogo,
    instalados,
    progreso,
    descargar: (id) => {
      setProgreso((x) => ({ ...x, [id]: { id, downloadedBytes: 0, totalBytes: 0, done: false } }))
      local.download(id).catch((e) => notificar('error', 'No se pudo descargar', String(e)))
    },
    cancelar: (id) => void local.cancelDownload(id),
    eliminar: async (id) => {
      await local.remove(id)
      await refrescar()
    },
    usar
  }
}

/**
 * ¿La visión la cubre otro modelo? Sí si en Ajustes › Visión hay un proveedor que no es el motor
 * local, o si alguna instancia de Ollama tiene instalado un modelo con visión.
 */
function useVisionAparte(): boolean {
  const { settings, info } = useZenpas()
  const [ollamaVe, setOllamaVe] = useState(false)
  // solo se consulta Ollama si ya está en marcha (listar modelos lo arrancaría o daría error)
  const hayOllama = info?.ollamaDetected === true
  const elegido = settings.providers.find((p) => p.id === settings.vision?.providerId)
  const porAjuste = !!elegido && elegido.kind !== 'local'
  const ollamas = settings.providers.filter((p) => p.kind === 'ollama').map((p) => p.id).join(',')
  useEffect(() => {
    if (porAjuste || !ollamas || !hayOllama) return
    let vivo = true
    void Promise.all(
      ollamas.split(',').map((id) => window.zenpas.brain.listModels(id).then((ms) => ms.some((m) => m.etiquetas?.includes('vision')), () => false))
    ).then((r) => vivo && setOllamaVe(r.some(Boolean)))
    return () => {
      vivo = false
    }
  }, [porAjuste, ollamas, hayOllama])
  return porAjuste || ollamaVe
}

function InsigniasHabilidades({ c }: { c: LocalModelCatalogEntry }): React.JSX.Element {
  return (
    <div className="modelo-etiquetas habilidades">
      {habilidadesDe(c).map((h) => (
        <span key={h} className={`insignia ${HABILIDADES[h].clase}`} title={HABILIDADES[h].ayuda}>
          {HABILIDADES[h].texto}
        </span>
      ))}
    </div>
  )
}

/** Qué podrá hacer Zenpas con el modelo en uso (o el recomendado si aún no hay ninguno). */
function CoberturaZenpas({
  c,
  enUso,
  visionAparte,
  mejor
}: {
  c: LocalModelCatalogEntry
  enUso: boolean
  visionAparte: boolean
  /** modelo completo que cabe en el equipo, para sugerirlo si el actual no lo es */
  mejor?: LocalModelCatalogEntry
}): React.JSX.Element {
  const cob = coberturaZenpas(habilidadesDe(c), visionAparte)
  const todo = cob.every((x) => x.ok)
  return (
    <div className="cobertura vidrio-suave">
      <p className="cobertura-titulo">
        {enUso ? 'Con' : 'Con el recomendado,'} <strong>{c.name}</strong> Zenpas puede:
      </p>
      <ul>
        {cob.map((x) => (
          <li key={x.id} className={x.ok ? 'ok' : 'falta'}>
            <span aria-hidden>{x.ok ? '✓' : '✕'}</span> {x.texto}
            {x.nota && <span className="tenue"> · {x.nota}</span>}
          </li>
        ))}
      </ul>
      {todo && <p className="tenue">Tiene todas las capacidades de Zenpas.</p>}
      {!esCompleto(habilidadesDe(c)) && mejor && mejor.id !== c.id && (
        <p className="tenue">
          Para tenerlo todo en tu equipo usa <strong>{mejor.name}</strong> (marcado «Todo Zenpas»).
        </p>
      )}
    </div>
  )
}

export function BarraProgreso({ p }: { p: DownloadProgress }): React.JSX.Element {
  const frac = p.totalBytes ? p.downloadedBytes / p.totalBytes : 0
  return (
    <div className="progreso">
      <div className="progreso-pista" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
        <div className="progreso-relleno" style={{ width: `${frac * 100}%` }} />
      </div>
      <span className="mono progreso-texto">
        {p.totalBytes ? `${formatoBytes(p.downloadedBytes)} / ${formatoBytes(p.totalBytes)} · ${Math.round(frac * 100)} %` : 'Preparando…'}
      </span>
    </div>
  )
}

export function AjustesMotorLocal(): React.JSX.Element {
  const { info, settings } = useZenpas()
  const { catalogo, instalados, progreso, descargar, cancelar, eliminar, usar } = useMotorLocal()
  const [confirmarBorrar, setConfirmarBorrar] = useState<string | null>(null)
  const recomendado = modeloRecomendado(catalogo, info?.totalRamGB)
  const modeloActivo = settings.providers.find((p) => p.kind === 'local')?.model ?? ''
  const localPrincipal = settings.providers.find((p) => p.id === settings.activeProviderId)?.kind === 'local'
  // .gguf puestos a mano (o de versiones antiguas del catálogo): sin esto no había forma de elegirlos
  const otros = modelosFueraDelCatalogo(catalogo, instalados)
  const visionAparte = useVisionAparte()
  const enUso = catalogo.find((c) => instalados.find((x) => x.id === c.id)?.file === modeloActivo)
  const resumen = enUso ?? recomendado
  const ram = info?.totalRamGB ?? 8
  const completos = catalogo.filter((c) => esCompleto(habilidadesDe(c)) && c.minRamGB <= ram)
  const mejorCompleto = completos.find((c) => c.id === recomendado?.id) ?? completos.find((c) => c.id === 'qwen3-4b-2507') ?? completos[0]

  return (
    <Seccion
      titulo="Motor local"
      descripcion="Zenpas incluye su propio motor de IA. Descarga un modelo una vez y funciona sin internet ni cuentas."
    >
      {info && (
        <div className="equipo vidrio-suave">
          <IconoChip tam={22} />
          <div>
            <div className="mono">
              {info.totalRamGB.toFixed(0)} GB de RAM · {info.cores} núcleos
            </div>
            <div className="tenue recortar">{info.cpu}{info.gpu ? ` · ${info.gpu}` : ''}</div>
          </div>
          {recomendado && (
            <p className="equipo-reco">
              Para tu equipo recomendamos <strong>{recomendado.name}</strong>.
            </p>
          )}
        </div>
      )}
      {resumen && <CoberturaZenpas c={resumen} enUso={!!enUso} visionAparte={visionAparte} mejor={mejorCompleto} />}
      <div className="catalogo">
        {catalogo.map((c) => {
          const inst = instalados.find((x) => x.id === c.id)
          const prog = progreso[c.id]
          const descargando = prog && !prog.done
          const activo = !!inst && modeloActivo === inst.file
          const insuficiente = info ? c.minRamGB > info.totalRamGB : false
          return (
            <article key={c.id} className={`modelo-local ${activo ? 'activo' : ''} ${c.id === recomendado?.id ? 'recomendado' : ''}`}>
              <header>
                <h4>{c.name}</h4>
                <div className="insignias">
                  {c.id === recomendado?.id && <span className="insignia acento">Recomendado para tu equipo</span>}
                  {activo && localPrincipal && <span className="insignia ok">En uso</span>}
                  {esCompleto(habilidadesDe(c)) && (
                    <span className="insignia ok" title="Conversa en español y usa bien todas las herramientas de Zenpas. La visión la pone un modelo aparte.">
                      Todo Zenpas
                    </span>
                  )}
                  {!c.supportsTools && <span className="insignia riesgo-moderado">Sin acciones</span>}
                </div>
              </header>
              <InsigniasHabilidades c={c} />
              <p className="modelo-desc">{c.description}</p>
              <dl className="modelo-datos mono">
                <div>
                  <dt>Tamaño</dt>
                  <dd>{c.sizeGB.toFixed(1)} GB</dd>
                </div>
                <div>
                  <dt>RAM mínima</dt>
                  <dd className={insuficiente ? 'texto-error' : ''}>{c.minRamGB} GB</dd>
                </div>
              </dl>
              {insuficiente && <p className="nota aviso-nota">Tu equipo tiene menos memoria de la necesaria; irá lento o no cargará.</p>}
              {descargando ? (
                <div className="modelo-acciones columna">
                  <BarraProgreso p={prog} />
                  <button type="button" className="boton fantasma pequeno" onClick={() => cancelar(c.id)}>
                    Cancelar descarga
                  </button>
                </div>
              ) : inst ? (
                <div className="modelo-acciones">
                  {activo ? (
                    <span className="tenue">
                      <IconoCheck tam={15} /> Seleccionado · {formatoBytes(inst.sizeBytes)}
                    </span>
                  ) : (
                    <button type="button" className="boton primario" onClick={() => void usar(c.id)}>
                      Usar este modelo
                    </button>
                  )}
                  {confirmarBorrar === c.id ? (
                    <button type="button" className="boton peligro pequeno" onClick={() => void eliminar(c.id).then(() => setConfirmarBorrar(null))}>
                      Confirmar: eliminar {c.sizeGB.toFixed(1)} GB
                    </button>
                  ) : (
                    <button type="button" className="boton fantasma pequeno" onClick={() => setConfirmarBorrar(c.id)} aria-label={`Eliminar ${c.name}`}>
                      <IconoPapelera tam={14} /> Eliminar
                    </button>
                  )}
                </div>
              ) : (
                <div className="modelo-acciones">
                  <button type="button" className={`boton ${c.id === recomendado?.id ? 'primario' : 'secundario'}`} onClick={() => descargar(c.id)}>
                    <IconoDescargar tam={16} /> Descargar {c.sizeGB.toFixed(1)} GB
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>
      {otros.length > 0 && (
        <>
          <h4 className="catalogo-subtitulo">Otros modelos en tu carpeta de modelos</h4>
          <div className="catalogo">
            {otros.map((m) => {
              const activo = modeloActivo === m.file
              const nombre = m.file.split(/[\\/]/).pop() ?? m.id
              return (
                <article key={m.file} className={`modelo-local ${activo ? 'activo' : ''}`}>
                  <header>
                    <h4 className="recortar" title={nombre}>
                      {nombre}
                    </h4>
                    <div className="insignias">
                      {activo && localPrincipal && <span className="insignia ok">En uso</span>}
                      <span className="insignia">Fuera del catálogo</span>
                    </div>
                  </header>
                  <p className="modelo-desc">Archivo GGUF añadido a mano. Zenpas puede usarlo, pero no sabemos si entiende bien el español o las herramientas.</p>
                  <div className="modelo-acciones">
                    {activo ? (
                      <span className="tenue">
                        <IconoCheck tam={15} /> Seleccionado · {formatoBytes(m.sizeBytes)}
                      </span>
                    ) : (
                      <button type="button" className="boton primario" onClick={() => void usar(m.id)}>
                        Usar este modelo
                      </button>
                    )}
                    {confirmarBorrar === m.id ? (
                      <button type="button" className="boton peligro pequeno" onClick={() => void eliminar(m.id).then(() => setConfirmarBorrar(null))}>
                        Confirmar: eliminar {formatoBytes(m.sizeBytes)}
                      </button>
                    ) : (
                      <button type="button" className="boton fantasma pequeno" onClick={() => setConfirmarBorrar(m.id)} aria-label={`Eliminar ${nombre}`}>
                        <IconoPapelera tam={14} /> Eliminar
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}
    </Seccion>
  )
}
