import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import type { ImapFlow } from 'imapflow'
import type { Transporter } from 'nodemailer'
import { simpleParser } from 'mailparser'
import { createAccountManager } from '../../../src/main/cuentas/gestor'
import { crearCorreoImap, type FabricasImap } from '../../../src/main/cuentas/imap'
import { ajustesFalsos, carpetaTemporal } from '../herramientas/ayudas'

const FUENTE = Buffer.from(
  [
    'From: =?UTF-8?B?' + Buffer.from('Óscar Díaz').toString('base64') + '?= <oscar@ejemplo.com>',
    'To: yo@ejemplo.com',
    'Subject: =?UTF-8?Q?Revisi=C3=B3n_del_contrato?=',
    'Message-ID: <orig@ejemplo.com>',
    'Date: Mon, 07 Dec 2026 08:00:00 -0500',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hola,</p><p>Adjunto la revisi&oacute;n.</p>'
  ].join('\r\n')
)

function imapFalso(opc: { falloLogin?: boolean } = {}) {
  const flagsAdd = vi.fn(async () => true)
  const cliente = {
    on: vi.fn(),
    connect: vi.fn(async () => {
      if (opc.falloLogin) throw Object.assign(new Error('Invalid credentials (Failure)'), { authenticationFailed: true })
    }),
    logout: vi.fn(async () => undefined),
    close: vi.fn(),
    getMailboxLock: vi.fn(async () => ({ release: vi.fn() })),
    search: vi.fn(async () => [3, 7]),
    fetchAll: vi.fn(async (uids: number[]) =>
      uids.map((uid) => ({ uid, flags: new Set<string>(), envelope: { date: new Date('2026-12-07T13:00:00Z'), subject: 'Revisión del contrato', from: [{ name: 'Óscar Díaz', address: 'oscar@ejemplo.com' }] }, source: FUENTE }))
    ),
    fetchOne: vi.fn(async (uid: string) => ({ uid: Number(uid), flags: new Set<string>(), envelope: { subject: 'Revisión del contrato', from: [{ address: 'oscar@ejemplo.com' }] }, source: FUENTE })),
    messageFlagsAdd: flagsAdd
  }
  const enviados: Record<string, unknown>[] = []
  const transporte = {
    verify: vi.fn(async () => true),
    sendMail: vi.fn(async (o: Record<string, unknown>) => {
      enviados.push(o)
      return {}
    }),
    close: vi.fn()
  }
  const fabricas: FabricasImap = {
    imap: () => cliente as unknown as ImapFlow,
    smtp: () => transporte as unknown as Transporter,
    parsear: (b) => simpleParser(b)
  }
  return { cliente, transporte, enviados, fabricas }
}

const CFG = { email: 'yo@ejemplo.com', imapHost: 'imap.ejemplo.com', imapPort: 993, smtpHost: 'smtp.ejemplo.com', smtpPort: 465 }

describe('IMAP/SMTP', () => {
  it('lista no leídos con fragmento en texto plano', async () => {
    const f = imapFalso()
    const c = crearCorreoImap(CFG, () => 'clave', f.fabricas)
    const lista = await c.noLeidos(10)
    expect(f.cliente.search).toHaveBeenCalledWith({ seen: false }, { uid: true })
    expect(f.cliente.fetchAll.mock.calls[0][0]).toEqual([7, 3])
    expect(lista[0]).toMatchObject({ id: '7', de: 'Óscar Díaz <oscar@ejemplo.com>', asunto: 'Revisión del contrato', noLeido: true, fragmento: 'Hola, Adjunto la revisión.' })
    expect(f.cliente.logout).toHaveBeenCalled()
  })

  it('leer convierte HTML a texto y marca \\Seen; responder usa el hilo', async () => {
    const f = imapFalso()
    const c = crearCorreoImap(CFG, () => 'clave', f.fabricas)
    const correo = await c.leer('7', true)
    expect(correo.texto).toBe('Hola,\n\nAdjunto la revisión.')
    expect(f.cliente.messageFlagsAdd).toHaveBeenCalledWith('7', ['\\Seen'], { uid: true })
    await expect(c.leer('7 OR 1', true)).rejects.toThrow(/no es válido/)
    const r = await c.responder('7', 'Recibido')
    expect(r).toEqual({ para: 'oscar@ejemplo.com', asunto: 'Re: Revisión del contrato' })
    expect(f.enviados[0]).toMatchObject({ from: 'yo@ejemplo.com', to: 'oscar@ejemplo.com', inReplyTo: '<orig@ejemplo.com>', text: 'Recibido' })
  })

  it('traduce un fallo de autenticación', async () => {
    const f = imapFalso({ falloLogin: true })
    await expect(crearCorreoImap(CFG, () => 'mala', f.fabricas).noLeidos(5)).rejects.toThrow(/contraseña de aplicación/)
  })
})

