import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import type { BrainEvent } from '@shared/types'
import { createRemoteControl, type RemoteControl } from '../../../src/main/remoto'
import { SECRETO_CLAVE_TLS } from '../../../src/main/remoto/certificado'
import { abrirEventos, crearAjustes, interfacesFalsas, peticion, postJson, usarCa } from './ayudas'

let remoto: RemoteControl
let ajustes: ReturnType<typeof crearAjustes>
let puerto: number
type FnEnviar = (c: string | null, t: string) => Promise<{ conversationId: string }>
type FnTranscribir = (a: Buffer, m: string) => Promise<string>
let send: ReturnType<typeof vi.fn<FnEnviar>>
let transcribir: ReturnType<typeof vi.fn<FnTranscribir>> | undefined

async function arrancar(conVoz: boolean): Promise<void> {
  ajustes = crearAjustes({ lanEnabled: true, port: 0 })
  send = vi.fn<FnEnviar>(async (c) => ({ conversationId: c ?? 'conv-1' }))
  transcribir = conVoz ? vi.fn<FnTranscribir>(async () => 'enciende la luz') : undefined
  remoto = createRemoteControl({
    settings: ajustes,
    dataDir: ajustes.dataDir,
    brain: { send },
    transcribir,
    _interfaces: interfacesFalsas,
    _host: '127.0.0.1'
  })
  remoto.start()
  await remoto.esperar()
  const st = remoto.status()
  expect(st.lan.running).toBe(true)
  puerto = Number(new URL(st.lan.urls[0]!).port)
  usarCa(readFileSync(join(ajustes.dataDir, 'remoto-cert.pem'), 'utf8'))
}

