/**
 * Lógica pura del reconocimiento del hablante: vectores, consistencia del registro, decisión
 * con umbral e histéresis y preparación del audio. Sin DOM ni modelos: todo se prueba en Node.
 */
import { TRAMA_MS, aDecibelios, rmsDe } from '../vad'

export const FRECUENCIA_HUELLA = 16000

type Vector = ArrayLike<number>

/* ───────────── vectores ───────────── */

export function norma(v: Vector): number {
  let s = 0
  for (let i = 0; i < v.length; i++) s += v[i]! * v[i]!
  return Math.sqrt(s)
}

/** Similitud coseno (-1..1). Vectores vacíos, de distinto tamaño o nulos → 0. */
export function coseno(a: Vector, b: Vector): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let p = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    p += x * y
    na += x * x
    nb += y * y
  }
  if (na === 0 || nb === 0) return 0
  return Math.max(-1, Math.min(1, p / Math.sqrt(na * nb)))
}

/** Copia normalizada a longitud 1 (L2). Un vector nulo se devuelve tal cual. */
export function normalizarL2(v: Vector): Float32Array {
  const n = norma(v)
  const r = new Float32Array(v.length)
  for (let i = 0; i < v.length; i++) r[i] = n > 0 ? v[i]! / n : v[i]!
  return r
}

/** Media de los vectores normalizados, normalizada a su vez (centroide en la esfera). */
export function mediaNormalizada(vectores: readonly Vector[]): Float32Array {
  if (!vectores.length) throw new Error('No hay vectores para promediar.')
  const dim = vectores[0]!.length
  const suma = new Float32Array(dim)
  for (const v of vectores) {
    if (v.length !== dim) throw new Error('Los vectores tienen tamaños distintos.')
    const u = normalizarL2(v)
    for (let i = 0; i < dim; i++) suma[i]! += u[i]!
  }
  return normalizarL2(suma)
}

/* ───────────── consistencia del registro ───────────── */

export interface AnalisisConsistencia {
  /** similitud de cada frase con la media de las demás (leave-one-out) */
  similitudes: number[]
  /** media de `similitudes` */
  consistencia: number
  /** índices de las frases que no se parecen a las demás */
  atipicos: number[]
}

export interface OpcionesConsistencia {
  /** por debajo de esto una frase es atípica sí o sí */
  minimo?: number
  /** una frase es atípica si queda esta distancia por debajo de la mediana del resto */
  margen?: number
}

const mediana = (xs: readonly number[]): number => {
  const o = [...xs].sort((a, b) => a - b)
  const m = Math.floor(o.length / 2)
  return o.length % 2 ? o[m]! : (o[m - 1]! + o[m]!) / 2
}

/**
 * Compara cada frase con la media de las otras. Una frase grabada con un golpe, otra persona
 * hablando o casi en silencio queda claramente por debajo y se pide repetirla.
 * Valores por defecto pensados para WavLM-SV: misma persona ≈ 0,85–0,97; distinta ≈ 0,4–0,8.
 */
export function analizarConsistencia(vectores: readonly Vector[], opciones: OpcionesConsistencia = {}): AnalisisConsistencia {
  const minimo = opciones.minimo ?? 0.6
  const margen = opciones.margen ?? 0.12
  const n = vectores.length
  if (n < 2) return { similitudes: vectores.map(() => 1), consistencia: n ? 1 : 0, atipicos: [] }
  const unitarios = vectores.map(normalizarL2)
  const similitudes = unitarios.map((v, i) => coseno(v, mediaNormalizada(unitarios.filter((_, j) => j !== i))))
  const consistencia = similitudes.reduce((a, b) => a + b, 0) / n
  const atipicos: number[] = []
  similitudes.forEach((s, i) => {
    const resto = similitudes.filter((_, j) => j !== i)
    if (s < minimo || s < mediana(resto) - margen) atipicos.push(i)
  })
  // si "todas" son atípicas no hay referencia fiable: se señala solo la peor
  if (atipicos.length === n) {
    const peor = similitudes.indexOf(Math.min(...similitudes))
    return { similitudes, consistencia, atipicos: [peor] }
  }
  return { similitudes, consistencia, atipicos }
}

