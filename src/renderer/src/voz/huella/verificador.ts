/**
 * Decide si un segmento de voz lo dijo el dueño de la huella.
 *
 * Política ante fallos — FAIL-OPEN por defecto (decisión de usabilidad):
 *   si el modelo no se ha podido descargar/cargar, tarda demasiado o la extracción falla, la
 *   orden SE DEJA PASAR y se registra un console.warn. Motivo: esto es una comodidad (que la tele
 *   o una visita no den órdenes), no una barrera de seguridad; bloquear al dueño porque falta un
 *   modelo de 100 MB dejaría el asistente sordo sin explicación. Las acciones peligrosas siguen
 *   pidiendo confirmación en pantalla de todas formas.
 *   Quien prefiera lo contrario activa «Si falla la verificación, no obedecer» (FAIL-CLOSED,
 *   guardado en localStorage): entonces un fallo cuenta como rechazo.
 */
import { MODELO_HUELLA, type ExtractorHuella, type Huella, type ResultadoVerificacion } from './tipos'
import { coseno, decidir, prepararAudio } from './matematicas'

export interface AjustesVerificacion {
  enabled: boolean
  threshold: number
}

export interface DepsVerificador {
  extractor(): ExtractorHuella
  huella(): Huella | null
  noObedecerSiFalla(): boolean
  ahora?(): number
  /** espera máxima (carga del modelo incluida) antes de darlo por fallido */
  esperaMaxMs?: number
  /** voz mínima para que la comprobación tenga sentido */
  minVozMs?: number
  avisar?(mensaje: string): void
}

/** Rechaza si la promesa no termina a tiempo. */
export function conTiempo<T>(p: Promise<T>, ms: number, mensaje: string): Promise<T> {
  return new Promise<T>((ok, mal) => {
    const t = setTimeout(() => mal(new Error(mensaje)), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        ok(v)
      },
      (e) => {
        clearTimeout(t)
        mal(e)
      }
    )
  })
}

export class VerificadorHablante {
  /** última decisión (para la histéresis) */
  ultima: { aceptada: boolean; ts: number } | null = null

  constructor(private readonly deps: DepsVerificador) {}

  private ahora(): number {
    return this.deps.ahora?.() ?? Date.now()
  }

  /** Nunca lanza: devuelve 'omitida', 'verificada' o 'fallo'. */
  async verificar(audio: Float32Array, ajustes: AjustesVerificacion): Promise<ResultadoVerificacion> {
    if (!ajustes.enabled) return { tipo: 'omitida' }
    const huella = this.deps.huella()
    if (!huella) return { tipo: 'omitida' }
    try {
      if (huella.modelo !== MODELO_HUELLA) throw new Error('la huella se registró con otro modelo; vuelve a registrarla')
      const { audio: preparado, vozMs } = prepararAudio(audio)
      if (vozMs < (this.deps.minVozMs ?? 250)) throw new Error('la frase es demasiado corta para reconocer la voz')
      const vector = await conTiempo(this.deps.extractor().extraer(preparado), this.deps.esperaMaxMs ?? 8000, 'el modelo tardó demasiado')
      const similitud = coseno(vector, huella.media)
      const ts = this.ahora()
      const d = decidir(similitud, ajustes.threshold, this.ultima, ts)
      this.ultima = { aceptada: d.aceptada, ts }
      return { tipo: 'verificada', similitud, aceptada: d.aceptada, umbralEfectivo: d.umbralEfectivo, ts }
    } catch (e) {
      const motivo = (e as Error)?.message || String(e)
      const cerrada = this.deps.noObedecerSiFalla()
      const aviso = `[zenpas/huella] No se pudo comprobar la voz (${motivo}). ${
        cerrada ? 'Se ignora la orden («Si falla la verificación, no obedecer»).' : 'Se deja pasar (fail-open).'
      }`
      ;(this.deps.avisar ?? console.warn)(aviso)
      return { tipo: 'fallo', motivo, aceptada: !cerrada, ts: this.ahora() }
    }
  }
}
