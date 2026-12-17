import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRemoteControl, type RemoteControl } from '../../../src/main/remoto'
import { crearAlmacen } from '../../../src/main/remoto/almacen'
import { dividirMensaje, MAX_TELEGRAM, SECRETO_TELEGRAM, usuarioAutorizado } from '../../../src/main/remoto/telegram'
import { crearAjustes, interfacesFalsas } from './ayudas'

const TOKEN = '123456:ABC-def_ghi'

/** API de Telegram falsa: cola de updates, registro de llamadas y fallos programables */
function telegramFalso() {
  const cola: any[] = []
  const llamadas: { metodo: string; cuerpo: any }[] = []
  const fallos: (number | 'red')[] = []
  let siguienteId = 100
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('/file/bot')) return new Response(new Uint8Array([79, 103, 103, 83, 1, 2, 3]), { status: 200 })
    const metodo = u.split('/').pop()!
    const cuerpo = init?.body ? JSON.parse(String(init.body)) : {}
    llamadas.push({ metodo, cuerpo })
    const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 })
    if (metodo === 'getMe') return ok({ id: 1, is_bot: true, username: 'mi_zenpas_bot' })
    if (metodo === 'getUpdates') {
      const f = fallos.shift()
      if (f === 'red') throw new TypeError('fetch failed')
      if (typeof f === 'number') return new Response(JSON.stringify({ ok: false, error_code: f, description: 'Unauthorized' }), { status: f })
      if (!cola.length) {
        // long polling: espera un poco (o hasta que se aborte)
        await new Promise<void>((r) => {
          const t = setTimeout(r, 30)
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t)
            r()
          })
        })
        if (init?.signal?.aborted) throw new DOMException('abortado', 'AbortError')
        return ok([])
      }
      return ok(cola.splice(0))
    }
    if (metodo === 'getFile') return ok({ file_id: cuerpo.file_id, file_path: 'voice/file_1.oga', file_size: 7 })
    return ok(true)
  })
  const mensaje = (from: { id: number; username?: string; first_name?: string }, extra: Record<string, unknown>) =>
    cola.push({ update_id: siguienteId++, message: { message_id: siguienteId, chat: { id: from.id, type: 'private' }, from, ...extra } })
  const enviados = (chat?: number) => llamadas.filter((l) => l.metodo === 'sendMessage' && (chat === undefined || l.cuerpo.chat_id === chat)).map((l) => l.cuerpo.text as string)
  return { fetchMock, cola, llamadas, fallos, mensaje, enviados }
}

async function hasta(cond: () => boolean, ms = 3000): Promise<void> {
  const fin = Date.now() + ms
  while (!cond() && Date.now() < fin) await new Promise((r) => setTimeout(r, 10))
  if (!cond()) throw new Error('la condición no se cumplió a tiempo')
}

let remoto: RemoteControl | null = null
afterEach(async () => {
  await remoto?.stop()
  remoto = null
})

function montar(op: { permitidos?: string[]; respuesta?: string; transcribir?: (a: Buffer, m: string) => Promise<string>; dataDir?: string } = {}) {
  const tg = telegramFalso()
  const ajustes = crearAjustes({ telegramEnabled: true, telegramAllowedUsers: op.permitidos ?? [] }, { [SECRETO_TELEGRAM]: TOKEN })
  const dataDir = op.dataDir ?? ajustes.dataDir
  const logs: string[] = []
  let n = 0
  const send = vi.fn(async (c: string | null, _t: string) => {
    const id = c ?? `conv-${++n}`
    // el cerebro responde por eventos, después de resolver send
    setTimeout(() => {
      yo.onBrainEvent({ type: 'start', conversationId: id, messageId: 'm' })
      yo.onBrainEvent({ type: 'end', conversationId: id, message: { id: 'm', role: 'assistant', content: op.respuesta ?? 'Respuesta de Zenpas', createdAt: 1 } })
    }, 5)
    return { conversationId: id }
  })
  const yo: RemoteControl = createRemoteControl({
    settings: ajustes,
    dataDir,
    brain: { send },
    transcribir: op.transcribir,
    log: (_n, m) => logs.push(m),
    _fetch: tg.fetchMock as any,
    _interfaces: interfacesFalsas
  })
  remoto = yo
  return { tg, ajustes, send, logs, remoto: yo, dataDir }
}