/* ───────────── decisión ───────────── */

export const UMBRAL_MIN = 0.5
export const UMBRAL_MAX = 0.9
/** margen de histéresis: tras aceptarte hace poco, se exige un poco menos */
export const HISTERESIS = 0.04
/** cuánto dura el «te acabo de reconocer» */
export const VENTANA_HISTERESIS_MS = 90_000

export const limitarUmbral = (u: number): number => Math.min(UMBRAL_MAX, Math.max(UMBRAL_MIN, Number.isFinite(u) ? u : 0.7))

export interface DecisionHablante {
  aceptada: boolean
  umbralEfectivo: number
}

/**
 * Acepta si la similitud alcanza el umbral. Histéresis: si la última verificación fue aceptada
 * hace menos de `ventanaMs`, el umbral baja `histeresis` (una conversación seguida no se corta
 * por una frase dicha de lado o con la boca llena); tras un rechazo se exige el umbral completo.
 */
export function decidir(
  similitud: number,
  umbral: number,
  previa?: { aceptada: boolean; ts: number } | null,
  ahora = Date.now(),
  opciones: { histeresis?: number; ventanaMs?: number } = {}
): DecisionHablante {
  const base = limitarUmbral(umbral)
  const h = opciones.histeresis ?? HISTERESIS
  const ventana = opciones.ventanaMs ?? VENTANA_HISTERESIS_MS
  const reciente = previa && previa.aceptada && ahora - previa.ts >= 0 && ahora - previa.ts < ventana
  const umbralEfectivo = reciente ? base - h : base
  return { aceptada: Number.isFinite(similitud) && similitud >= umbralEfectivo, umbralEfectivo }
}

/** Similitud → porcentaje entero 0..100 para la interfaz. */
export const porcentaje = (s: number): number => Math.round(Math.max(0, Math.min(1, s)) * 100)

/* ───────────── audio ───────────── */

/** Mezcla varios canales en uno. */
export function aMono(canales: readonly Float32Array[]): Float32Array {
  if (canales.length === 1) return canales[0]!
  const n = Math.min(...canales.map((c) => c.length))
  const r = new Float32Array(n)
  for (const c of canales) for (let i = 0; i < n; i++) r[i]! += c[i]! / canales.length
  return r
}

/** Remuestreo lineal (suficiente para voz; la extracción del modelo usa 16 kHz). */
export function remuestrear(audio: Float32Array, de: number, a = FRECUENCIA_HUELLA): Float32Array {
  if (de === a || audio.length === 0) return audio
  const n = Math.max(1, Math.round((audio.length * a) / de))
  const r = new Float32Array(n)
  const paso = de / a
  for (let i = 0; i < n; i++) {
    const x = i * paso
    const k = Math.floor(x)
    const f = x - k
    const y0 = audio[Math.min(k, audio.length - 1)]!
    const y1 = audio[Math.min(k + 1, audio.length - 1)]!
    r[i] = y0 + (y1 - y0) * f
  }
  return r
}

export interface OpcionesRecorte {
  frecuencia?: number
  /** una trama es voz si está a menos de estos dB del máximo del audio */
  rangoDb?: number
  /** y además por encima de este nivel absoluto */
  pisoDb?: number
  /** pausas internas más largas que esto se acortan a esto */
  maxPausaMs?: number
  /** silencio que se deja antes y después de la voz */
  colchonMs?: number
}

/**
 * Quita los silencios del principio y del final y acorta las pausas largas, con las mismas
 * medidas por trama de 20 ms que el VAD (rmsDe/aDecibelios). Así el vector describe la voz y
 * no el ruido de la habitación. Devuelve también la duración de voz efectiva.
 */
