/**
 * Modelos de visión de Ollama para descargar, con etiquetas, cómo irán en este equipo y el
 * recomendado según su RAM y tarjeta gráfica. Se usa en Ajustes › Visión y en la primera configuración.
 */
import { useEffect, useState } from 'react'
import type { DownloadProgress, SystemInfo } from '@shared/types'
import { encajeVision, MODELOS_VISION, recomendarVision, textoEncaje } from '@shared/modelosVision'
import { useZenpas } from '../estado/ZenpasContexto'

export function ModelosVision({ compacto = false }: { compacto?: boolean }): React.JSX.Element | null {
  const { settings, actualizar, notificar } = useZenpas()
  const ollama = settings.providers.find((p) => p.kind === 'ollama' && p.enabled) ?? settings.providers.find((p) => p.kind === 'ollama')
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const [instalados, setInstalados] = useState<Set<string> | null>(null)
  const [progreso, setProgreso] = useState<Record<string, DownloadProgress>>({})

  useEffect(() => {
    void window.zenpas.system.info().then(setInfo, () => undefined)
  }, [])
  useEffect(() => {
    if (!ollama) return
    void window.zenpas.brain.listModels(ollama.id).then(
      (m) => setInstalados(new Set(m.map((x) => x.id.replace(/:latest$/, '')))),
      () => setInstalados(new Set())
    )
  }, [ollama?.id])
  useEffect(
    () =>
      window.zenpas.local.onProgress((pr) => {
        if (pr.id.startsWith('ollama:')) setProgreso((x) => ({ ...x, [pr.id.slice(7)]: pr }))
      }),
    []
  )

  if (!ollama) return null
  const ram = info?.totalRamGB ?? 8
  const vram = info?.vramGB
  const recomendado = recomendarVision(ram, vram)
  const actual = settings.vision.providerId === ollama.id ? settings.vision.model : ''
  const lista = [...MODELOS_VISION].sort((a, b) => Number(b.id === recomendado) - Number(a.id === recomendado))

  const usar = (id: string): void => void actualizar({ vision: { ...settings.vision, providerId: ollama.id, model: id } })
  const descargar = async (id: string): Promise<void> => {
    setProgreso((x) => ({ ...x, [id]: { id, downloadedBytes: 0, totalBytes: 0, done: false } }))
    try {
      await window.zenpas.brain.pullModel(ollama.id, id)
      setInstalados((s) => new Set([...(s ?? []), id]))
      usar(id)
      notificar('exito', `Modelo de visión ${id} listo`, 'Prueba: «¿qué hay en mi pantalla?»')
    } catch (e) {
      setProgreso((x) => {
        const { [id]: _, ...resto } = x
        return resto
      })
      notificar('error', `No se pudo descargar ${id}`, String((e as Error)?.message ?? e))
    }
  }

  return (
    <div className={`modelos-vision ${compacto ? 'compacto' : ''}`}>
      <p className="tenue">
        {info
          ? `Tu equipo: ${Math.round(ram)} GB de RAM${vram ? ` y tarjeta gráfica con ${Math.round(vram)} GB` : ', sin tarjeta gráfica dedicada detectada'}. `
          : ''}
        Se descargan en Ollama y funcionan sin internet.
      </p>
      <ul>
        {lista.map((m) => {
          const encaje = encajeVision(m, ram, vram)
          const pr = progreso[m.id]
          const bajando = pr && !pr.done
          const pct = pr && pr.totalBytes ? Math.round((pr.downloadedBytes / pr.totalBytes) * 100) : 0
          const instalado = instalados?.has(m.id)
          return (
            <li key={m.id} className={`modelo-vision encaje-${encaje}`}>
              <div className="modelo-vision-cabecera">
                <strong>{m.nombre}</strong>
                <span className="mono tenue">
                  {m.id} · {m.gb.toLocaleString('es')} GB
                </span>
                {m.id === recomendado && <span className="insignia acento">Recomendado para tu equipo</span>}
                {instalado && <span className="insignia">Instalado</span>}
              </div>
              <div className="modelo-vision-etiquetas">
                {m.etiquetas.map((e) => (
                  <span key={e} className="insignia">
                    {e}
                  </span>
                ))}
                <span className={`insignia ${encaje === 'fluido' ? 'ok' : encaje === 'lento' ? 'riesgo-moderado' : 'riesgo-peligroso'}`}>{textoEncaje(encaje)}</span>
              </div>
              {!compacto && <p className="tenue">{m.nota}</p>}
              <div className="modelo-vision-acciones">
                {instalado ? (
                  <button type="button" className="boton secundario pequeno" disabled={actual === m.id} onClick={() => usar(m.id)}>
                    {actual === m.id ? 'En uso' : 'Usar para ver'}
                  </button>
                ) : (
                  <button type="button" className={`boton ${m.id === recomendado ? 'primario' : 'secundario'} pequeno`} disabled={bajando || encaje === 'no-cabe'} onClick={() => void descargar(m.id)}>
                    {bajando ? (pct ? `Descargando ${pct} %` : 'Preparando…') : 'Descargar'}
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