async function emparejar(): Promise<string> {
  const p = await remoto.pair()
  const token = new URL(p.url).searchParams.get('p')!
  const r = await postJson(puerto, '/api/emparejar', { token }, undefined, { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1' })
  expect(r.status).toBe(200)
  return r.json.token as string
}

afterEach(async () => {
  await remoto?.stop()
})

describe('servidor HTTPS de la red local', () => {
  beforeEach(() => arrancar(false))

  it('genera el certificado una vez y guarda la clave privada como secreto cifrado', () => {
    expect(ajustes.secretos[SECRETO_CLAVE_TLS]).toMatch(/BEGIN PRIVATE KEY/)
    const cert = readFileSync(join(ajustes.dataDir, 'remoto-cert.pem'), 'utf8')
    expect(cert).not.toMatch(/PRIVATE/)
    const x = new X509Certificate(cert)
    expect(x.subjectAltName).toContain('IP Address:192.168.1.20')
  })

  it('reutiliza el certificado al reiniciar', async () => {
    const antes = readFileSync(join(ajustes.dataDir, 'remoto-cert.pem'), 'utf8')
    await remoto.stop()
    remoto.start()
    await remoto.esperar()
    expect(readFileSync(join(ajustes.dataDir, 'remoto-cert.pem'), 'utf8')).toBe(antes)
  })

  it('sirve la página sin token, con cabeceras de seguridad y sin CORS', async () => {
    const r = await peticion(puerto, 'GET', '/')
    expect(r.status).toBe(200)
    expect(r.texto).toContain('Zenpas')
    expect(r.headers['content-security-policy']).toContain("default-src 'none'")
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    expect(r.headers['referrer-policy']).toBe('no-referrer')
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
    const js = await peticion(puerto, 'GET', '/app.js')
    expect(js.headers['content-type']).toMatch(/javascript/)
    const png = await peticion(puerto, 'GET', '/icono-192.png')
    expect(png.headers['content-type']).toBe('image/png')
    const man = await peticion(puerto, 'GET', '/manifest.webmanifest')
    expect(JSON.parse(man.texto).icons.length).toBeGreaterThan(0)
  })

  it('rechaza la API sin token o con token falso', async () => {
    expect((await peticion(puerto, 'GET', '/api/estado')).status).toBe(401)
    expect((await peticion(puerto, 'GET', '/api/estado', { token: 'x'.repeat(43) })).status).toBe(401)
    expect((await postJson(puerto, '/api/mensaje', { texto: 'hola' })).status).toBe(401)
    expect((await peticion(puerto, 'GET', '/api/eventos')).status).toBe(401)
    expect((await peticion(puerto, 'GET', '/otra-cosa')).status).toBe(404)
    expect(send).not.toHaveBeenCalled()
  })

  it('cierra CORS: OPTIONS y Origin ajeno', async () => {
    expect((await peticion(puerto, 'OPTIONS', '/api/mensaje', { headers: { Origin: 'https://malo.example' } })).status).toBe(403)
    const token = await emparejar()
    const r = await postJson(puerto, '/api/mensaje', { texto: 'hola' }, token, { Origin: 'https://malo.example' })
    expect(r.status).toBe(403)
    const ok = await postJson(puerto, '/api/mensaje', { texto: 'hola' }, token, { Origin: `https://127.0.0.1:${puerto}` })
    expect(ok.status).toBe(200)
  })

  it('empareja con el token del QR una sola vez y autentica después', async () => {
    const p = await remoto.pair()
    expect(p.url).toMatch(/^https:\/\/192\.168\.1\.20:\d+\/\?p=/)
    expect(p.qr).toMatch(/^data:image\/png;base64,/)
    const t = new URL(p.url).searchParams.get('p')!
    const r = await postJson(puerto, '/api/emparejar', { token: t }, undefined, { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/124.0 Mobile' })
    expect(r.status).toBe(200)
    expect(r.json.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect((await postJson(puerto, '/api/emparejar', { token: t })).status).toBe(403)
    const est = await peticion(puerto, 'GET', '/api/estado', { token: r.json.token })
    expect(est.status).toBe(200)
    expect(est.json).toEqual({ dispositivo: 'Android (Pixel 8) · Chrome', voz: false })
    expect(remoto.status().lan.devices).toHaveLength(1)
    // en disco solo el hash
    expect(readFileSync(join(ajustes.dataDir, 'remoto.json'), 'utf8')).not.toContain(r.json.token)
  })

  it('empareja con el código de 6 dígitos', async () => {
    const p = await remoto.pair()
    expect((await postJson(puerto, '/api/emparejar', { codigo: 'abc' })).status).toBe(400)
    const r = await postJson(puerto, '/api/emparejar', { codigo: p.code })
    expect(r.status).toBe(200)
  })

  it('quitar un dispositivo revoca su token y cierra su SSE', async () => {
    const token = await emparejar()
    const sse = await abrirEventos(puerto, token)
    expect(sse.status).toBe(200)
    remoto.revoke(remoto.status().lan.devices[0]!.id)
    expect((await peticion(puerto, 'GET', '/api/estado', { token })).status).toBe(401)
    expect(remoto.status().lan.devices).toHaveLength(0)
    sse.cerrar()
  })

  it('limita el tamaño de las peticiones', async () => {
    const token = await emparejar()
    const grande = await postJson(puerto, '/api/mensaje', { texto: 'a'.repeat(20_000) }, token)
    expect(grande.status).toBe(413)
    const largo = await postJson(puerto, '/api/mensaje', { texto: 'a'.repeat(4001) }, token)
    expect(largo.status).toBe(400)
    const sinJson = await peticion(puerto, 'POST', '/api/mensaje', { token, body: 'texto=hola', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
    expect(sinJson.status).toBe(415)
  })

  it('bloquea la IP tras demasiados fallos de autenticación', async () => {
    let ultimo = 0
    for (let i = 0; i < 21; i++) ultimo = (await peticion(puerto, 'GET', '/api/estado', { token: 'y'.repeat(43) })).status
    expect(ultimo).toBe(429)
  })

  it('limita los intentos de emparejamiento por IP', async () => {
    await remoto.pair()
    const estados: number[] = []
    for (let i = 0; i < 11; i++) estados.push((await postJson(puerto, '/api/emparejar', { codigo: '999999' })).status)
    expect(estados.at(-1)).toBe(429)
  })

  it('envía mensajes al cerebro y transmite la respuesta por SSE solo al dueño', async () => {
    const token = await emparejar()
    const otro = await emparejar()
    const sse = await abrirEventos(puerto, token)
    const sseOtro = await abrirEventos(puerto, otro)
    // el cerebro emite «start» antes de que send resuelva: debe llegar igual
    send.mockImplementationOnce(async () => {
      remoto.onBrainEvent({ type: 'start', conversationId: 'conv-1', messageId: 'm1' })
      return { conversationId: 'conv-1' }
    })
    const r = await postJson(puerto, '/api/mensaje', { texto: 'pon música' }, token)
    expect(r.status).toBe(200)
    expect(send).toHaveBeenCalledWith(null, 'pon música')
    const eventos: BrainEvent[] = [
      { type: 'token', conversationId: 'conv-1', messageId: 'm1', text: 'Hecho' },
      { type: 'tool-start', conversationId: 'conv-1', call: { id: 't1', name: 'musica_reproducir', arguments: { q: 'x' } } as any },
      { type: 'tool-end', conversationId: 'conv-1', callId: 't1', ok: true, result: 'secreto' },
      { type: 'end', conversationId: 'conv-1', message: { id: 'm1', role: 'assistant', content: 'Hecho, suena música.', createdAt: 1 } },
      { type: 'token', conversationId: 'otra-conv', messageId: 'm9', text: 'ajeno' }
    ]
    for (const e of eventos) remoto.onBrainEvent(e)
    await sse.esperar(5)
    expect(sse.eventos).toEqual([
      { type: 'start' },
      { type: 'token', text: 'Hecho' },
      { type: 'tool-start', id: 't1', name: 'musica_reproducir' },
      { type: 'tool-end', id: 't1', ok: true },
      { type: 'end', text: 'Hecho, suena música.' }
    ])
    expect(JSON.stringify(sse.eventos)).not.toContain('secreto')
    expect(sseOtro.eventos).toEqual([])
    // el siguiente mensaje sigue en la misma conversación
    await postJson(puerto, '/api/mensaje', { texto: 'más alto' }, token)
    expect(send).toHaveBeenLastCalledWith('conv-1', 'más alto')
    await postJson(puerto, '/api/nueva', {}, token)
    await postJson(puerto, '/api/mensaje', { texto: 'hola' }, token)
    expect(send).toHaveBeenLastCalledWith(null, 'hola')
    sse.cerrar()
    sseOtro.cerrar()
  })

  it('sin transcripción, /api/voz avisa con un código para sugerir el dictado', async () => {
    const token = await emparejar()
    const r = await peticion(puerto, 'POST', '/api/voz', { token, body: Buffer.alloc(1000), headers: { 'Content-Type': 'audio/webm' } })
    expect(r.status).toBe(503)
    expect(r.json.codigo).toBe('sin-transcripcion')
  })

  it('stop() libera el puerto', async () => {
    await remoto.stop()
    expect(remoto.status().lan.running).toBe(false)
    await expect(peticion(puerto, 'GET', '/')).rejects.toThrow()
  })
})

describe('voz desde el celular', () => {
  beforeEach(() => arrancar(true))

  it('transcribe el audio y lo envía al cerebro', async () => {
    const token = await emparejar()
    const r = await peticion(puerto, 'POST', '/api/voz', { token, body: Buffer.alloc(2000, 1), headers: { 'Content-Type': 'audio/webm;codecs=opus' } })
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ texto: 'enciende la luz', conversationId: 'conv-1' })
    expect(transcribir).toHaveBeenCalledWith(expect.any(Buffer), 'audio/webm')
    expect(send).toHaveBeenCalledWith(null, 'enciende la luz')
  })

  it('rechaza audio enorme o de tipo no admitido', async () => {
    const token = await emparejar()
    const tipo = await peticion(puerto, 'POST', '/api/voz', { token, body: Buffer.alloc(2000), headers: { 'Content-Type': 'text/html' } })
    expect(tipo.status).toBe(415)
    const enorme = await peticion(puerto, 'POST', '/api/voz', { token, body: Buffer.alloc(8 * 1024 * 1024 + 10), headers: { 'Content-Type': 'audio/webm' } }).catch(() => ({ status: 413 }))
    expect(enorme.status).toBe(413)
    expect(transcribir).not.toHaveBeenCalled()
  })
})

describe('arranque', () => {
  it('no escucha si la LAN está desactivada y avisa si el puerto está ocupado', async () => {
    ajustes = crearAjustes({ lanEnabled: false, port: 0 })
    remoto = createRemoteControl({ settings: ajustes, dataDir: ajustes.dataDir, brain: { send: vi.fn() }, _interfaces: interfacesFalsas, _host: '127.0.0.1' })
    remoto.start()
    await remoto.esperar()
    expect(remoto.status().lan.running).toBe(false)
    const cambios: boolean[] = []
    remoto.onStatus((s) => cambios.push(s.lan.running))
    ajustes.update({ remote: { ...ajustes.get().remote, lanEnabled: true } })
    await remoto.esperar()
    expect(remoto.status().lan.running).toBe(true)
    expect(cambios).toContain(true)
    const ocupado = Number(new URL(remoto.status().lan.urls[0]!).port)
    const segundo = createRemoteControl({ settings: crearAjustes({ lanEnabled: true, port: ocupado }), dataDir: ajustes.dataDir, brain: { send: vi.fn() }, _interfaces: interfacesFalsas, _host: '127.0.0.1' })
    segundo.start()
    await segundo.esperar()
    expect(segundo.status().lan.running).toBe(false)
    expect(segundo.status().lan.error).toMatch(/ocupado/)
    await segundo.stop()
  })
})
