/**
 * Registro de auditoría de herramientas en dataDir/auditoria.log (una línea JSON por ejecución).
 * Nunca se escriben secretos: los campos con nombres sensibles se ocultan, los textos largos se recortan
 * y de los resultados solo se guarda la longitud. El archivo rota al superar 2 MB.
 */
import { appendFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

const SENSIBLE = /(key|token|secret|password|passwd|pwd|clave|contrase|secreto|auth|cookie|bearer|credencial)/i
const MAX_TAM = 2 * 1024 * 1024

export interface EntradaAuditoria {
  herramienta: string
  origen: string
  riesgo: string
  argumentos: Record<string, unknown>
  confirmacion: 'no-necesaria' | 'aprobada' | 'rechazada'
  ok: boolean
  ms: number
  error?: string
  longitudResultado?: number
}

export function ocultarSecretos(valor: unknown, prof = 0): unknown {
  if (prof > 4) return '…'
  if (typeof valor === 'string') {
    // tokens con aspecto de clave API (sk-..., ghp_..., Bearer ...)
    const sinTokens = valor.replace(/\b(sk|pk|ghp|gho|xox[abp]|AIza)[-_A-Za-z0-9]{12,}/g, '[oculto]').replace(/bearer\s+\S+/gi, 'Bearer [oculto]')
    return sinTokens.length > 200 ? sinTokens.slice(0, 200) + '…' : sinTokens
  }
  if (Array.isArray(valor)) return valor.slice(0, 10).map((v) => ocultarSecretos(v, prof + 1))
  if (valor && typeof valor === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(valor as Record<string, unknown>).slice(0, 30)) out[k] = SENSIBLE.test(k) ? '[oculto]' : ocultarSecretos(v, prof + 1)
    return out
  }
  return valor
}

export function crearAuditoria(dataDir: string): { registrar(e: EntradaAuditoria): void; archivo: string } {
  const archivo = join(dataDir, 'auditoria.log')
  let cola: Promise<void> = Promise.resolve()
  return {
    archivo,
    registrar(e) {
      const linea = JSON.stringify({ fecha: new Date().toISOString(), ...e, argumentos: ocultarSecretos(e.argumentos) }) + '\n'
      cola = cola
        .then(async () => {
          try {
            const s = await stat(archivo)
            if (s.size > MAX_TAM) await rename(archivo, `${archivo}.1`)
          } catch {
            /* aún no existe */
          }
          await appendFile(archivo, linea, 'utf8')
        })
        .catch((err) => console.warn('[zenpas] no se pudo escribir la auditoría', err))
    }
  }
}
