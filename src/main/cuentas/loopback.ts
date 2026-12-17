/**
 * Servidor de redirección loopback para OAuth en apps de escritorio (RFC 8252 §7.3).
 * Escucha solo en la interfaz local (127.0.0.1 y, si se puede, ::1 en el mismo puerto) con un puerto
 * aleatorio, acepta una única respuesta con el state esperado y se cierra solo.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { timingSafeEqual } from 'node:crypto'
import { ErrorCuenta } from './tipos'

export interface ServidorLoopback {
  puerto: number
  /** URL de redirección registrada en el proveedor (http://127.0.0.1:puerto o http://localhost:puerto) */
  redirectUri: string
  /** resuelve con el código de autorización; rechaza si el usuario cancela, el state no coincide o se agota el tiempo */
  esperarCodigo(): Promise<string>
  cerrar(): void
}

export interface OpcionesLoopback {
  state: string
  /** nombre de host para la redirección: Google usa 127.0.0.1; Microsoft, localhost */
  host?: '127.0.0.1' | 'localhost'
  timeoutMs?: number
}

const PAGINA = (titulo: string, texto: string, ok: boolean): string => `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Zenpas</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#02060b;color:#dde9f3;font-family:'Segoe UI',system-ui,sans-serif}
main{max-width:440px;padding:36px 40px;border:1px solid rgba(130,190,235,.2);border-radius:16px;background:#0a1622;text-align:center}
.punto{width:56px;height:56px;margin:0 auto 18px;border-radius:50%;background:radial-gradient(circle,${ok ? '#38e1ff' : '#ff4d5e'} 0,transparent 70%);box-shadow:0 0 32px ${ok ? '#38e1ff' : '#ff4d5e'}}
h1{font-size:20px;font-weight:600;margin:0 0 8px}p{color:#93a9bb;margin:0;line-height:1.5}
</style></head><body><main><div class="punto"></div><h1>${titulo}</h1><p>${texto}</p></main></body></html>`

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function escuchar(servidor: Server, host: string, puerto: number): Promise<number> {
  return new Promise((resolve, reject) => {
    servidor.once('error', reject)
    servidor.listen(puerto, host, () => {
      servidor.off('error', reject)
      resolve((servidor.address() as AddressInfo).port)
    })
  })
}

export async function iniciarServidorLoopback(opc: OpcionesLoopback): Promise<ServidorLoopback> {
  const timeoutMs = opc.timeoutMs ?? 5 * 60_000
  let resolver!: (codigo: string) => void
  let rechazar!: (e: Error) => void
  const promesa = new Promise<string>((res, rej) => {
    resolver = res
    rechazar = rej
  })
  // evita «unhandled rejection» si nadie llega a esperar el código
  promesa.catch(() => undefined)
  let terminado = false
  const servidores: Server[] = []
  let temporizador: ReturnType<typeof setTimeout> | undefined

  const cerrar = (): void => {
    for (const s of servidores) {
      s.close()
      s.closeAllConnections?.()
    }
  }
  const terminar = (error: Error | null, codigo?: string): void => {
    if (terminado) return
    terminado = true
    clearTimeout(temporizador)
    if (error) rechazar(error)
    else resolver(codigo as string)
    // deja que la página de respuesta llegue al navegador antes de cerrar
    setTimeout(cerrar, 300).unref?.()
  }

  const responder = (res: ServerResponse, estado: number, html: string): void => {
    res.writeHead(estado, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      connection: 'close'
    })
    res.end(html)
  }

  const manejar = (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method !== 'GET' || url.pathname !== '/' || terminado) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
      res.end('No encontrado')
      return
    }
    const p = url.searchParams
    const state = p.get('state') ?? ''
    if (!state || !iguales(state, opc.state)) {
      responder(res, 400, PAGINA('Solicitud no válida', 'Esta respuesta no corresponde a la conexión que inició Zenpas. Vuelve a la app e inténtalo de nuevo.', false))
      terminar(new ErrorCuenta('La respuesta de autorización no es válida (el parámetro state no coincide). Por seguridad se canceló la conexión; inténtalo de nuevo.'))
      return
    }
    const error = p.get('error')
    if (error) {
      const cancelado = error === 'access_denied'
      responder(res, 200, PAGINA(cancelado ? 'Conexión cancelada' : 'No se pudo conectar', 'Ya puedes cerrar esta pestaña y volver a Zenpas.', false))
      terminar(
        new ErrorCuenta(
          cancelado ? 'Cancelaste el permiso en el navegador. No se conectó la cuenta.' : `El proveedor rechazó la autorización: ${(p.get('error_description') ?? error).slice(0, 300)}`
        )
      )
      return
    }
    const codigo = p.get('code')
    if (!codigo) {
      responder(res, 400, PAGINA('Falta el código', 'La respuesta no trae el código de autorización. Vuelve a Zenpas e inténtalo de nuevo.', false))
      terminar(new ErrorCuenta('La respuesta de autorización no trae el código.'))
      return
    }
    responder(res, 200, PAGINA('Ya puedes volver a Zenpas', 'La cuenta quedó autorizada. Puedes cerrar esta pestaña.', true))
    terminar(null, codigo)
  }

  const principal = createServer(manejar)
  servidores.push(principal)
  const puerto = await escuchar(principal, '127.0.0.1', 0)
  // «localhost» puede resolverse a ::1 primero: escucha también ahí en el mismo puerto (si hay IPv6)
  if (opc.host === 'localhost') {
    const v6 = createServer(manejar)
    try {
      await escuchar(v6, '::1', puerto)
      servidores.push(v6)
    } catch {
      /* sin IPv6 local: basta con 127.0.0.1 */
    }
  }
  temporizador = setTimeout(() => terminar(new ErrorCuenta('Se agotó el tiempo para autorizar la cuenta en el navegador (5 minutos). Inténtalo de nuevo.')), timeoutMs)
  temporizador.unref?.()
  if (terminado) clearTimeout(temporizador)

  return {
    puerto,
    redirectUri: `http://${opc.host ?? '127.0.0.1'}:${puerto}`,
    esperarCodigo: () => promesa,
    cerrar: () => {
      if (!terminado) terminar(new ErrorCuenta('Se canceló la conexión de la cuenta.'))
      cerrar()
    }
  }
}
