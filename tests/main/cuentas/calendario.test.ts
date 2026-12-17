import { beforeAll, describe, expect, it, vi } from 'vitest'
import { desescaparTexto, escaparTexto, parsearDuracion, parsearICal, plegarLinea, serializarEvento } from '../../../src/main/cuentas/ical'
import { crearCalendarioCalDav, extraerRespuestasMultistatus, validarUrlCalDav } from '../../../src/main/cuentas/caldav'

beforeAll(() => {
  process.env.TZ = 'America/Bogota'
})

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Madrid',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:1@x',
  'DTSTART;TZID=Europe/Madrid:20261207T100000',
  'DTEND;TZID=Europe/Madrid:20261207T113000',
  'SUMMARY:Llamada con Madrid\\, equipo',
  'DESCRIPTION:Línea 1\\nLínea 2 con una descripción muy larga que se pliega en',
  '  varias líneas',
  'LOCATION:Sala 3\\; piso 2',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'DESCRIPTION:Recordatorio',
  'END:VALARM',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:2@x',
  'DTSTART:20261207T200000Z',
  'DURATION:PT45M',
  'SUMMARY:Dentista',
  'RRULE:FREQ=WEEKLY',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:3@x',
  'DTSTART;VALUE=DATE:20261208',
  'SUMMARY:Cumpleaños de Ana',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:4@x',
  'DTSTART:20261209T080000',
  'DTEND:20261209T090000',
  'SUMMARY:Flotante',
  'STATUS:CANCELLED',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n')

describe('iCalendar', () => {
  it('lee VEVENT con TZID, UTC, todo el día, duración, plegado y escapes; ignora VALARM', () => {
    const ev = parsearICal(ICS)
    expect(ev).toHaveLength(4)
    expect(ev[0]).toMatchObject({
      uid: '1@x',
      titulo: 'Llamada con Madrid, equipo',
      inicio: Date.parse('2026-12-07T09:00:00Z'),
      fin: Date.parse('2026-12-07T10:30:00Z'),
      lugar: 'Sala 3; piso 2',
      descripcion: 'Línea 1\nLínea 2 con una descripción muy larga que se pliega en varias líneas',
      todoElDia: false,
      recurrente: false
    })
    expect(ev[1]).toMatchObject({ titulo: 'Dentista', inicio: Date.parse('2026-12-07T20:00:00Z'), fin: Date.parse('2026-12-07T20:45:00Z'), recurrente: true })
    expect(ev[2].todoElDia).toBe(true)
    expect(new Date(ev[2].inicio).getDate()).toBe(8)
    expect(ev[2].fin - ev[2].inicio).toBe(86_400_000)
    // flotante: hora local (Bogotá, UTC-5)
    expect(ev[3].inicio).toBe(Date.parse('2026-12-09T13:00:00Z'))
    expect(ev[3].estado).toBe('CANCELLED')
  })

  it('duraciones', () => {
    expect(parsearDuracion('PT1H30M')).toBe(5_400_000)
    expect(parsearDuracion('P1D')).toBe(86_400_000)
    expect(parsearDuracion('P1W')).toBe(7 * 86_400_000)
  })

  it('escapa y desescapa texto', () => {
    const t = 'a, b; c\\d\nnueva'
    expect(escaparTexto(t)).toBe('a\\, b\\; c\\\\d\\nnueva')
    expect(desescaparTexto(escaparTexto(t))).toBe(t)
  })

  it('pliega a 75 octetos sin partir caracteres UTF-8', () => {
    const linea = 'SUMMARY:' + 'ñ'.repeat(60)
    const plegada = plegarLinea(linea)
    for (const l of plegada.split('\r\n')) expect(Buffer.byteLength(l, 'utf8')).toBeLessThanOrEqual(75)
    expect(plegada.replace(/\r\n /g, '')).toBe(linea)
  })

  it('serializa un evento y se vuelve a leer igual', () => {
    const ics = serializarEvento(
      { uid: 'u-1', titulo: 'Cena, con amigos; ñ', inicio: new Date(2026, 11, 7, 19, 0), fin: new Date(2026, 11, 7, 21, 0), todoElDia: false, lugar: 'Casa', descripcion: 'Traer\npostre' },
      new Date(Date.UTC(2026, 11, 1))
    )
    expect(ics).toContain('DTSTART:20261208T000000Z\r\n')
    expect(ics).toContain('DTSTAMP:20261201T000000Z\r\n')
    expect(ics).toContain('SUMMARY:Cena\\, con amigos\\; ñ\r\n')
    const [e] = parsearICal(ics)
    expect(e).toMatchObject({ uid: 'u-1', titulo: 'Cena, con amigos; ñ', lugar: 'Casa', descripcion: 'Traer\npostre', inicio: new Date(2026, 11, 7, 19).getTime() })
    const dia = serializarEvento({ uid: 'u-2', titulo: 'Viaje', inicio: new Date(2026, 11, 7), fin: new Date(2026, 11, 8), todoElDia: true })
    expect(dia).toContain('DTSTART;VALUE=DATE:20261207\r\nDTEND;VALUE=DATE:20261208')
  })
})

