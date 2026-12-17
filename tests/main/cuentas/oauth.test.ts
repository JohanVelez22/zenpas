import { request } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { base64Url, desafioS256, generarEstado, generarVerificador } from '../../../src/main/cuentas/pkce'
import { iniciarServidorLoopback } from '../../../src/main/cuentas/loopback'
import { autorizarEnNavegador, CONFIG_OAUTH, construirUrlAutorizacion, GestorTokens, intercambiarCodigo } from '../../../src/main/cuentas/oauth'
import { ErrorCuenta } from '../../../src/main/cuentas/tipos'

/** GET local al servidor loopback (sin internet) */
function pedirLocal(url: string): Promise<{ estado: number; cuerpo: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, (res) => {
      let cuerpo = ''
      res.setEncoding('utf8')
      res.on('data', (d) => (cuerpo += d))
      res.on('end', () => resolve({ estado: res.statusCode ?? 0, cuerpo }))
    })
    req.on('error', reject)
    req.end()
  })
}

function respuestaJson(datos: unknown, estado = 200): Response {
  return new Response(JSON.stringify(datos), { status: estado, headers: { 'content-type': 'application/json' } })
}

describe('PKCE', () => {
  it('verifier de 64 caracteres base64url sin relleno', () => {
    const v = generarVerificador()
    expect(v).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(v).toHaveLength(64)
    expect(generarVerificador()).not.toBe(v)
  })

  it('challenge S256 coincide con el vector de prueba del RFC 7636', () => {
    expect(desafioS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('state aleatorio y base64url', () => {
    expect(generarEstado()).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(base64Url(Buffer.from([0xfb, 0xff]))).toBe('-_8')
  })
})

describe('servidor loopback', () => {
  it('entrega el código con el state correcto y muestra la página de vuelta', async () => {
    const s = await iniciarServidorLoopback({ state: 'estado-bueno' })
    expect(s.redirectUri).toBe(`http://127.0.0.1:${s.puerto}`)
    const r = await pedirLocal(`${s.redirectUri}/?code=abc123&state=estado-bueno`)
    expect(r.estado).toBe(200)
    expect(r.cuerpo).toContain('Ya puedes volver a Zenpas')
    await expect(s.esperarCodigo()).resolves.toBe('abc123')
    s.cerrar()
  })

  it('rechaza un state inválido y cancela el flujo', async () => {
    const s = await iniciarServidorLoopback({ state: 'estado-bueno' })
    const r = await pedirLocal(`${s.redirectUri}/?code=robado&state=otro`)
    expect(r.estado).toBe(400)
    await expect(s.esperarCodigo()).rejects.toThrow(/state no coincide/)
    // después ya no acepta nada
    await expect(pedirLocal(`${s.redirectUri}/?code=abc&state=estado-bueno`).then((x) => x.estado)).resolves.toBe(404)
    s.cerrar()
  })

  it('rechaza también la falta de state, ignora otras rutas y traduce access_denied', async () => {
    const s = await iniciarServidorLoopback({ state: 'xyz' })
    expect((await pedirLocal(`${s.redirectUri}/favicon.ico`)).estado).toBe(404)
    await pedirLocal(`${s.redirectUri}/?error=access_denied&state=xyz`)
    await expect(s.esperarCodigo()).rejects.toThrow(/Cancelaste/)
    s.cerrar()
    const s2 = await iniciarServidorLoopback({ state: 'xyz' })
    expect((await pedirLocal(`${s2.redirectUri}/?code=1`)).estado).toBe(400)
    await expect(s2.esperarCodigo()).rejects.toBeInstanceOf(ErrorCuenta)
    s2.cerrar()
  })

  it('se agota el tiempo', async () => {
    const s = await iniciarServidorLoopback({ state: 'a', timeoutMs: 30 })
    await expect(s.esperarCodigo()).rejects.toThrow(/agotó el tiempo/)
    s.cerrar()
  })
})

describe('OAuth', () => {
  it('URL de autorización de Google con PKCE, offline y scopes mínimos', () => {
    const u = new URL(construirUrlAutorizacion(CONFIG_OAUTH.google, 'cid.apps.googleusercontent.com', 'http://127.0.0.1:5000', 'st', 'ch'))
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const p = u.searchParams
    expect(p.get('code_challenge_method')).toBe('S256')
    expect(p.get('code_challenge')).toBe('ch')
    expect(p.get('state')).toBe('st')
    expect(p.get('access_type')).toBe('offline')
    expect(p.get('response_type')).toBe('code')
    expect(p.get('scope')?.split(' ')).toEqual([
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/calendar.events'
    ])
  })

  it('Microsoft: tenant common, redirección a localhost y scopes de Graph', () => {
    const u = new URL(construirUrlAutorizacion(CONFIG_OAUTH.microsoft, 'app-id', 'http://localhost:5000', 'st', 'ch'))
    expect(u.pathname).toBe('/common/oauth2/v2.0/authorize')
    expect(u.searchParams.get('scope')).toBe('offline_access Mail.ReadWrite Mail.Send Calendars.ReadWrite User.Read')
    expect(u.searchParams.get('redirect_uri')).toBe('http://localhost:5000')
  })

  it('canjea el código enviando verifier y secret (Google)', async () => {
    const f = vi.fn(async () => respuestaJson({ access_token: 'at', expires_in: 3599, refresh_token: 'rt' }))
    const t = await intercambiarCodigo(CONFIG_OAUTH.google, { clientId: 'cid', clientSecret: 'sec' }, 'cod', 'ver', 'http://127.0.0.1:1', f as unknown as typeof fetch)
    expect(t.accessToken).toBe('at')
    expect(t.refreshToken).toBe('rt')
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://oauth2.googleapis.com/token')
    const body = new URLSearchParams(String(init.body))
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'cod',
      client_id: 'cid',
      client_secret: 'sec',
      redirect_uri: 'http://127.0.0.1:1',
      code_verifier: 'ver'
    })
  })

  it('flujo completo: abre el navegador, recibe el código en loopback y obtiene tokens', async () => {
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      const b = new URLSearchParams(String(init.body))
      expect(b.get('code')).toBe('codigo-real')
      expect(desafioS256(b.get('code_verifier') ?? '')).toBe(desafio)
      return respuestaJson({ access_token: 'at', expires_in: 3600, refresh_token: 'rt' })
    })
    let desafio = ''
    const abrirExterno = vi.fn(async (url: string) => {
      const p = new URL(url).searchParams
      desafio = p.get('code_challenge') ?? ''
      // el «navegador» vuelve a la redirección
      void pedirLocal(`${p.get('redirect_uri')}/?code=codigo-real&state=${p.get('state')}`)
    })
    const t = await autorizarEnNavegador('microsoft', { clientId: 'app' }, { abrirExterno, fetch: f as unknown as typeof fetch })
    expect(t).toMatchObject({ accessToken: 'at', refreshToken: 'rt' })
    expect(new URL(abrirExterno.mock.calls[0][0]).searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+$/)
    expect(new URLSearchParams(String((f.mock.calls[0][1] as RequestInit).body)).get('client_secret')).toBeNull()
  })
})

