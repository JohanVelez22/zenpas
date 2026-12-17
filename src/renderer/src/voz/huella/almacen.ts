/**
 * Dónde vive la huella vocal: IndexedDB de este equipo (base «zenpas-huella»). No se guarda en
 * los ajustes (que se sincronizan/exportan) ni sale nunca del ordenador.
 *
 * La opción «Si falla la verificación, no obedecer» es una preferencia local pequeña: localStorage.
 */
import type { Huella } from './tipos'

export interface AlmacenHuella {
  leer(): Promise<Huella | null>
  guardar(h: Huella): Promise<void>
  borrar(): Promise<void>
}

const BASE = 'zenpas-huella'
const TIENDA = 'huellas'
const CLAVE = 'principal'
const CLAVE_FALLA_CERRADA = 'zenpas.huella.noObedecerSiFalla'

/** Comprueba la forma de lo leído: un registro corrupto se trata como «sin huella». */
export function esHuellaValida(x: unknown): x is Huella {
  const h = x as Huella
  return (
    !!h &&
    h.version === 1 &&
    typeof h.modelo === 'string' &&
    Array.isArray(h.media) &&
    h.media.length > 0 &&
    h.media.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    Array.isArray(h.muestras) &&
    h.muestras.every((m) => Array.isArray(m) && m.length === h.media.length)
  )
}

const promesa = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((ok, mal) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => mal(r.error ?? new Error('Error de IndexedDB'))
  })

export class AlmacenHuellaIdb implements AlmacenHuella {
  private db: Promise<IDBDatabase> | null = null

  private abrir(): Promise<IDBDatabase> {
    if (!this.db) {
      const p = indexedDB.open(BASE, 1)
      p.onupgradeneeded = () => p.result.createObjectStore(TIENDA)
      this.db = promesa(p).catch((e) => {
        this.db = null
        throw e
      })
    }
    return this.db
  }

  private async tienda(modo: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.abrir()).transaction(TIENDA, modo).objectStore(TIENDA)
  }

  async leer(): Promise<Huella | null> {
    const v = await promesa((await this.tienda('readonly')).get(CLAVE))
    return esHuellaValida(v) ? v : null
  }

  async guardar(h: Huella): Promise<void> {
    await promesa((await this.tienda('readwrite')).put(h, CLAVE))
  }

  async borrar(): Promise<void> {
    await promesa((await this.tienda('readwrite')).delete(CLAVE))
  }
}

/** Para pruebas, o si IndexedDB no existe (la huella dura lo que la sesión). */
export class AlmacenHuellaMemoria implements AlmacenHuella {
  huella: Huella | null = null
  async leer(): Promise<Huella | null> {
    return this.huella ? structuredClone(this.huella) : null
  }
  async guardar(h: Huella): Promise<void> {
    this.huella = structuredClone(h)
  }
  async borrar(): Promise<void> {
    this.huella = null
  }
}

export function crearAlmacenHuella(): AlmacenHuella {
  if (typeof indexedDB !== 'undefined') return new AlmacenHuellaIdb()
  console.warn('[zenpas/huella] Sin IndexedDB: la huella no se conservará al cerrar.')
  return new AlmacenHuellaMemoria()
}

/* ───────────── preferencia fail-closed ───────────── */

let fallaCerradaMemoria = false

export function leerNoObedecerSiFalla(): boolean {
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(CLAVE_FALLA_CERRADA) === '1'
  } catch {
    /* sin almacenamiento */
  }
  return fallaCerradaMemoria
}

export function guardarNoObedecerSiFalla(valor: boolean): void {
  fallaCerradaMemoria = valor
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CLAVE_FALLA_CERRADA, valor ? '1' : '0')
  } catch {
    /* sin almacenamiento */
  }
}
