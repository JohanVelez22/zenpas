/**
 * Utilidades de persistencia JSON sin dependencias de Electron (para poder probarlas sin la app).
 * La escritura es atómica: se escribe en un temporal y se renombra, así un apagón a mitad de guardado
 * nunca deja un JSON corrupto. En Windows el renombrado puede fallar un instante si el antivirus
 * o el indexador tienen el archivo abierto, por eso se reintenta.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

let contador = 0

export function escribirJsonAtomico(archivo: string, datos: unknown): void {
  mkdirSync(dirname(archivo), { recursive: true })
  const tmp = `${archivo}.${process.pid}.${++contador}.tmp`
  writeFileSync(tmp, JSON.stringify(datos, null, 2), 'utf8')
  let ultimoError: unknown
  for (let intento = 0; intento < 5; intento++) {
    try {
      renameSync(tmp, archivo)
      return
    } catch (e) {
      ultimoError = e
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break
      // espera activa muy corta (síncrona): solo ocurre en carreras raras con el antivirus
      const hasta = Date.now() + 25 * (intento + 1)
      while (Date.now() < hasta) {
        /* esperar */
      }
    }
  }
  try {
    rmSync(tmp, { force: true })
  } catch {
    /* sin importancia */
  }
  throw ultimoError
}

/** Lee un JSON; si no existe o está corrupto devuelve el valor por defecto (y aparta el corrupto). */
export function leerJson<T>(archivo: string, porDefecto: T): T {
  try {
    if (!existsSync(archivo)) return porDefecto
    return JSON.parse(readFileSync(archivo, 'utf8')) as T
  } catch (e) {
    try {
      renameSync(archivo, `${archivo}.corrupto-${Date.now()}`)
      console.warn(`[zenpas] archivo dañado apartado: ${archivo}`, e)
    } catch {
      /* sin importancia */
    }
    return porDefecto
  }
}

/** Ejecuta `fn` como mucho una vez cada `ms` milisegundos (agrupa escrituras seguidas). */
export function crearDebounce(fn: () => void, ms: number): { programar(): void; ejecutarYa(): void; cancelar(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const ejecutarYa = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    fn()
  }
  return {
    programar() {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        try {
          fn()
        } catch (e) {
          console.error('[zenpas] error guardando datos', e)
        }
      }, ms)
      // no mantener vivo el proceso solo por una escritura pendiente
      timer.unref?.()
    },
    ejecutarYa,
    cancelar() {
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
}