describe('renovación de tokens', () => {
  const crear = (respuestas: Response[], ahora: { t: number }) => {
    const guardados: string[] = []
    let refresh = 'rt-1'
    const f = vi.fn(async () => respuestas.shift() as Response)
    const g = new GestorTokens(
      CONFIG_OAUTH.microsoft,
      () => ({ clientId: 'app' }),
      () => refresh,
      (t) => {
        refresh = t
        guardados.push(t)
      },
      f as unknown as typeof fetch,
      () => ahora.t
    )
    return { g, f, guardados, refresh: () => refresh }
  }

  it('reutiliza el token vigente y lo renueva al caducar, guardando el refresh rotado', async () => {
    const reloj = { t: 1_000_000 }
    const { g, f, guardados } = crear(
      [respuestaJson({ access_token: 'a1', expires_in: 3600, refresh_token: 'rt-2' }), respuestaJson({ access_token: 'a2', expires_in: 3600 })],
      reloj
    )
    expect(await g.token()).toBe('a1')
    expect(await g.token()).toBe('a1')
    expect(f).toHaveBeenCalledTimes(1)
    expect(guardados).toEqual(['rt-2'])
    const b = new URLSearchParams(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(b.get('grant_type')).toBe('refresh_token')
    expect(b.get('refresh_token')).toBe('rt-1')
    expect(b.get('scope')).toContain('offline_access')
    reloj.t += 3600_000 - 30_000 // a menos de un minuto de caducar
    expect(await g.token()).toBe('a2')
    expect(f).toHaveBeenCalledTimes(2)
    expect(new URLSearchParams(String((f.mock.calls[1] as unknown as [string, RequestInit])[1].body)).get('refresh_token')).toBe('rt-2')
  })

  it('peticiones simultáneas comparten una sola renovación', async () => {
    const { g, f } = crear([respuestaJson({ access_token: 'x', expires_in: 3600 })], { t: 0 })
    const r = await Promise.all([g.token(), g.token(), g.token()])
    expect(r).toEqual(['x', 'x', 'x'])
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('invalid_grant pide volver a conectar', async () => {
    const { g } = crear([respuestaJson({ error: 'invalid_grant', error_description: 'AADSTS70008: expired' }, 400)], { t: 0 })
    const e = await g.token().catch((x) => x)
    expect(e).toBeInstanceOf(ErrorCuenta)
    expect(e.reautorizar).toBe(true)
    expect(e.message).toMatch(/vuelve a conectarla/)
  })
})