describe('utilidades de Telegram', () => {
  it('divide mensajes largos en trozos de 4096 como mucho', () => {
    expect(dividirMensaje('hola')).toEqual(['hola'])
    const parrafos = Array.from({ length: 30 }, (_, i) => `Párrafo ${i} ` + 'x'.repeat(300)).join('\n\n')
    const partes = dividirMensaje(parrafos)
    expect(partes.length).toBeGreaterThan(1)
    for (const p of partes) expect(p.length).toBeLessThanOrEqual(MAX_TELEGRAM)
    expect(partes.join('\n\n')).toBe(parrafos)
    const sinEspacios = 'y'.repeat(10_000)
    const p2 = dividirMensaje(sinEspacios)
    expect(p2.map((p) => p.length)).toEqual([4096, 4096, 1808])
    // no parte emojis por la mitad
    const emojis = '😀'.repeat(3000)
    for (const p of dividirMensaje(emojis)) expect(p.length).toBeLessThanOrEqual(MAX_TELEGRAM), expect(p).not.toMatch(/^[\udc00-\udfff]/)
  })

  it('autoriza por id numérico o @usuario', () => {
    expect(usuarioAutorizado(['111'], { id: 111 })).toBe(true)
    expect(usuarioAutorizado(['111'], { id: 112 })).toBe(false)
    expect(usuarioAutorizado(['@Johan'], { id: 5, username: 'johan' })).toBe(true)
    expect(usuarioAutorizado(['johan'], { id: 5, username: 'Johan' })).toBe(true)
    expect(usuarioAutorizado(['@johan'], { id: 5 })).toBe(false)
    expect(usuarioAutorizado([''], { id: 5 })).toBe(false)
    expect(usuarioAutorizado(['5'], undefined)).toBe(false)
  })
})

