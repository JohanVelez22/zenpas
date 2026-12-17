/**
 * Capturas de la web del celular servida por el servidor REAL (HTTPS, emparejamiento incluido).
 * Solo se ejecuta a demanda:
 *   CAPTURAS_CELULAR=1 npx vitest run tests/main/remoto/capturasWeb.test.ts
 * Salida: /mnt/project-files/capturas/ (o CAPTURAS_DIR). Necesita Playwright (global) y Chrome.
 */
import { describe, it } from 'vitest'
import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRemoteControl, type RemoteControl } from '../../../src/main/remoto'
import { crearAjustes, interfacesFalsas } from './ayudas'

const activo = process.env.CAPTURAS_CELULAR === '1'
const salida = process.env.CAPTURAS_DIR ?? '/mnt/project-files/capturas/'
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

function cargarPlaywright(): any {
  const raices = [join(process.cwd(), 'node_modules')]
  try {
    raices.push(execSync('npm root -g', { encoding: 'utf8' }).trim())
  } catch {
    /* sin npm global */
  }
  raices.push('/opt/node22/lib/node_modules')
  for (const r of raices) {
    try {
      return createRequire(join(r, 'x.js'))('playwright')
    } catch {
      /* siguiente */
    }
  }
  throw new Error('Playwright no está disponible')
}

describe.skipIf(!activo)('capturas de la web del celular', () => {
  it('celular-web, celular-web-chat y celular-web-emparejar', { timeout: 120_000 }, async () => {
    mkdirSync(salida, { recursive: true })
    const ajustes = crearAjustes({ lanEnabled: true, port: 0 })
    let remoto: RemoteControl | null = null
    const emitir = async (conv: string, guion: [number, () => void][]): Promise<void> => {
      for (const [ms, f] of guion) {
        await espera(ms)
        f()
      }
      void conv
    }
    const conv = 'conv-cel'
    let turno = 0
    const send = async (_c: string | null, texto: string): Promise<{ conversationId: string }> => {
      turno++
      const r = remoto!
      const tok = (t: string) => r.onBrainEvent({ type: 'token', conversationId: conv, messageId: `m${turno}`, text: t })
      if (turno === 1) {
        void emitir(conv, [
          [100, () => r.onBrainEvent({ type: 'start', conversationId: conv, messageId: 'm1' })],
          [200, () => r.onBrainEvent({ type: 'tool-start', conversationId: conv, call: { id: 't1', name: 'musica_reproducir', arguments: { consulta: 'lofi para concentrarse' } } as any })],
          [300, () => r.onBrainEvent({ type: 'tool-end', conversationId: conv, callId: 't1', ok: true, result: 'ok' })],
          [100, () => tok('Listo. Puse una lista de lofi para concentrarte en YouTube Music, ')],
          [100, () => tok('con el volumen al 35 %.')],
          [
            100,
            () =>
              r.onBrainEvent({
                type: 'end',
                conversationId: conv,
                message: { id: 'm1', role: 'assistant', content: 'Listo. Puse una lista de lofi para concentrarte en YouTube Music, con el volumen al 35 %.', createdAt: Date.now() }
              })
          ]
        ])
      } else {
        void emitir(conv, [
          [100, () => r.onBrainEvent({ type: 'start', conversationId: conv, messageId: 'm2' })],
          [200, () => r.onBrainEvent({ type: 'tool-start', conversationId: conv, call: { id: 't2', name: 'calendario_eventos', arguments: {} } as any })],
          [300, () => r.onBrainEvent({ type: 'tool-end', conversationId: conv, callId: 't2', ok: true, result: 'ok' })],
          [100, () => tok('Hoy tienes 3 cosas:\n• 10:00 Reunión con el equipo de diseño\n• 13:30 Almuerzo con Laura\n• 17:00 ')]
        ])
      }
      void texto
      return { conversationId: conv }
    }
    remoto = createRemoteControl({
      settings: ajustes,
      dataDir: ajustes.dataDir,
      brain: { send },
      transcribir: async () => 'hola',
      _interfaces: interfacesFalsas,
      _host: '127.0.0.1'
    })
    remoto.start()
    await remoto.esperar()
    const puerto = Number(new URL(remoto.status().lan.urls[0]!).port)
    const base = `https://127.0.0.1:${puerto}`

    const pw = cargarPlaywright()
    const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((p) => existsSync(p))
    const navegador = await pw.chromium.launch({ executablePath: chrome, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--force-color-profile=srgb', '--font-render-hinting=none'] })
    const errores: string[] = []
    try {
      // el certificado autofirmado es el del propio servidor de prueba (en el celular el usuario lo acepta una vez)
      const opciones = {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        ignoreHTTPSErrors: true,
        locale: 'es-ES',
        userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'
      }

      // 1) pantalla de vinculación (sin token)
      const ctx0 = await navegador.newContext(opciones)
      const p0 = await ctx0.newPage()
      p0.on('pageerror', (e: Error) => errores.push(e.message))
      await p0.goto(base + '/')
      await p0.waitForSelector('#emparejar:not([hidden])')
      await espera(1200)
      await p0.screenshot({ path: join(salida, 'celular-web-emparejar.png') })
      await ctx0.close()

      // 2) emparejar con el enlace del QR y pantalla principal
      const ctx = await navegador.newContext(opciones)
      const pagina = await ctx.newPage()
      pagina.on('pageerror', (e: Error) => errores.push(e.message))
      pagina.on('console', (m: any) => m.type() === 'error' && errores.push(m.text()))
      const p = await remoto.pair()
      const url = new URL(p.url)
      await pagina.goto(`${base}/?p=${url.searchParams.get('p')}`)
      await pagina.waitForSelector('#app:not([hidden])')
      await pagina.waitForSelector('.punto.ok')
      if (new URL(pagina.url()).search) errores.push('el token de emparejamiento quedó en la barra de direcciones')
      await espera(4200) // deja que se oculte el aviso «Listo»
      await pagina.screenshot({ path: join(salida, 'celular-web.png') })

      // 3) conversación con streaming por SSE
      await pagina.fill('#texto', 'Pon música para concentrarme')
      await pagina.click('#enviar')
      await pagina.waitForSelector('.msg.zenpas:not(.escribiendo)', { timeout: 10_000 })
      await pagina.click('#rapidas button[data-texto="¿Qué tengo hoy en el calendario?"]')
      await espera(1200)
      await pagina.screenshot({ path: join(salida, 'celular-web-chat.png') })
      await ctx.close()
    } finally {
      await navegador.close()
      await remoto.stop()
    }
    if (errores.length) throw new Error('Errores en la página: ' + errores.join(' | '))
  })
})
