/**
 * Almacenamiento persistente de los modelos de voz neural y descarga con progreso.
 *
 * Preferimos OPFS (Origin Private File System): rápido para archivos grandes y sin límite
 * práctico de tamaño por archivo. Si no está disponible (orígenes file:// en algunas
 * versiones, navegadores antiguos), se usa IndexedDB. Ambos funcionan dentro del worker.
 */

export interface Almacen {
  readonly tipo: 'opfs' | 'indexeddb' | 'memoria'
  leer(nombre: string): Promise<ArrayBuffer | null>
  escribir(nombre: string, datos: ArrayBuffer): Promise<void>
  borrar(nombre: string): Promise<void>
  listar(): Promise<string[]>
}

const CARPETA = 'zenpas-voces'

/* ───────────── OPFS ───────────── */

class AlmacenOpfs implements Almacen {
  readonly tipo = 'opfs' as const
  constructor(private readonly dir: FileSystemDirectoryHandle) {}

  async leer(nombre: string): Promise<ArrayBuffer | null> {
    try {
      const archivo = await (await this.dir.getFileHandle(nombre)).getFile()
      return await archivo.arrayBuffer()
    } catch {
      return null
    }
  }

  async escribir(nombre: string, datos: ArrayBuffer): Promise<void> {
    const h = await this.dir.getFileHandle(nombre, { create: true })
    // createWritable escribe en un archivo temporal y lo sustituye al cerrar: no quedan
    // archivos a medias si la aplicación se cierra durante la escritura
    const w = await h.createWritable()
    try {
      await w.write(datos)
      await w.close()
    } catch (e) {
      await w.abort().catch(() => undefined)
      throw e
    }
  }

  async borrar(nombre: string): Promise<void> {
    try {
      await this.dir.removeEntry(nombre)
    } catch (e) {
      if ((e as DOMException)?.name !== 'NotFoundError') throw e
    }
  }

  async listar(): Promise<string[]> {
    const nombres: string[] = []
    const iterable = this.dir as unknown as { keys(): AsyncIterable<string> }
    for await (const n of iterable.keys()) nombres.push(n)
    return nombres
  }
}

/* ───────────── IndexedDB ───────────── */

const promesa = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((ok, mal) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => mal(r.error ?? new Error('Error de IndexedDB'))
  })

class AlmacenIdb implements Almacen {
  readonly tipo = 'indexeddb' as const
  private static readonly ALMACEN = 'archivos'
  constructor(private readonly db: IDBDatabase) {}

  static async abrir(): Promise<AlmacenIdb> {
    const peticion = indexedDB.open(CARPETA, 1)
    peticion.onupgradeneeded = () => peticion.result.createObjectStore(AlmacenIdb.ALMACEN)
    return new AlmacenIdb(await promesa(peticion))
  }

  private tienda(modo: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(AlmacenIdb.ALMACEN, modo).objectStore(AlmacenIdb.ALMACEN)
  }

  async leer(nombre: string): Promise<ArrayBuffer | null> {
    const v = (await promesa(this.tienda('readonly').get(nombre))) as Blob | ArrayBuffer | undefined
    if (!v) return null
    return v instanceof Blob ? v.arrayBuffer() : v
  }

  async escribir(nombre: string, datos: ArrayBuffer): Promise<void> {
    // como Blob: el navegador puede guardarlo fuera de la base de datos
    await promesa(this.tienda('readwrite').put(new Blob([datos]), nombre))
  }

  async borrar(nombre: string): Promise<void> {
    await promesa(this.tienda('readwrite').delete(nombre))
  }

  async listar(): Promise<string[]> {
    return ((await promesa(this.tienda('readonly').getAllKeys())) as IDBValidKey[]).map(String)
  }
}

/* ───────────── memoria (pruebas / último recurso) ───────────── */

export class AlmacenMemoria implements Almacen {
  readonly tipo = 'memoria' as const
  readonly archivos = new Map<string, ArrayBuffer>()
  async leer(nombre: string): Promise<ArrayBuffer | null> {
    return this.archivos.get(nombre) ?? null
  }
  async escribir(nombre: string, datos: ArrayBuffer): Promise<void> {
    this.archivos.set(nombre, datos)
  }
  async borrar(nombre: string): Promise<void> {
    this.archivos.delete(nombre)
  }
  async listar(): Promise<string[]> {
    return [...this.archivos.keys()]
  }
}

