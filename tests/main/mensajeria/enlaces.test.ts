import { describe, expect, it } from 'vitest'
import { urlTelegramEscritorio, urlTelegramWeb, urlWhatsAppEscritorio, urlWhatsAppWeb } from '../../../src/main/mensajeria/enlaces'
import { uriBusquedaSpotify, urlBusquedaSpotifyWeb, urlBusquedaYouTube, urlVideoYouTube } from '../../../src/main/musica/enlaces'

describe('enlaces profundos de mensajería', () => {
  it('WhatsApp Desktop: teléfono sin + y texto codificado (acentos, emoji, saltos de línea)', () => {
    const url = urlWhatsAppEscritorio('+573001234567', 'Hola mamá 😘\n¿Cómo estás? & #1')
    expect(url).toBe('whatsapp://send?phone=573001234567&text=Hola%20mam%C3%A1%20%F0%9F%98%98%0A%C2%BFC%C3%B3mo%20est%C3%A1s%3F%20%26%20%231')
    expect(new URL(url).searchParams.get('text')).toBe('Hola mamá 😘\n¿Cómo estás? & #1')
    expect(new URL(url).searchParams.get('phone')).toBe('573001234567')
  })

  it('normaliza CRLF a LF', () => {
    expect(urlWhatsAppEscritorio('+573001234567', 'a\r\nb')).toContain('text=a%0Ab')
  })

  it('no permite inyectar parámetros', () => {
    const url = urlWhatsAppWeb('+573001234567', 'x&phone=999&text=y')
    const p = new URL(url).searchParams
    expect(p.getAll('phone')).toEqual(['573001234567'])
    expect(p.get('text')).toBe('x&phone=999&text=y')
    expect(url.startsWith('https://web.whatsapp.com/send?phone=573001234567&text=')).toBe(true)
  })

  it('sin texto no añade el parámetro', () => {
    expect(urlWhatsAppEscritorio('+573001234567')).toBe('whatsapp://send?phone=573001234567')
  })

  it('rechaza teléfonos no válidos', () => {
    expect(() => urlWhatsAppEscritorio('+57', 'x')).toThrow()
    expect(() => urlWhatsAppEscritorio('abc', 'x')).toThrow()
  })

  it('Telegram: usuario o teléfono, escritorio y web', () => {
    expect(urlTelegramEscritorio({ usuario: '@pepe_123' })).toBe('tg://resolve?domain=pepe_123')
    expect(urlTelegramEscritorio({ telefono: '+573001234567' })).toBe('tg://resolve?phone=573001234567')
    expect(urlTelegramWeb({ usuario: 'pepe_123' })).toBe('https://t.me/pepe_123')
    expect(urlTelegramWeb({ telefono: '+573001234567' })).toBe('https://t.me/+573001234567')
    expect(() => urlTelegramEscritorio({ usuario: 'pepe&x=1' })).toThrow()
    expect(() => urlTelegramEscritorio({})).toThrow()
  })
})

describe('enlaces de música', () => {
  it('codifica la búsqueda', () => {
    expect(urlBusquedaYouTube('Canción ñandú & co')).toBe('https://www.youtube.com/results?search_query=Canci%C3%B3n%20%C3%B1and%C3%BA%20%26%20co&sp=EgIQAQ%253D%253D')
    expect(uriBusquedaSpotify('Bad Bunny: Tití')).toBe('spotify:search:Bad%20Bunny%3A%20Tit%C3%AD')
    expect(urlBusquedaSpotifyWeb('a/b?c')).toBe('https://open.spotify.com/search/a%2Fb%3Fc')
  })

  it('valida el id del vídeo', () => {
    expect(urlVideoYouTube('dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(urlVideoYouTube('dQw4w9WgXcQ', 'youtube_music')).toBe('https://music.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(() => urlVideoYouTube('x&list=1')).toThrow()
  })
})