describe('bot de Telegram', () => {
  it('se conecta y muestra el nombre del bot', async () => {
    const { remoto: r } = montar()
    r.start()
    await hasta(() => r.status().telegram.running)
    expect(r.status().telegram.botName).toBe('@mi_zenpas_bot')
  })

  it('a quien no está autorizado le responde «No autorizado» y lo registra', async () => {
    const { remoto: r, tg, send, logs } = montar({ permitidos: ['999'] })
    tg.mensaje({ id: 42, username: 'intruso' }, { text: 'borra todo' })
    r.start()
    await hasta(() => tg.enviados(42).length > 0)
    expect(tg.enviados(42)).toEqual(['No autorizado.'])
    expect(send).not.toHaveBeenCalled()
    expect(logs.some((l) => l.includes('42') && l.includes('rechazado'))).toBe(true)
  })

  it('/vincular con el código autoriza al usuario y luego conversa', async () => {
    const { remoto: r, tg, send, ajustes } = montar()
    const p = await r.pair()
    tg.mensaje({ id: 7, first_name: 'Johan' }, { text: '/vincular 000' })
    r.start()
    await hasta(() => tg.enviados(7).length > 0)
    expect(tg.enviados(7)[0]).toMatch(/incorrecto/i)
    expect(ajustes.get().remote.telegramAllowedUsers).toEqual([])
    tg.mensaje({ id: 7, first_name: 'Johan' }, { text: `/vincular ${p.code}` })
    await hasta(() => tg.enviados(7).length > 1)
    expect(tg.enviados(7)[1]).toMatch(/autorizada/)
    expect(ajustes.get().remote.telegramAllowedUsers).toEqual(['7'])
    // el código es de un solo uso
    tg.mensaje({ id: 8 }, { text: `/vincular ${p.code}` })
    await hasta(() => tg.enviados(8).length > 0)
    expect(ajustes.get().remote.telegramAllowedUsers).toEqual(['7'])
    // ya autorizado: texto → cerebro → respuesta del evento end
    tg.mensaje({ id: 7 }, { text: 'qué hora es' })
    await hasta(() => tg.enviados(7).includes('Respuesta de Zenpas'))
    expect(send).toHaveBeenCalledWith(null, 'qué hora es')
    expect(tg.llamadas.some((l) => l.metodo === 'sendChatAction' && l.cuerpo.action === 'typing')).toBe(true)
    // la conversación del chat se mantiene
    tg.mensaje({ id: 7 }, { text: 'y mañana' })
    await hasta(() => send.mock.calls.length === 2)
    expect(send).toHaveBeenLastCalledWith('conv-1', 'y mañana')
  })

  it('divide las respuestas de más de 4096 caracteres', async () => {
    const largo = 'palabra '.repeat(1500).trim()
    const { remoto: r, tg } = montar({ permitidos: ['@johan'], respuesta: largo })
    tg.mensaje({ id: 9, username: 'Johan' }, { text: 'cuéntame algo largo' })
    r.start()
    await hasta(() => tg.enviados(9).length >= 3)
    const partes = tg.enviados(9)
    expect(partes.every((p) => p.length <= 4096)).toBe(true)
    expect(partes.join(' ')).toBe(largo)
  })

  it('persiste el offset y no reprocesa actualizaciones al reiniciar', async () => {
    const m = montar({ permitidos: ['5'] })
    m.tg.mensaje({ id: 5 }, { text: 'uno' })
    m.tg.mensaje({ id: 5 }, { text: 'dos' })
    m.remoto.start()
    await hasta(() => m.send.mock.calls.length === 2)
    await hasta(() => m.tg.llamadas.filter((l) => l.metodo === 'getUpdates').some((l) => l.cuerpo.offset === 102))
    expect(crearAlmacen(m.dataDir).datos().telegramOffset).toBe(102)
    await m.remoto.stop()
    // otra instancia con la misma carpeta de datos continúa desde el offset guardado
    const n = montar({ permitidos: ['5'], dataDir: m.dataDir })
    n.remoto.start()
    await hasta(() => n.tg.llamadas.some((l) => l.metodo === 'getUpdates'))
    expect(n.tg.llamadas.find((l) => l.metodo === 'getUpdates')!.cuerpo.offset).toBe(102)
    expect(n.send).not.toHaveBeenCalled()
  })

  it('transcribe notas de voz y las envía al cerebro', async () => {
    const transcribir = vi.fn(async () => 'apaga la música')
    const { remoto: r, tg, send } = montar({ permitidos: ['5'], transcribir })
    tg.mensaje({ id: 5 }, { voice: { file_id: 'abc', mime_type: 'audio/ogg', duration: 2, file_size: 7 } })
    r.start()
    await hasta(() => tg.enviados(5).includes('Respuesta de Zenpas'))
    expect(transcribir).toHaveBeenCalledWith(expect.any(Buffer), 'audio/ogg')
    expect(send).toHaveBeenCalledWith(null, 'apaga la música')
    expect(tg.enviados(5)[0]).toContain('apaga la música')
  })

  it('sin transcripción, la nota de voz recibe un aviso', async () => {
    const { remoto: r, tg, send } = montar({ permitidos: ['5'] })
    tg.mensaje({ id: 5 }, { voice: { file_id: 'abc' } })
    r.start()
    await hasta(() => tg.enviados(5).length > 0)
    expect(tg.enviados(5)[0]).toMatch(/no está configurada/)
    expect(send).not.toHaveBeenCalled()
  })

  it('/start muestra la ayuda y recuerda que lo peligroso se aprueba en el PC', async () => {
    const { remoto: r, tg } = montar({ permitidos: ['5'] })
    tg.mensaje({ id: 5 }, { text: '/start' })
    r.start()
    await hasta(() => tg.enviados(5).length > 0)
    expect(tg.enviados(5)[0]).toMatch(/\/vincular/)
    expect(tg.enviados(5)[0]).toMatch(/pantalla del PC/)
  })

  it('reintenta tras cortes de red y marca el token inválido', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 5 })
    try {
      const { remoto: r, tg } = montar({ permitidos: ['5'] })
      tg.fallos.push('red', 'red')
      r.start()
      await hasta(() => tg.llamadas.filter((l) => l.metodo === 'getUpdates').length >= 1)
      await hasta(() => Boolean(r.status().telegram.error))
      expect(r.status().telegram.error).toMatch(/Reintentando/)
      await vi.advanceTimersByTimeAsync(4000)
      await hasta(() => tg.llamadas.filter((l) => l.metodo === 'getUpdates').length >= 3)
      await hasta(() => !r.status().telegram.error)
      expect(r.status().telegram.running).toBe(true)
      tg.fallos.push(401)
      await hasta(() => /no es válido/.test(r.status().telegram.error ?? ''))
      expect(r.status().telegram.running).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stop() detiene el sondeo', async () => {
    const { remoto: r, tg } = montar()
    r.start()
    await hasta(() => tg.llamadas.some((l) => l.metodo === 'getUpdates'))
    await r.stop()
    const antes = tg.llamadas.length
    await new Promise((res) => setTimeout(res, 120))
    expect(tg.llamadas.length).toBe(antes)
    expect(r.status().telegram.running).toBe(false)
  })
})
