/**
 * Parser de Server-Sent Events (SSE) incremental y tolerante a fragmentos partidos
 * (un evento puede llegar cortado en mitad de una línea o incluso de un carácter UTF-8).
 */

export interface SseEvent {
  /** nombre del evento (campo "event:"), "message" si no se indica */
  event: string
  /** datos (líneas "data:" unidas con \n) */
  data: string
  id?: string
}

export class SseParser {
  private buffer = ''
  private dataLines: string[] = []
  private eventName = ''
  private lastId: string | undefined
  private readonly decoder = new TextDecoder('utf-8')

  /** Alimenta el parser con un fragmento (texto o bytes) y devuelve los eventos completos. */
  feed(chunk: string | Uint8Array): SseEvent[] {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    const events: SseEvent[] = []
    let start = 0
    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer[i]
      if (ch !== '\n' && ch !== '\r') continue
      // un \r al final del buffer puede ir seguido de \n en el próximo fragmento: esperamos
      if (ch === '\r' && i === this.buffer.length - 1) break
      const line = this.buffer.slice(start, i)
      if (ch === '\r' && this.buffer[i + 1] === '\n') i++
      start = i + 1
      const ev = this.processLine(line)
      if (ev) events.push(ev)
    }
    this.buffer = this.buffer.slice(start)
    return events
  }

  /** Vacía lo pendiente al terminar el stream (por si falta la línea en blanco final). */
  flush(): SseEvent[] {
    const tail = this.decoder.decode()
    if (tail) this.buffer += tail
    const events: SseEvent[] = []
    if (this.buffer.length) {
      const ev = this.processLine(this.buffer.replace(/\r$/, ''))
      this.buffer = ''
      if (ev) events.push(ev)
    }
    const last = this.dispatch()
    if (last) events.push(last)
    return events
  }

  private processLine(line: string): SseEvent | null {
    if (line === '') return this.dispatch()
    if (line.startsWith(':')) return null // comentario / keep-alive
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    switch (field) {
      case 'data':
        this.dataLines.push(value)
        break
      case 'event':
        this.eventName = value
        break
      case 'id':
        this.lastId = value
        break
      default:
        break // retry y campos desconocidos se ignoran
    }
    return null
  }

  private dispatch(): SseEvent | null {
    if (this.dataLines.length === 0) {
      this.eventName = ''
      return null
    }
    const ev: SseEvent = { event: this.eventName || 'message', data: this.dataLines.join('\n') }
    if (this.lastId !== undefined) ev.id = this.lastId
    this.dataLines = []
    this.eventName = ''
    return ev
  }
}

/**
 * Lee un cuerpo de respuesta SSE y entrega cada evento. `onActivity` se llama con cada fragmento
 * recibido (sirve para reiniciar el temporizador de inactividad).
 */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
  onActivity?: () => void
): AsyncGenerator<SseEvent, void, undefined> {
  const parser = new SseParser()
  const reader = body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      onActivity?.()
      if (value) for (const ev of parser.feed(value)) yield ev
    }
    for (const ev of parser.flush()) yield ev
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* ya cerrado */
    }
    reader.releaseLock()
  }
}
