import { describe, expect, it } from 'vitest'
import { simpleParser } from 'mailparser'
import {
  asuntoRespuesta,
  codificarBase64Url,
  codificarEncabezado,
  construirMensaje,
  decodificarBase64Url,
  htmlATexto,
  limpiarTexto,
  parsearDirecciones
} from '../../../src/main/cuentas/mime'

describe('base64url', () => {
  it('decodifica sin relleno y con - y _', () => {
    const texto = 'Hola, ¿cómo estás? ñandú 😊 >>> ???'
    const b64url = Buffer.from(texto).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(b64url).toMatch(/[-_]/)
    expect(decodificarBase64Url(b64url).toString('utf8')).toBe(texto)
    expect(codificarBase64Url(texto)).toBe(b64url)
  })
})

describe('encabezados RFC 2047', () => {
  it('deja intacto el ASCII y codifica acentos en UTF-8 base64', () => {
    expect(codificarEncabezado('Reunion manana')).toBe('Reunion manana')
    const c = codificarEncabezado('Reunión mañana')
    expect(c).toBe(`=?UTF-8?B?${Buffer.from('Reunión mañana').toString('base64')}?=`)
  })

  it('parte asuntos largos en palabras de ≤ 75 caracteres sin romper caracteres', () => {
    const asunto = 'Información importante sobre la reunión del año próximo — ñandúes y pingüinos 🐧🐧🐧'
    const c = codificarEncabezado(asunto)
    const palabras = c.split('\r\n ')
    expect(palabras.length).toBeGreaterThan(1)
    for (const p of palabras) expect(p.length).toBeLessThanOrEqual(75)
    const decod = palabras.map((p) => Buffer.from(/=\?UTF-8\?B\?(.*)\?=/.exec(p)![1], 'base64').toString('utf8')).join('')
    expect(decod).toBe(asunto)
  })

  it('impide inyectar encabezados con saltos de línea', () => {
    expect(codificarEncabezado('Hola\r\nBcc: espia@x.com')).toBe('Hola Bcc: espia@x.com')
  })
})

describe('direcciones', () => {
  it('acepta listas con nombres y quita duplicados', () => {
    expect(parsearDirecciones('Ana Pérez <ana@x.com>, b@y.co; ANA@x.com')).toEqual([{ nombre: 'Ana Pérez', email: 'ana@x.com' }, { email: 'b@y.co' }])
  })
  it('rechaza direcciones no válidas', () => {
    expect(() => parsearDirecciones('mamá')).toThrow(/no es una dirección/)
    expect(() => parsearDirecciones('a@b')).toThrow()
  })
})

describe('mensaje RFC 5322 para Gmail', () => {
  it('construye un correo UTF-8 que mailparser lee igual (acentos en asunto, nombre y cuerpo)', async () => {
    const raw = construirMensaje({
      de: { email: 'yo@gmail.com' },
      para: [{ nombre: 'José Núñez', email: 'jose@x.com' }],
      cc: [{ email: 'c@x.com' }],
      asunto: 'Confirmación de la reunión',
      cuerpo: 'Hola José:\nNos vemos mañana a las 3.\n¡Saludos!',
      fecha: new Date(Date.UTC(2026, 11, 7, 14, 0, 0))
    })
    expect(raw).toMatch(/^From: yo@gmail\.com\r\n/)
    expect(raw).toContain(`To: =?UTF-8?B?${Buffer.from('José Núñez').toString('base64')}?= <jose@x.com>\r\n`)
    expect(raw).toContain('Subject: =?UTF-8?B?')
    expect(raw).toContain('Content-Type: text/plain; charset=UTF-8\r\n')
    expect(raw).toContain('Content-Transfer-Encoding: base64\r\n')
    expect(raw).not.toMatch(/[^\r]\n/) // solo CRLF
    const p = await simpleParser(raw)
    expect(p.subject).toBe('Confirmación de la reunión')
    expect(p.text?.trim()).toBe('Hola José:\nNos vemos mañana a las 3.\n¡Saludos!')
    expect(p.to && !Array.isArray(p.to) ? p.to.value[0] : null).toEqual({ name: 'José Núñez', address: 'jose@x.com' })
    expect(p.cc && !Array.isArray(p.cc) ? p.cc.value[0].address : null).toBe('c@x.com')
  })

  it('respuestas: In-Reply-To y References encadenados', () => {
    const raw = construirMensaje({
      de: { email: 'yo@gmail.com' },
      para: [{ email: 'ana@x.com' }],
      asunto: asuntoRespuesta('Factura'),
      cuerpo: 'Recibido',
      inReplyTo: '<m2@x.com>',
      references: '<m1@x.com> <m2@x.com>'
    })
    expect(raw).toContain('Subject: Re: Factura\r\n')
    expect(raw).toContain('In-Reply-To: <m2@x.com>\r\n')
    expect(raw).toContain('References: <m1@x.com> <m2@x.com>\r\n')
    expect(asuntoRespuesta('RE: Hola')).toBe('RE: Hola')
  })
})

describe('HTML a texto', () => {
  it('quita estilos, scripts y etiquetas, decodifica entidades y conserva párrafos', () => {
    const html = `<html><head><style>p{color:red}</style><title>x</title></head><body>
      <script>alert(1)</script><p>Hola&nbsp;Juan,</p><p>Tu pedido &#8470; 5 est&aacute; <b>listo</b>.</p>
      <ul><li>Uno</li><li>Dos</li></ul><img src="https://rastreo/pixel.gif"><!-- comentario --></body></html>`
    expect(htmlATexto(html)).toBe('Hola Juan,\n\nTu pedido № 5 está listo.\n\n• Uno\n• Dos')
  })
  it('elimina caracteres invisibles que pueden esconder texto', () => {
    expect(limpiarTexto('a​b‮c\u0007d')).toBe('abcd')
  })
})