describe('gestor de cuentas', () => {
  it('connectImap prueba la conexión, guarda metadatos sin secretos y la contraseña cifrada', async () => {
    const dir = carpetaTemporal('zenpas-cuentas-')
    const settings = ajustesFalsos(dir)
    const f = imapFalso()
    const g = createAccountManager({ settings, dataDir: dir, abrirExterno: async () => undefined, fabricasImap: f.fabricas })
    const info = await g.connectImap({ email: 'Yo@Ejemplo.com ', password: 'abcd efgh ijkl mnop', imapHost: 'IMAP.ejemplo.com', imapPort: 993, smtpHost: 'smtp.ejemplo.com', smtpPort: 465 })
    expect(info).toMatchObject({ provider: 'imap', email: 'Yo@Ejemplo.com', services: ['correo'] })
    expect(f.cliente.connect).toHaveBeenCalled()
    expect(f.transporte.verify).toHaveBeenCalled()
    const archivo = readFileSync(join(dir, 'cuentas.json'), 'utf8')
    expect(archivo).not.toContain('abcd efgh')
    expect(JSON.parse(archivo)[0].imap).toEqual({ imapHost: 'imap.ejemplo.com', imapPort: 993, smtpHost: 'smtp.ejemplo.com', smtpPort: 465 })
    expect(settings.secretos.get(`cuenta:${info.id}:password`)).toBe('abcd efgh ijkl mnop')
    // persiste y se recarga
    const g2 = createAccountManager({ settings, dataDir: dir, abrirExterno: async () => undefined, fabricasImap: f.fabricas })
    expect(await g2.list()).toEqual([info])
    // reconectar la misma dirección reemplaza en lugar de duplicar
    await g2.connectImap({ email: 'yo@ejemplo.com', password: 'nueva', imapHost: 'imap.ejemplo.com', imapPort: 993, smtpHost: 'smtp.ejemplo.com', smtpPort: 465 })
    expect(await g2.list()).toHaveLength(1)
    await g2.remove(info.id)
    expect(await g2.list()).toEqual([])
    expect(settings.secretos.get(`cuenta:${info.id}:password`)).toBe('')
  })

  it('no guarda nada si la prueba de conexión falla o los datos no son válidos', async () => {
    const dir = carpetaTemporal('zenpas-cuentas-')
    const settings = ajustesFalsos(dir)
    const g = createAccountManager({ settings, dataDir: dir, abrirExterno: async () => undefined, fabricasImap: imapFalso({ falloLogin: true }).fabricas })
    const base = { email: 'yo@ejemplo.com', password: 'x', imapHost: 'imap.ejemplo.com', imapPort: 993, smtpHost: 'smtp.ejemplo.com', smtpPort: 465 }
    await expect(g.connectImap(base)).rejects.toThrow(/IMAP rechazó/)
    await expect(g.connectImap({ ...base, imapHost: 'imap.ejemplo.com\r\nX' })).rejects.toThrow(/servidor IMAP no es válido/)
    await expect(g.connectImap({ ...base, caldavUrl: 'http://dav.ejemplo.com/' })).rejects.toThrow(/https/)
    expect(existsSync(join(dir, 'cuentas.json'))).toBe(false)
    expect(settings.secretos.size).toBe(0)
  })

  it('connectOAuth pide las credenciales que faltan', async () => {
    const dir = carpetaTemporal('zenpas-cuentas-')
    const settings = ajustesFalsos(dir)
    const g = createAccountManager({ settings, dataDir: dir, abrirExterno: async () => undefined })
    await expect(g.connectOAuth('google')).rejects.toThrow(/Falta el Client ID de Google/)
    settings.update({ integrations: { googleClientId: 'cid', microsoftClientId: '' } })
    await expect(g.connectOAuth('google')).rejects.toThrow(/Client secret/)
    await expect(g.connectOAuth('microsoft')).rejects.toThrow(/Client ID de Microsoft/)
  })

  it('connectOAuth (Google) completo: navegador, loopback, token, perfil y refresh cifrado', async () => {
    const dir = carpetaTemporal('zenpas-cuentas-')
    const settings = ajustesFalsos(dir, { integrations: { googleClientId: 'cid.apps.googleusercontent.com', microsoftClientId: '' } })
    settings.setSecret('google-client-secret', 'GOCSPX-secreto')
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        expect(new URLSearchParams(String(init?.body)).get('client_secret')).toBe('GOCSPX-secreto')
        return new Response(JSON.stringify({ access_token: 'at', expires_in: 3599, refresh_token: '1//refresh' }))
      }
      if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
        expect((init?.headers as Record<string, string>).authorization).toBe('Bearer at')
        return new Response(JSON.stringify({ emailAddress: 'johan@gmail.com' }))
      }
      throw new Error('inesperado ' + url)
    })
    const abrirExterno = async (url: string): Promise<void> => {
      const p = new URL(url).searchParams
      request(`${p.get('redirect_uri')}/?code=c0d1g0&state=${p.get('state')}`).end()
    }
    const g = createAccountManager({ settings, dataDir: dir, abrirExterno, fetch: f as unknown as typeof fetch })
    const info = await g.connectOAuth('google')
    expect(info).toMatchObject({ provider: 'google', email: 'johan@gmail.com', services: ['correo', 'calendario'] })
    expect(settings.secretos.get(`cuenta:${info.id}:refresh`)).toBe('1//refresh')
    expect(readFileSync(join(dir, 'cuentas.json'), 'utf8')).not.toContain('refresh')
    expect(g.calendario(info.id)).not.toBeNull()
  })
})