/** Abre el mejor almacenamiento persistente disponible. */
export async function abrirAlmacen(): Promise<Almacen> {
  try {
    const storage = navigator.storage as StorageManager | undefined
    if (storage?.getDirectory) {
      const raiz = await storage.getDirectory()
      const dir = await raiz.getDirectoryHandle(CARPETA, { create: true })
      // comprobar que se puede escribir de verdad (createWritable no existe en todos los contextos)
      const prueba = await dir.getFileHandle('.prueba', { create: true })
      if (typeof (prueba as FileSystemFileHandle & { createWritable?: unknown }).createWritable !== 'function')
        throw new Error('OPFS sin escritura')
      await dir.removeEntry('.prueba').catch(() => undefined)
      // evitar que el navegador expulse los modelos cuando falta espacio
      void storage.persist?.().catch(() => false)
      return new AlmacenOpfs(dir)
    }
  } catch {
    /* sin OPFS: probamos IndexedDB */
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      return await AlmacenIdb.abrir()
    } catch {
      /* sin IndexedDB */
    }
  }
  console.warn('[zenpas/voz] Sin almacenamiento persistente: las voces se descargarán en cada sesión.')
  return new AlmacenMemoria()
}

/* ───────────── descarga ───────────── */

export interface OpcionesDescarga {
  /** bytes recibidos y total (estimado si el servidor no envía Content-Length) */
  onProgreso?(recibidos: number, total: number): void
  /** total esperado si el servidor no lo indica */
  bytesAprox?: number
  fetch?: typeof fetch
  signal?: AbortSignal
}

/** Explica un fallo de red de forma comprensible. */
function explicarFallo(url: string, e: unknown): string {
  const host = (() => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  })()
  const m = (e as Error)?.message || String(e)
  if (/Failed to fetch|NetworkError|Load failed|ERR_/i.test(m))
    return `no se pudo conectar con ${host} (sin internet, bloqueado por un proxy/cortafuegos o por la política de seguridad)`
  return `${host}: ${m}`
}

/**
 * Descarga el primer URL que funcione. Lanza un error con el motivo de cada intento si
 * ninguno funciona.
 */
export async function descargar(urls: readonly string[], opciones: OpcionesDescarga = {}): Promise<ArrayBuffer> {
  const f = opciones.fetch ?? fetch
  const fallos: string[] = []
  for (const url of urls) {
    try {
      const res = await f(url, { signal: opciones.signal })
      if (!res.ok) {
        fallos.push(`${new URL(url).host} respondió ${res.status}`)
        continue
      }
      const total = Number(res.headers.get('Content-Length')) || opciones.bytesAprox || 0
      if (!res.body) {
        const datos = await res.arrayBuffer()
        opciones.onProgreso?.(datos.byteLength, datos.byteLength)
        return datos
      }
      const lector = res.body.getReader()
      const trozos: Uint8Array[] = []
      let recibidos = 0
      for (;;) {
        const { done, value } = await lector.read()
        if (done) break
        trozos.push(value)
        recibidos += value.byteLength
        opciones.onProgreso?.(recibidos, Math.max(total, recibidos))
      }
      if (total && Number(res.headers.get('Content-Length')) && recibidos < total)
        throw new Error(`descarga incompleta (${recibidos} de ${total} bytes)`)
      const salida = new Uint8Array(recibidos)
      let pos = 0
      for (const t of trozos) {
        salida.set(t, pos)
        pos += t.byteLength
      }
      opciones.onProgreso?.(recibidos, recibidos)
      return salida.buffer
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') throw e
      fallos.push(explicarFallo(url, e))
    }
  }
  throw new Error([...new Set(fallos)].join('; ') || 'sin direcciones de descarga')
}

/** Combina el progreso de varias descargas simultáneas en un único 0..1. */
export class ProgresoCombinado {
  private partes = new Map<string, { recibidos: number; total: number }>()
  constructor(private readonly onCambio: (p: number) => void) {}

  registrar(clave: string, total: number): void {
    if (!this.partes.has(clave)) this.partes.set(clave, { recibidos: 0, total })
  }

  actualizar(clave: string, recibidos: number, total: number): void {
    this.partes.set(clave, { recibidos, total: Math.max(total, recibidos) })
    this.emitir()
  }

  completar(clave: string): void {
    const p = this.partes.get(clave)
    if (p) this.partes.set(clave, { recibidos: p.total || 1, total: p.total || 1 })
    this.emitir()
  }

  get valor(): number {
    let r = 0
    let t = 0
    for (const p of this.partes.values()) {
      r += p.recibidos
      t += p.total
    }
    return t > 0 ? Math.min(1, r / t) : 0
  }

  private emitir(): void {
    this.onCambio(this.valor)
  }
}
