import { rmSync } from 'node:fs'
/** Utilidades compartidas por las pruebas de herramientas (sin Electron ni red). */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Settings } from '@shared/types'
import { mergeSettings } from '@shared/defaults'
import type { SettingsStore } from '../../../src/main/contratos'
import type { Entorno } from '../../../src/main/herramientas/tipos'
import type { Ejecutor } from '../../../src/main/herramientas/powershell'

export function carpetaTemporal(prefijo = 'zenpas-test-'): string {
  return mkdtempSync(join(tmpdir(), prefijo))
}

export function ajustesFalsos(dataDir: string, inicial: Partial<Settings> = {}): SettingsStore & { secretos: Map<string, string> } {
  let s = mergeSettings(inicial)
  const oyentes = new Set<(s: Settings) => void>()
  const secretos = new Map<string, string>()
  return {
    dataDir,
    secretos,
    get: () => s,
    update(patch) {
      s = mergeSettings({ ...s, ...patch })
      for (const o of oyentes) o(s)
      return s
    },
    getProvider: (id) => s.providers.find((p) => p.id === id),
    getApiKey: () => null,
    setApiKey: () => undefined,
    clearApiKey: () => undefined,
    getSecret: (n) => secretos.get(n) ?? null,
    setSecret: (n, v) => void secretos.set(n, v),
    onChange(cb) {
      oyentes.add(cb)
      return () => oyentes.delete(cb)
    }
  }
}

export function entornoFalso(dataDir: string, cambios: Partial<Entorno> = {}): Entorno & { papelera: string[]; llamadas: { archivo: string; args: string[] }[]; externos: string[]; notificaciones: string[] } {
  const llamadas: { archivo: string; args: string[] }[] = []
  const externos: string[] = []
  const notificaciones: string[] = []
  const ejecutor: Ejecutor = async (archivo, args) => {
    llamadas.push({ archivo, args })
    return { stdout: '', stderr: '', code: 0 }
  }
  let portapapeles = ''
  const papelera: string[] = []
  return {
    plataforma: 'linux',
    ejecutor,
    fetch: (async () => {
      throw new Error('sin red en las pruebas')
    }) as unknown as typeof fetch,
    ahora: () => Date.now(),
    rutas: {
      inicio: dataDir,
      documentos: join(dataDir, 'Documentos'),
      descargas: join(dataDir, 'Descargas'),
      escritorio: join(dataDir, 'Escritorio'),
      imagenes: join(dataDir, 'Imagenes'),
      musica: join(dataDir, 'Musica'),
      videos: join(dataDir, 'Videos')
    },
    carpetaEjemplosPlugins: () => null,
    electron: {
      abrirExterno: async (u) => void externos.push(u),
      abrirRuta: async () => '',
      leerPortapapeles: async () => portapapeles,
      escribirPortapapeles: async (t) => void (portapapeles = t),
      notificar: (t, c) => void notificaciones.push(`${t}: ${c}`),
      capturarPantalla: async () => Buffer.from('png'),
      aPapelera: async (r) => {
        papelera.push(r)
        rmSync(r, { recursive: true, force: true })
      }
    },
    ...cambios,
    papelera,
    llamadas,
    externos,
    notificaciones
  }
}

export function memoriaFalsa() {
  const items: { id: string; text: string; tags: string[]; createdAt: number; hits: number }[] = []
  return {
    list: () => [...items],
    add: (text: string, tags: string[] = []) => {
      const i = { id: String(items.length + 1), text, tags, createdAt: Date.now(), hits: 0 }
      items.push(i)
      return i
    },
    remove: (id: string) => {
      const k = items.findIndex((i) => i.id === id)
      if (k >= 0) items.splice(k, 1)
    },
    clear: () => void items.splice(0),
    relevant: () => []
  }
}
