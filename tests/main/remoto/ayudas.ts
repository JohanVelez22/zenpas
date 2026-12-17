import { request } from 'node:https'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SettingsStore } from '../../../src/main/contratos'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { Settings } from '@shared/types'

export function crearAjustes(remote: Partial<Settings['remote']> = {}, secretos: Record<string, string> = {}): SettingsStore & { secretos: Record<string, string> } {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-remoto-'))
  let s: Settings = { ...DEFAULT_SETTINGS, remote: { ...DEFAULT_SETTINGS.remote, ...remote } }
  const oyentes = new Set<(s: Settings) => void>()
  return {
    secretos,
    get: () => s,
    update(p) {
      s = { ...s, ...p }
      for (const o of oyentes) o(s)
      return s
    },
    getProvider: () => undefined,
    getApiKey: () => null,
    setApiKey: () => undefined,
    clearApiKey: () => undefined,
    getSecret: (n) => secretos[n] ?? null,
    setSecret: (n, v) => {
      secretos[n] = v.trim()
    },
    onChange(cb) {
      oyentes.add(cb)
      return () => oyentes.delete(cb)
    },
    dataDir
  }
}

/** certificado autofirmado del servidor bajo prueba: se verifica TLS de verdad contra él */
let caActual: string | undefined
export function usarCa(pem: string): void {
  caActual = pem
}

export interface Respuesta {
  status: number
  headers: Record<string, string | string[] | undefined>
  texto: string
  json: any
}

export function peticion(
  puerto: number,
  metodo: string,
  ruta: string,
  op: { headers?: Record<string, string>; body?: string | Buffer; token?: string } = {}
): Promise<Respuesta> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(op.headers ?? {}) }
    if (op.token) headers['Authorization'] = `Bearer ${op.token}`
    const req = request({ host: '127.0.0.1', port: puerto, method: metodo, path: ruta, headers, ca: caActual, agent: false }, (res) => {
      const trozos: Buffer[] = []
      res.on('data', (c: Buffer) => trozos.push(c))
      res.on('end', () => {
        const texto = Buffer.concat(trozos).toString('utf8')
        let json: unknown = null
        try {
          json = JSON.parse(texto)
        } catch {
          /* no es JSON */
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, texto, json })
      })
    })
    req.on('error', reject)
    if (op.body) req.write(op.body)
    req.end()
  })
}

export const postJson = (puerto: number, ruta: string, cuerpo: unknown, token?: string, extra: Record<string, string> = {}): Promise<Respuesta> =>
  peticion(puerto, 'POST', ruta, { headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(cuerpo), token })

/** abre /api/eventos y acumula los eventos `data:` */
export function abrirEventos(puerto: number, token: string): Promise<{ status: number; eventos: any[]; cerrar(): void; esperar(n: number, ms?: number): Promise<void> }> {
  return new Promise((resolve, reject) => {
    const eventos: any[] = []
    const req = request(
      { host: '127.0.0.1', port: puerto, method: 'GET', path: '/api/eventos', headers: { Authorization: `Bearer ${token}` }, ca: caActual, agent: false },
      (res) => {
        let resto = ''
        res.on('data', (c: Buffer) => {
          resto += c.toString('utf8')
          const partes = resto.split('\n\n')
          resto = partes.pop() ?? ''
          for (const p of partes) {
            const d = p
              .split('\n')
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim())
              .join('\n')
            if (d) eventos.push(JSON.parse(d))
          }
        })
        resolve({
          status: res.statusCode ?? 0,
          eventos,
          cerrar: () => req.destroy(),
          async esperar(n, ms = 3000) {
            const fin = Date.now() + ms
            while (eventos.length < n && Date.now() < fin) await new Promise((r) => setTimeout(r, 20))
          }
        })
      }
    )
    req.on('error', reject)
    req.end()
  })
}

export const interfacesFalsas = () => ({
  'Wi-Fi': [{ address: '192.168.1.20', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: '192.168.1.20/24' }],
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, netmask: '255.0.0.0', mac: '00:00:00:00:00:00', cidr: '127.0.0.1/8' }]
}) as any
