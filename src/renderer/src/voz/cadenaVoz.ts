/**
 * Reproducción en cadena: mientras suena un trozo se sintetiza el siguiente, de modo que
 * la voz empieza en cuanto está lista la primera oración y no hay huecos entre trozos.
 * Independiente del motor (se prueba con un sintetizador falso).
 */

export interface OpcionesCadena<A> {
  sintetizar(texto: string, indice: number): Promise<A>
  /** reproduce y resuelve al terminar de sonar */
  reproducir(audio: A, indice: number): Promise<void>
  /** false cuando se ha cancelado (callar o nueva frase) */
  vigente(): boolean
  /** trozos sintetizados por delante del que suena (1 = el siguiente) */
  adelanto?: number
}

/**
 * Sintetiza y reproduce los trozos en orden con síntesis anticipada.
 * Devuelve el número de trozos reproducidos. Si falla la síntesis de un trozo, lanza el
 * error con la propiedad `indice` para poder continuar con otro motor desde ese punto.
 */
export async function reproducirEnCadena<A>(trozos: readonly string[], o: OpcionesCadena<A>): Promise<number> {
  const adelanto = Math.max(0, o.adelanto ?? 1)
  const pedidos = new Map<number, Promise<A>>()
  const pedir = (i: number): void => {
    if (i >= trozos.length || pedidos.has(i) || !o.vigente()) return
    const p = o.sintetizar(trozos[i]!, i)
    // evitar «unhandled rejection» si se cancela antes de usarlo
    p.catch(() => undefined)
    pedidos.set(i, p)
  }
  let reproducidos = 0
  for (let i = 0; i < trozos.length; i++) {
    if (!o.vigente()) break
    pedir(i)
    let audio: A
    try {
      audio = await pedidos.get(i)!
    } catch (e) {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { indice: i })
    }
    pedidos.delete(i)
    if (!o.vigente()) break
    // en cuanto este trozo está listo, empezar a preparar los siguientes
    for (let k = 1; k <= adelanto; k++) pedir(i + k)
    await o.reproducir(audio, i)
    reproducidos++
  }
  return reproducidos
}

/**
 * Prepara el PCM de Piper para sonar natural: recorta silencios largos en los extremos
 * (deja un margen corto), aplica fundidos de 6 ms para evitar chasquidos y corrige el
 * volumen solo si el modelo sale muy bajo o satura.
 */
export function pulirPcm(pcm: Float32Array, frecuencia: number): Float32Array<ArrayBuffer> {
  if (pcm.length === 0) return new Float32Array(0)
  const umbral = 0.004
  const margen = Math.round(frecuencia * 0.04)
  let ini = 0
  while (ini < pcm.length && Math.abs(pcm[ini]!) < umbral) ini++
  let fin = pcm.length - 1
  while (fin > ini && Math.abs(pcm[fin]!) < umbral) fin--
  if (ini >= pcm.length) return new Float32Array(0)
  ini = Math.max(0, ini - margen)
  fin = Math.min(pcm.length - 1, fin + margen * 3) // la cola deja respirar entre oraciones
  const salida = new Float32Array(fin - ini + 1)
  salida.set(pcm.subarray(ini, fin + 1))

  let pico = 0
  for (const v of salida) pico = Math.max(pico, Math.abs(v))
  // solo se corrige lo anómalo (para que todas las oraciones suenen con el mismo volumen):
  // se baja si satura y se sube (como mucho ×2) si sale muy flojo
  const ganancia = pico > 0.95 ? 0.95 / pico : pico > 0 && pico < 0.3 ? Math.min(2, 0.45 / pico) : 1
  const fundido = Math.min(Math.round(frecuencia * 0.006), Math.floor(salida.length / 2))
  for (let i = 0; i < salida.length; i++) {
    let g = ganancia
    if (i < fundido) g *= i / fundido
    else if (i >= salida.length - fundido) g *= (salida.length - 1 - i) / fundido
    salida[i] = salida[i]! * g
  }
  return salida
}
