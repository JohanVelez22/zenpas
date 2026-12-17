/** El atenuador de música en marcha (sin importar CoreAudio: lo usan las órdenes de volumen). */
export interface EsperaAtenuador {
  listo(): Promise<void>
}

let actual: EsperaAtenuador | null = null
export function establecerAtenuador(a: EsperaAtenuador | null): void {
  actual = a
}
/** las órdenes de volumen esperan a que se haya devuelto la música antes de leer el volumen */
export function esperarAtenuador(): Promise<void> {
  return actual?.listo() ?? Promise.resolve()
}
