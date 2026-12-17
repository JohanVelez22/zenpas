import { describe, expect, it } from 'vitest'
import { readSse, SseParser } from '../../../src/main/cerebro/sse'
import { sseResponse } from './utilidades'

describe('SseParser', () => {
  it('parsea eventos completos', () => {
    const p = new SseParser()
    const evs = p.feed('data: {"a":1}\n\ndata: {"a":2}\n\n')
    expect(evs.map((e) => e.data)).toEqual(['{"a":1}', '{"a":2}'])
    expect(evs[0]!.event).toBe('message')
  })

  it('une eventos partidos en varios fragmentos (incluso a mitad de palabra)', () => {
    const p = new SseParser()
    const full = 'event: content_block_delta\ndata: {"texto":"hola mundo"}\n\n'
    const out = []
    for (const ch of full) out.push(...p.feed(ch))
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({ event: 'content_block_delta', data: '{"texto":"hola mundo"}' })
  })

  it('soporta \\r\\n partido entre fragmentos', () => {
    const p = new SseParser()
    const a = p.feed('data: uno\r')
    const b = p.feed('\n\r\ndata: dos\r\n\r\n')
    expect([...a, ...b].map((e) => e.data)).toEqual(['uno', 'dos'])
  })

  it('une varias líneas data y descarta comentarios', () => {
    const p = new SseParser()
    const evs = p.feed(': keep-alive\n\ndata: a\ndata: b\nid: 7\n\n')
    expect(evs).toEqual([{ event: 'message', data: 'a\nb', id: '7' }])
  })

  it('decodifica UTF-8 partido entre bytes', () => {
    const p = new SseParser()
    const bytes = new TextEncoder().encode('data: canción ñ\n\n')
    const out = []
    for (let i = 0; i < bytes.length; i++) out.push(...p.feed(bytes.slice(i, i + 1)))
    expect(out[0]!.data).toBe('canción ñ')
  })

  it('flush emite el último evento sin línea en blanco final', () => {
    const p = new SseParser()
    expect(p.feed('data: [DONE]')).toEqual([])
    expect(p.flush().map((e) => e.data)).toEqual(['[DONE]'])
  })

  it('readSse lee un cuerpo de respuesta en streaming', async () => {
    const res = sseResponse(['data: {"x"', ':1}\n', '\ndata: fin\n\n'])
    const seen: string[] = []
    let activity = 0
    for await (const ev of readSse(res.body!, () => activity++)) seen.push(ev.data)
    expect(seen).toEqual(['{"x":1}', 'fin'])
    expect(activity).toBeGreaterThan(0)
  })
})