export function recortarSilencios(audio: Float32Array, opciones: OpcionesRecorte = {}): { audio: Float32Array; vozMs: number } {
  const fs = opciones.frecuencia ?? FRECUENCIA_HUELLA
  const tam = Math.round((fs * TRAMA_MS) / 1000)
  const nTramas = Math.floor(audio.length / tam)
  if (nTramas === 0) return { audio, vozMs: 0 }
  const db: number[] = []
  for (let k = 0; k < nTramas; k++) db.push(aDecibelios(rmsDe(audio, k * tam, (k + 1) * tam)))
  const maximo = Math.max(...db)
  const umbral = Math.max(maximo - (opciones.rangoDb ?? 30), opciones.pisoDb ?? -55)
  const voz = db.map((d) => d >= umbral)
  const primera = voz.indexOf(true)
  if (primera < 0) return { audio: new Float32Array(0), vozMs: 0 }
  const ultima = voz.lastIndexOf(true)
  const colchon = Math.round((opciones.colchonMs ?? 100) / TRAMA_MS)
  const maxPausa = Math.max(1, Math.round((opciones.maxPausaMs ?? 300) / TRAMA_MS))
  const desde = Math.max(0, primera - colchon)
  const hasta = Math.min(nTramas - 1, ultima + colchon)
  const elegidas: number[] = []
  let pausa = 0
  for (let k = desde; k <= hasta; k++) {
    if (voz[k] || k < primera || k > ultima) {
      pausa = 0
      elegidas.push(k)
    } else if (++pausa <= maxPausa) elegidas.push(k)
  }
  const r = new Float32Array(elegidas.length * tam)
  elegidas.forEach((k, i) => r.set(audio.subarray(k * tam, (k + 1) * tam), i * tam))
  return { audio: r, vozMs: voz.filter(Boolean).length * TRAMA_MS }
}

/** Ajusta el volumen a un RMS objetivo sin pasar de un pico de 0,99 ni amplificar más de `maxGanancia`. */
export function normalizarNivel(audio: Float32Array, objetivoRms = 0.08, maxGanancia = 30): Float32Array {
  const rms = rmsDe(audio)
  if (rms <= 0) return audio
  let pico = 0
  for (let i = 0; i < audio.length; i++) pico = Math.max(pico, Math.abs(audio[i]!))
  const g = Math.min(objetivoRms / rms, maxGanancia, pico > 0 ? 0.99 / pico : maxGanancia)
  const r = new Float32Array(audio.length)
  for (let i = 0; i < audio.length; i++) r[i] = audio[i]! * g
  return r
}

/** Audio listo para el modelo: mono, 16 kHz, sin silencios y con nivel normalizado. */
export function prepararAudio(
  entrada: Float32Array | readonly Float32Array[],
  frecuencia = FRECUENCIA_HUELLA,
  opciones: Omit<OpcionesRecorte, 'frecuencia'> = {}
): { audio: Float32Array; vozMs: number } {
  const mono = entrada instanceof Float32Array ? entrada : aMono(entrada)
  const a16 = remuestrear(mono, frecuencia, FRECUENCIA_HUELLA)
  const { audio, vozMs } = recortarSilencios(a16, { ...opciones, frecuencia: FRECUENCIA_HUELLA })
  return { audio: normalizarNivel(audio), vozMs }
}

/** Une dos fragmentos con una pausa corta entre ellos. */
export function unirAudios(a: Float32Array, b: Float32Array, pausaMs = 120, frecuencia = FRECUENCIA_HUELLA): Float32Array {
  const pausa = Math.round((pausaMs * frecuencia) / 1000)
  const r = new Float32Array(a.length + pausa + b.length)
  r.set(a, 0)
  r.set(b, a.length + pausa)
  return r
}

/** Duración mínima de voz para verificar con fiabilidad. */
export const MIN_VOZ_VERIFICACION_MS = 1000

/**
 * Elige el audio que se verifica: el comando solo, o —si dura menos de 1 s («sí», «para») y hay
 * audio reciente de la palabra de activación— la activación + el comando juntos.
 */
export function audioParaVerificar(
  comando: Float32Array,
  activacion: Float32Array | null | undefined,
  frecuencia = FRECUENCIA_HUELLA,
  minimoMs = MIN_VOZ_VERIFICACION_MS
): { audio: Float32Array; unido: boolean } {
  const durMs = (comando.length / frecuencia) * 1000
  if (durMs >= minimoMs || !activacion?.length) return { audio: comando, unido: false }
  return { audio: unirAudios(activacion, comando, 120, frecuencia), unido: true }
}