describe('CalDAV', () => {
  const XML = `<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:response><D:href>/cal/johan/personal/abc.ics</D:href><D:propstat><D:prop><D:getetag>"1"</D:getetag>
  <C:calendar-data>BEGIN:VCALENDAR&#13;
BEGIN:VEVENT&#13;
UID:abc&#13;
DTSTART:20261207T150000Z&#13;
DTEND:20261207T160000Z&#13;
SUMMARY:Revisión &amp; firma&#13;
END:VEVENT&#13;
END:VCALENDAR&#13;
</C:calendar-data></D:prop></D:propstat></D:response>
  <D:response><D:href>/cal/johan/personal/def.ics</D:href><D:propstat><D:prop>
  <C:calendar-data><![CDATA[BEGIN:VCALENDAR
BEGIN:VEVENT
UID:def
DTSTART:20261207T130000Z
DTEND:20261207T140000Z
SUMMARY:Antes <primero>
END:VEVENT
END:VCALENDAR]]></C:calendar-data></D:prop></D:propstat></D:response>
</D:multistatus>`

  it('extrae href y calendar-data de multistatus (entidades y CDATA)', () => {
    const r = extraerRespuestasMultistatus(XML)
    expect(r.map((x) => x.href)).toEqual(['/cal/johan/personal/abc.ics', '/cal/johan/personal/def.ics'])
    expect(r[0].datos).toContain('SUMMARY:Revisión & firma')
    expect(r[1].datos).toContain('SUMMARY:Antes <primero>')
  })

  it('REPORT calendar-query con Basic auth y eventos ordenados', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(XML, { status: 207 }))
    const cal = crearCalendarioCalDav({ url: 'https://dav.ejemplo.com/cal/johan/personal', usuario: 'johan@ejemplo.com', contrasena: () => 'clave-app', fetch: f as unknown as typeof fetch })
    const ev = await cal.eventos(new Date(Date.UTC(2026, 11, 7)), new Date(Date.UTC(2026, 11, 8)), 10)
    expect(ev.map((e) => e.titulo)).toEqual(['Antes <primero>', 'Revisión & firma'])
    expect(ev[0].id).toBe('/cal/johan/personal/def.ics')
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://dav.ejemplo.com/cal/johan/personal/')
    expect(init?.method).toBe('REPORT')
    const h = init?.headers as Record<string, string>
    expect(h.depth).toBe('1')
    expect(h.authorization).toBe('Basic ' + Buffer.from('johan@ejemplo.com:clave-app').toString('base64'))
    expect(String(init?.body)).toContain('<c:time-range start="20261207T000000Z" end="20261208T000000Z"/>')
  })

  it('crea con PUT de un .ics y no deja borrar fuera de la colección', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(null, { status: 201 }))
    const cal = crearCalendarioCalDav({ url: 'https://dav.ejemplo.com/cal/johan/personal/', usuario: 'u', contrasena: () => 'p', fetch: f as unknown as typeof fetch })
    const c = await cal.crear({ titulo: 'Nuevo', inicio: new Date(2026, 11, 7, 9), fin: new Date(2026, 11, 7, 10), todoElDia: false })
    const [url, init] = f.mock.calls[0]
    expect(url).toMatch(/^https:\/\/dav\.ejemplo\.com\/cal\/johan\/personal\/[0-9a-f-]{36}\.ics$/)
    expect(init?.method).toBe('PUT')
    expect((init?.headers as Record<string, string>)['if-none-match']).toBe('*')
    expect(String(init?.body)).toContain('SUMMARY:Nuevo')
    expect(c.id).toMatch(/^\/cal\/johan\/personal\/.+\.ics$/)
    await cal.borrar(c.id)
    expect(f.mock.calls[1][1]?.method).toBe('DELETE')
    await expect(cal.borrar('https://atacante.com/cal/johan/personal/x.ics')).rejects.toThrow(/no pertenece/)
    await expect(cal.borrar('/cal/otro/x.ics')).rejects.toThrow(/no pertenece/)
    await expect(cal.borrar('/cal/johan/personal/../../otro/x.ics')).rejects.toThrow(/no pertenece/)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('exige https', () => {
    expect(() => validarUrlCalDav('http://dav.ejemplo.com/cal/')).toThrow(/https/)
    expect(validarUrlCalDav('https://caldav.icloud.com/123/calendars/home').toString()).toBe('https://caldav.icloud.com/123/calendars/home/')
  })
})
