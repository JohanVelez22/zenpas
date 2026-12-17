/**
 * Certificado TLS autofirmado para el servidor del celular.
 *
 * Por qué HTTPS: el navegador del celular solo permite el micrófono (getUserMedia) en un contexto seguro.
 * Se genera UNA vez y se reutiliza, así el usuario acepta el aviso del certificado una sola vez por IP.
 *
 * Dónde se guarda:
 *  - el certificado (público) en dataDir/remoto-cert.pem;
 *  - la CLAVE PRIVADA con settings.setSecret('remote-tls-key'), es decir cifrada con DPAPI (safeStorage) igual que las
 *    claves API. Así no queda en claro en disco aunque alguien copie la carpeta de datos, y no dependemos de los permisos
 *    de archivo, que en Windows (NTFS + ACL heredadas) chmod no controla bien.
 */
import { X509Certificate, createPrivateKey } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generate } from 'selfsigned'
import type { SettingsStore } from '../contratos'

export const SECRETO_CLAVE_TLS = 'remote-tls-key'
const VALIDEZ_DIAS = 5 * 365

export interface ParCertificado {
  cert: string
  key: string
  /** huella SHA-256 para mostrarla si hiciera falta */
  huella: string
}

function valido(cert: string, key: string, ahora: number): string | null {
  try {
    const x = new X509Certificate(cert)
    if (Date.parse(x.validTo) - ahora < 7 * 86_400_000) return null
    if (!x.checkPrivateKey(createPrivateKey(key))) return null
    return x.fingerprint256
  } catch {
    return null
  }
}

export async function obtenerCertificado(settings: Pick<SettingsStore, 'getSecret' | 'setSecret'>, dataDir: string, ips: string[], ahora = Date.now()): Promise<ParCertificado> {
  const archivo = join(dataDir, 'remoto-cert.pem')
  const key = settings.getSecret(SECRETO_CLAVE_TLS)
  if (key && existsSync(archivo)) {
    const cert = readFileSync(archivo, 'utf8')
    const huella = valido(cert, key, ahora)
    if (huella) return { cert, key, huella }
  }
  const inicio = new Date(ahora - 86_400_000)
  const pems = await generate([{ name: 'commonName', value: 'Zenpas (red local)' }, { name: 'organizationName', value: 'Zenpas' }], {
    keyType: 'ec',
    curve: 'P-256',
    algorithm: 'sha256',
    notBeforeDate: inicio,
    notAfterDate: new Date(inicio.getTime() + VALIDEZ_DIAS * 86_400_000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }, ...ips.slice(0, 8).map((ip) => ({ type: 7 as const, ip }))]
      }
    ]
  })
  mkdirSync(dataDir, { recursive: true })
  settings.setSecret(SECRETO_CLAVE_TLS, pems.private)
  writeFileSync(archivo, pems.cert, 'utf8')
  return { cert: pems.cert, key: pems.private, huella: valido(pems.cert, pems.private, ahora) ?? pems.fingerprint }
}
