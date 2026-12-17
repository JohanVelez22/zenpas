/**
 * Actualizaciones automáticas con electron-updater desde GitHub Releases.
 * Solo funciona en la app instalada (no en desarrollo). Descarga en segundo plano
 * y se instala al cerrar Zenpas o cuando el usuario pulsa «Reiniciar y actualizar».
 */
import { app } from 'electron'
import type { UpdateStatus } from '@shared/types'

export interface Actualizador {
  estado(): UpdateStatus
  buscar(): Promise<UpdateStatus>
  instalar(): void
  iniciar(automatico: boolean): void
}

export function crearActualizador(emitir: (s: UpdateStatus) => void, log: (nivel: 'info' | 'aviso' | 'error', msg: string) => void): Actualizador {
  let estado: UpdateStatus = { state: 'inactivo' }
  let updater: typeof import('electron-updater').autoUpdater | null = null
  const fijar = (s: UpdateStatus): UpdateStatus => {
    estado = s
    emitir(s)
    return s
  }

  const cargar = async (): Promise<typeof import('electron-updater').autoUpdater | null> => {
    if (updater) return updater
    if (!app.isPackaged) return null
    // electron-updater es CommonJS: según cómo se empaquete, autoUpdater llega directo o bajo `default`
    const mod = (await import('electron-updater')) as typeof import('electron-updater') & { default?: typeof import('electron-updater') }
    const u = mod.autoUpdater ?? mod.default?.autoUpdater
    if (!u) {
      log('error', 'Actualizaciones: no se pudo cargar electron-updater')
      return null
    }
    // el logger por defecto de electron-updater es la consola: un 404 salía como ERROR con todas las
    // cabeceras y cookies de GitHub. Los errores ya se anotan (resumidos) en el evento 'error'.
    u.logger = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined }
    u.autoDownload = true
    u.autoInstallOnAppQuit = true
    u.on('checking-for-update', () => fijar({ state: 'buscando' }))
    u.on('update-not-available', (i) => fijar({ state: 'sin-novedades', version: i.version }))
    u.on('update-available', (i) => {
      log('info', `Actualización disponible: ${i.version}`)
      fijar({ state: 'disponible', version: i.version, notes: typeof i.releaseNotes === 'string' ? i.releaseNotes : undefined })
    })
    u.on('download-progress', (p) => fijar({ state: 'descargando', percent: Math.round(p.percent) }))
    u.on('update-downloaded', (i) => {
      log('info', `Actualización ${i.version} descargada`)
      fijar({ state: 'lista', version: i.version })
    })
    u.on('error', (e) => {
      // 404 en releases.atom: el repositorio es privado o aún no tiene versiones publicadas. No es un fallo
      // de Zenpas: se anota como aviso (sin el rojo de «Error» en el registro)
      const msg = String(e?.message ?? e)
      const sinVersiones = /\b404\b|No published versions/i.test(msg)
      log(sinVersiones ? 'aviso' : 'error', sinVersiones ? 'Actualizaciones: todavía no hay versiones publicadas en zenpas-releases.' : `Actualizaciones: ${msg}`)
      // sin versiones publicadas no es un error: simplemente no hay nada nuevo
      fijar(sinVersiones ? { state: 'sin-novedades', version: app.getVersion() } : { state: 'error', message: mensajeAmigable(e) })
    })
    updater = u
    return u
  }

  return {
    estado: () => estado,
    async buscar() {
      let u: Awaited<ReturnType<typeof cargar>>
      try {
        u = await cargar()
      } catch (e) {
        log('error', `Actualizaciones: ${(e as Error)?.message ?? e}`)
        return fijar({ state: 'error', message: mensajeAmigable(e) })
      }
      if (!u) return fijar({ state: 'sin-novedades', version: app.getVersion() })
      try {
        await u.checkForUpdates()
      } catch (e) {
        if (/\b404\b|No published versions/i.test(String((e as Error)?.message ?? e))) return fijar({ state: 'sin-novedades', version: app.getVersion() })
        return fijar({ state: 'error', message: mensajeAmigable(e) })
      }
      return estado
    },
    instalar() {
      if (updater && estado.state === 'lista') updater.quitAndInstall(false, true)
    },
    iniciar(automatico) {
      if (!automatico || !app.isPackaged) return
      // primera búsqueda a los 20 s y luego cada 6 horas
      setTimeout(() => void this.buscar(), 20_000)
      setInterval(() => void this.buscar(), 6 * 3600_000).unref?.()
    }
  }
}

export function mensajeAmigable(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/404|Not Found|No published versions/i.test(m)) return 'Todavía no hay versiones publicadas en el repositorio de instaladores.'
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::/i.test(m)) return 'Sin conexión para buscar actualizaciones.'
  return `No se pudo comprobar si hay actualizaciones: ${m.slice(0, 200)}`
}
