/**
 * Puente main ⇄ renderer para la cámara: el proceso principal pide un fotograma con un id y el
 * renderer responde con el PNG (o un error). Correlación por id con tiempo máximo de espera.
 */
import { randomUUID } from 'node:crypto'

/** Tamaño máximo aceptado para un fotograma (protege la memoria del proceso principal) */
export const MAX_BYTES_FOTOGRAMA = 20 * 1024 * 1024

export interface PuenteCamara {
  capturar(): Promise<Buffer>
  responder(id: string, png: ArrayBuffer | ArrayBufferView | null, error?: string): void
  /** rechaza todas las capturas pendientes (al cerrar la ventana o la app) */
  cancelarTodas(motivo?: string): void
}

interface Pendiente {
  resolver(b: Buffer): void
  rechazar(e: Error): void
  temporizador: ReturnType<typeof setTimeout>
}

function aBuffer(png: unknown): Buffer | null {
  if (png instanceof ArrayBuffer) return Buffer.from(png)
  if (ArrayBuffer.isView(png)) return Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  return null
}

export function crearPuenteCamara(enviar: (id: string) => void, timeoutMs = 15000): PuenteCamara {
  const pendientes = new Map<string, Pendiente>()

  const terminar = (id: string): Pendiente | undefined => {
    const p = pendientes.get(id)
    if (!p) return undefined
    pendientes.delete(id)
    clearTimeout(p.temporizador)
    return p
  }

  return {
    capturar() {
      const id = randomUUID()
      return new Promise<Buffer>((resolver, rechazar) => {
        const temporizador = setTimeout(() => {
          if (terminar(id)) rechazar(new Error('La cámara no respondió a tiempo. Comprueba que la ventana de Zenpas está abierta y que la cámara funciona.'))
        }, timeoutMs)
        pendientes.set(id, { resolver, rechazar, temporizador })
        try {
          enviar(id)
        } catch (e) {
          terminar(id)
          rechazar(new Error(`No se pudo pedir la imagen a la cámara: ${e instanceof Error ? e.message : String(e)}`))
        }
      })
    },

    responder(id, png, error) {
      if (typeof id !== 'string') return
      const p = terminar(id)
      if (!p) return // respuesta tardía o desconocida: se ignora
      const buf = png ? aBuffer(png) : null
      if (!buf || !buf.length) {
        const msg = typeof error === 'string' && error.trim() ? error.trim().slice(0, 300) : 'No se pudo capturar la imagen de la cámara.'
        p.rechazar(new Error(msg))
        return
      }
      if (buf.length > MAX_BYTES_FOTOGRAMA) {
        p.rechazar(new Error('La imagen de la cámara es demasiado grande.'))
        return
      }
      p.resolver(Buffer.from(buf)) // copia propia, independiente del buffer de IPC
    },

    cancelarTodas(motivo = 'Captura de cámara cancelada.') {
      for (const id of [...pendientes.keys()]) terminar(id)?.rechazar(new Error(motivo))
    }
  }
}
