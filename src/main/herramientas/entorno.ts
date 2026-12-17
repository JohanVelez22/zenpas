/** Entorno real (Electron + sistema operativo) para las herramientas. */
import { app, clipboard, desktopCapturer, Notification, screen, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { rutasPorDefecto } from './integradas/sistema'
import { ejecutorReal } from './powershell'
import type { Entorno } from './tipos'

function ruta(nombre: Parameters<typeof app.getPath>[0], porDefecto: string): string {
  try {
    return app.getPath(nombre)
  } catch {
    return porDefecto
  }
}

/** Busca la carpeta de plugins de ejemplo incluida con la app (desarrollo o instalada). */
export function carpetaEjemplosPlugins(): string | null {
  return carpetaRecursos('plugins')
}

/** Plugins opcionales del catálogo «Explorar» (no se instalan solos). */
export function carpetaCatalogoPlugins(): string | null {
  return carpetaRecursos('catalogo-plugins')
}

function carpetaRecursos(nombre: string): string | null {
  const candidatos: string[] = []
  try {
    candidatos.push(join(app.getAppPath(), 'resources', nombre))
  } catch {
    /* app no disponible */
  }
  if (typeof process.resourcesPath === 'string') candidatos.push(join(process.resourcesPath, nombre), join(process.resourcesPath, 'resources', nombre))
  candidatos.push(join(process.cwd(), 'resources', nombre))
  for (const c of candidatos) {
    try {
      if (existsSync(join(c))) return c
    } catch {
      /* siguiente */
    }
  }
  return null
}

export function crearEntornoReal(): Entorno {
  const d = rutasPorDefecto()
  return {
    plataforma: process.platform,
    ejecutor: ejecutorReal,
    fetch: (...a) => fetch(...a),
    ahora: Date.now,
    rutas: {
      inicio: ruta('home', d.inicio),
      documentos: ruta('documents', d.documentos),
      descargas: ruta('downloads', d.descargas),
      escritorio: ruta('desktop', d.escritorio),
      imagenes: ruta('pictures', d.imagenes),
      musica: ruta('music', d.musica),
      videos: ruta('videos', d.videos)
    },
    carpetaEjemplosPlugins,
    carpetaCatalogoPlugins,
    electron: {
      abrirExterno: (url) => shell.openExternal(url),
      abrirRuta: (p) => shell.openPath(p),
      aPapelera: (p) => shell.trashItem(p),
      leerPortapapeles: () => clipboard.readText(),
      escribirPortapapeles: (t) => clipboard.writeText(t),
      notificar(titulo, cuerpo) {
        if (!Notification.isSupported()) return
        new Notification({ title: titulo, body: cuerpo, silent: false }).show()
      },
      async capturarPantalla() {
        const pantalla = screen.getPrimaryDisplay()
        const { width, height } = pantalla.size
        const escala = pantalla.scaleFactor || 1
        const fuentes = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: Math.round(width * escala), height: Math.round(height * escala) }
        })
        const principal = fuentes.find((f) => f.display_id === String(pantalla.id)) ?? fuentes[0]
        return principal ? principal.thumbnail.toPNG() : Buffer.alloc(0)
      }
    }
  }
}
