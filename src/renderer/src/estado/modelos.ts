import type { LocalModelCatalogEntry } from '@shared/types'

/** Elige el mejor modelo que cabe holgadamente en la RAM del equipo. */
export function modeloRecomendado(catalogo: LocalModelCatalogEntry[], ramGB: number | undefined): LocalModelCatalogEntry | undefined {
  if (!catalogo.length) return undefined
  const ram = ramGB ?? 8
  const caben = catalogo.filter((c) => c.minRamGB <= ram)
  if (!caben.length) return [...catalogo].sort((a, b) => a.minRamGB - b.minRamGB)[0]
  const recomendados = caben.filter((c) => c.recommended)
  const pool = recomendados.length ? recomendados : caben
  return pool.sort((a, b) => b.minRamGB - a.minRamGB)[0]
}

/** Modelos instalados que no corresponden a ninguna entrada del catálogo (.gguf puestos a mano). */
export function modelosFueraDelCatalogo<T extends { id: string }>(catalogo: readonly { id: string }[], instalados: readonly T[]): T[] {
  const ids = new Set(catalogo.map((c) => c.id))
  return instalados.filter((m) => !ids.has(m.id))
}
