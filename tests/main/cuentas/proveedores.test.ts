import { beforeAll, describe, expect, it, vi } from 'vitest'
import { simpleParser } from 'mailparser'
import { crearCorreoGoogle, eventoAGoogle, extraerCuerpoGmail, mapearEventoGoogle, mapearMensajeGmail, mapearMensajeGmailCompleto, type MensajeGmail } from '../../../src/main/cuentas/google'
import {
  consultaGraph,
  crearCalendarioMicrosoft,
  crearCorreoMicrosoft,
  eventoAGraph,
  instanteGraph,
  mapearEventoGraph,
  mapearMensajeGraph,
  mapearMensajeGraphCompleto
} from '../../../src/main/cuentas/microsoft'
import { crearClienteApi, type ClienteApi, type OpcionesPeticion } from '../../../src/main/cuentas/http'
import { CONFIG_OAUTH, GestorTokens } from '../../../src/main/cuentas/oauth'
import { codificarBase64Url, decodificarBase64Url } from '../../../src/main/cuentas/mime'

beforeAll(() => {
  process.env.TZ = 'America/Bogota'
})

const b64u = (s: string): string => codificarBase64Url(Buffer.from(s, 'utf8'))

const GMAIL: MensajeGmail = {
  id: '18c2f0a1',
  threadId: 't-1',
  labelIds: ['INBOX', 'UNREAD'],
  snippet: 'Hola Johan, te env&iacute;o la factura &amp; el recibo',
  internalDate: '1796650200000',
  payload: {
    mimeType: 'multipart/mixed',
    headers: [
      { name: 'From', value: 'Ana Gómez <ana@empresa.co>' },
      { name: 'To', value: 'johan@gmail.com, "Pérez, Luis" <luis@x.com>' },
      { name: 'Subject', value: 'Factura de diciembre' },
      { name: 'Date', value: 'Mon, 7 Dec 2026 09:10:00 -0500' },
      { name: 'Message-ID', value: '<abc@empresa.co>' }
    ],
    parts: [
      {
        mimeType: 'multipart/alternative',
        parts: [
          { mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="UTF-8"' }], body: { data: b64u('Hola Johan,\r\nTe envío la factura.\r\n\r\nGracias, Ana') } },
          { mimeType: 'text/html', body: { data: b64u('<p>Hola Johan,</p><p>Te env&iacute;o la factura.</p>') } }
        ]
      },
      { mimeType: 'application/pdf', filename: 'factura.pdf', headers: [{ name: 'Content-Disposition', value: 'attachment; filename="factura.pdf"' }], body: { attachmentId: 'att1', size: 1000 } }
    ]
  }
}

describe('Gmail', () => {
  it('mapea metadatos a la forma común', () => {
    expect(mapearMensajeGmail(GMAIL)).toEqual({
      id: '18c2f0a1',
      de: 'Ana Gómez <ana@empresa.co>',
      asunto: 'Factura de diciembre',
      fecha: 1796650200000,
      fragmento: 'Hola Johan, te envío la factura & el recibo',
      noLeido: true
    })
  })

  it('decodifica el cuerpo base64url, prefiere text/plain y lista adjuntos', () => {
    const c = mapearMensajeGmailCompleto(GMAIL)
    expect(c.texto).toBe('Hola Johan,\nTe envío la factura.\n\nGracias, Ana')
    expect(c.adjuntos).toEqual(['factura.pdf'])
    expect(c.para).toEqual(['johan@gmail.com', '"Pérez, Luis" <luis@x.com>'])
    expect(c.messageId).toBe('<abc@empresa.co>')
    expect(c.hiloId).toBe('t-1')
  })

  it('solo HTML → texto plano; respeta charsets distintos de UTF-8', () => {
    const html = extraerCuerpoGmail({ mimeType: 'text/html', body: { data: b64u('<div>Precio:<br>10&nbsp;€</div><style>x{}</style>') } })
    expect(html.texto).toBe('Precio:\n10 €')
    const latin1 = codificarBase64Url(Buffer.from('Información', 'latin1'))
    expect(extraerCuerpoGmail({ mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset=ISO-8859-1' }], body: { data: latin1 } }).texto).toBe('Información')
  })

  it('eventos: dateTime con zona y eventos de todo el día en hora local', () => {
    const e = mapearEventoGoogle({ id: 'ev1', summary: 'Dentista', location: 'Calle 10', start: { dateTime: '2026-12-07T15:00:00-05:00' }, end: { dateTime: '2026-12-07T16:00:00-05:00' } })
    expect(e).toMatchObject({ id: 'ev1', titulo: 'Dentista', lugar: 'Calle 10', inicio: Date.parse('2026-12-07T20:00:00Z'), todoElDia: false })
    const d = mapearEventoGoogle({ id: 'ev2', start: { date: '2026-12-08' }, end: { date: '2026-12-09' } })
    expect(d.todoElDia).toBe(true)
    expect(new Date(d.inicio).getHours()).toBe(0)
    expect(new Date(d.inicio).getDate()).toBe(8)
    expect(d.titulo).toBe('(sin título)')
  })

  it('evento nuevo → cuerpo de la API (hora y todo el día)', () => {
    const ini = new Date(2026, 11, 7, 15, 0)
    expect(eventoAGoogle({ titulo: 'Cita', inicio: ini, fin: new Date(2026, 11, 7, 16, 0), todoElDia: false, lugar: 'Oficina' }, 'America/Bogota')).toEqual({
      summary: 'Cita',
      location: 'Oficina',
      start: { dateTime: '2026-12-07T20:00:00.000Z', timeZone: 'America/Bogota' },
      end: { dateTime: '2026-12-07T21:00:00.000Z', timeZone: 'America/Bogota' }
    })
    expect(eventoAGoogle({ titulo: 'Viaje', inicio: new Date(2026, 11, 7), fin: new Date(2026, 11, 9), todoElDia: true })).toMatchObject({ start: { date: '2026-12-07' }, end: { date: '2026-12-09' } })
  })

  it('enviar y responder construyen el raw correcto', async () => {
    const llamadas: { ruta: string; opc?: OpcionesPeticion }[] = []
    const api: ClienteApi = {
      pedir: async <T,>(ruta: string, opc?: OpcionesPeticion) => {
        llamadas.push({ ruta, opc })
        if (ruta.includes('/messages/18c2f0a1')) return GMAIL as T
        return {} as T
      }
    }
    const g = crearCorreoGoogle(api, () => ({ email: 'johan@gmail.com' }))
    await g.enviar({ para: ['Ana <ana@empresa.co>'], cc: [], asunto: 'Mañana', cuerpo: 'Nos vemos ¿sí?' })
    const raw = decodificarBase64Url((llamadas[0].opc?.json as { raw: string }).raw).toString('utf8')
    const p = await simpleParser(raw)
    expect(llamadas[0].ruta).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    expect(p.subject).toBe('Mañana')
    expect(p.text?.trim()).toBe('Nos vemos ¿sí?')

    const r = await g.responder('18c2f0a1', 'Recibida, gracias')
    expect(r).toEqual({ para: 'ana@empresa.co', asunto: 'Re: Factura de diciembre' })
    const envio = llamadas.at(-1)!
    expect((envio.opc?.json as { threadId: string }).threadId).toBe('t-1')
    const raw2 = decodificarBase64Url((envio.opc?.json as { raw: string }).raw).toString('utf8')
    expect(raw2).toContain('In-Reply-To: <abc@empresa.co>')
    expect(raw2).toContain('To: "Ana Gómez" <ana@empresa.co>'.replace('"Ana Gómez"', `=?UTF-8?B?${Buffer.from('Ana Gómez').toString('base64')}?=`))
  })

  it('leer marca como leído quitando la etiqueta UNREAD', async () => {
    const pedir = vi.fn(async (ruta: string) => (ruta.endsWith('/modify') ? {} : GMAIL))
    const g = crearCorreoGoogle({ pedir } as unknown as ClienteApi, () => ({ email: 'j@gmail.com' }))
    await g.leer('18c2f0a1', true)
    expect(pedir).toHaveBeenLastCalledWith('https://gmail.googleapis.com/gmail/v1/users/me/messages/18c2f0a1/modify', { method: 'POST', json: { removeLabelIds: ['UNREAD'] } })
  })
})

describe('Microsoft Graph', () => {
  const MSG = {
    id: 'AAMkAG=/x',
    subject: 'Reunión',
    from: { emailAddress: { name: 'Luis', address: 'luis@contoso.com' } },
    receivedDateTime: '2026-12-07T14:00:00Z',
    bodyPreview: 'Hola\r\n  ¿podemos   vernos?',
    isRead: false,
    toRecipients: [{ emailAddress: { name: 'Johan', address: 'johan@outlook.com' } }],
    body: { contentType: 'html', content: '<p>Hola</p><p>¿podemos vernos?</p>' },
    internetMessageId: '<m@contoso>'
  }

  it('mapea mensajes a la forma común', () => {
    expect(mapearMensajeGraph(MSG)).toEqual({
      id: 'AAMkAG=/x',
      de: 'Luis <luis@contoso.com>',
      asunto: 'Reunión',
      fecha: Date.parse('2026-12-07T14:00:00Z'),
      fragmento: 'Hola ¿podemos vernos?',
      noLeido: true
    })
    const c = mapearMensajeGraphCompleto(MSG)
    expect(c.texto).toBe('Hola\n\n¿podemos vernos?')
    expect(c.para).toEqual(['Johan <johan@outlook.com>'])
    expect(c.responderA).toBe('Luis <luis@contoso.com>')
  })

  it('fechas de Graph sin zona se interpretan en UTC', () => {
    expect(instanteGraph({ dateTime: '2026-12-07T20:00:00.0000000', timeZone: 'UTC' })).toBe(Date.parse('2026-12-07T20:00:00Z'))
    const e = mapearEventoGraph({ id: 'e1', subject: 'Comida', start: { dateTime: '2026-12-07T17:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-12-07T18:30:00.0000000', timeZone: 'UTC' }, location: { displayName: 'Centro' } })
    expect(new Date(e.inicio).getHours()).toBe(12) // Bogotá
    expect(e.lugar).toBe('Centro')
    const t = mapearEventoGraph({ id: 'e2', isAllDay: true, start: { dateTime: '2026-12-08T00:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-12-09T00:00:00.0000000', timeZone: 'UTC' } })
    expect(new Date(t.inicio).getDate()).toBe(8)
    expect(new Date(t.inicio).getHours()).toBe(0)
  })

  it('evento nuevo en UTC y búsqueda escapada', () => {
    expect(eventoAGraph({ titulo: 'X', inicio: new Date(2026, 11, 7, 15), fin: new Date(2026, 11, 7, 16), todoElDia: false })).toMatchObject({
      start: { dateTime: '2026-12-07T20:00:00.000', timeZone: 'UTC' }
    })
    expect(consultaGraph('factura "urgente" \\ x')).toBe('"factura urgente x"')
  })

  it('llamadas reales con token, reintento tras 401 y parámetros de Graph', async () => {
    let n = 0
    const respuestas: Record<string, () => Response> = {
      token: () => new Response(JSON.stringify({ access_token: `tok${++n}`, expires_in: 3600 }), { status: 200 }),
      inbox: () => new Response(JSON.stringify({ value: [MSG] }), { status: 200 })
    }
    let primera = true
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/token')) return respuestas.token()
      if (url.includes('mailFolders/inbox/messages')) {
        if (primera) {
          primera = false
          return new Response('{}', { status: 401 })
        }
        expect((init?.headers as Record<string, string>).authorization).toBe('Bearer tok2')
        return respuestas.inbox()
      }
      if (url.includes('calendarView')) return new Response(JSON.stringify({ value: [{ id: 'e', isCancelled: true }, { id: 'f', subject: 'Ok', start: { dateTime: '2026-12-07T15:00:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-07T16:00:00', timeZone: 'UTC' } }] }))
      throw new Error('inesperado ' + url)
    })
    const tokens = new GestorTokens(CONFIG_OAUTH.microsoft, () => ({ clientId: 'app' }), () => 'rt', () => undefined, f as unknown as typeof fetch)
    const api = crearClienteApi('https://graph.microsoft.com/', tokens, f as unknown as typeof fetch, 'Microsoft')
    const lista = await crearCorreoMicrosoft(api).noLeidos(5)
    expect(lista).toHaveLength(1)
    const url = new URL(f.mock.calls.find((c) => String(c[0]).includes('inbox'))![0] as string)
    expect(url.searchParams.get('$filter')).toBe('receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false')
    expect(url.searchParams.get('$top')).toBe('5')
    const ev = await crearCalendarioMicrosoft(api).eventos(new Date(2026, 11, 7), new Date(2026, 11, 9), 10)
    expect(ev.map((e) => e.id)).toEqual(['f'])
  })
})
