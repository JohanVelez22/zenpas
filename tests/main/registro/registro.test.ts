import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { LogEntry, ToolCall, ToolResult } from '@shared/types'
import type { ToolContext } from '../../../src/main/contratos'
import {
  createRegistro,
  describirArgumentos,
  errorADetalle,
  instalarCapturaGlobal,
  instrumentarHerramientas,
  mensajeDeError,
  registrarEventoCerebro,
  type ConsolaCaptura,
  type OpcionesRegistro,
  type ProcesoCaptura
} from '../../../src/main/registro'

const carpeta = (): string => mkdtempSync(join(tmpdir(), 'zenpas-registro-'))

/** reloj controlado: cada llamada avanza 10 ms */
function reloj(inicio = Date.UTC(2026, 11, 7, 15, 0, 0)): () => number {
  let t = inicio
  return () => (t += 10)
}

const montar = (opts: OpcionesRegistro = {}, dir = carpeta()) => ({
  dir,
  r: createRegistro(dir, { ahora: reloj(), esperaEscritura: 5, ventanaDuplicados: 0, infoSistema: () => ['Sistema: Windows 11 (compilación 22631) · x64'], ...opts })
})

const lineas = (archivo: string): LogEntry[] =>
  readFileSync(archivo, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LogEntry)

describe('createRegistro', () => {
  it('registra entradas con atajos y las persiste en JSON Lines', async () => {
    const { dir, r } = montar()
    r.info('voz', 'Micrófono listo')
    r.aviso('Mensajería', 'WhatsApp tardó en abrir')
    r.error('cerebro', 'OpenRouter respondió 401', new Error('Unauthorized'))
    r.debug('herramientas', 'abrir_app correcta')
    await r.flush()
    expect(r.folder).toBe(join(dir, 'registro'))
    expect(r.archivo).toBe(join(dir, 'registro', 'zenpas.log'))
    const guardadas = lineas(r.archivo)
    expect(guardadas.map((e) => e.level)).toEqual(['info', 'aviso', 'error', 'debug'])
    expect(guardadas[1].source).toBe('mensajeria')
    expect(guardadas[2].detail).toContain('Error: Unauthorized')
    expect(guardadas[2].detail).toMatch(/at .*registro\.test\.ts/)
  })

  it('agrupa las escrituras: una ráfaga produce una sola escritura', async () => {
    const { r } = montar({ esperaEscritura: 30 })
    for (let i = 0; i < 50; i++) r.info('voz', `evento ${i}`)
    expect(existsSync(r.archivo)).toBe(false)
    await r.flush()
    expect(lineas(r.archivo)).toHaveLength(50)
  })

  it('nunca guarda secretos, ni en el mensaje ni en el detalle', async () => {
    const { r } = montar()
    const err = Object.assign(new Error('fallo con Bearer abcdefghijklmnop'), { apiKey: 'sk-proj-abcdefghijklmnopqrst', status: 401 })
    r.error('cerebro', 'clave sk-or-v1-0123456789abcdef0123456789abcdef rechazada', err)
    r.info('remoto', 'bot 7123456789:AAHk3J_x-9YqZr0aB1cD2eF3gH4iJ5kL6mN conectado')
    await r.flush()
    const crudo = readFileSync(r.archivo, 'utf8')
    expect(crudo).not.toMatch(/0123456789abcdef0123|abcdefghijklmnop|AAHk3J|sk-proj-abc/)
    expect(crudo).toContain('\\"status\\":401')
  })

  it('rota al superar maxBytes y conserva como mucho maxArchivos', async () => {
    const { r } = montar({ maxBytes: 2000, maxArchivos: 3 })
    for (let lote = 0; lote < 12; lote++) {
      for (let i = 0; i < 5; i++) r.info('sistema', `lote ${lote} · ${'x'.repeat(80)}`)
      await r.flush()
    }
    expect(existsSync(r.archivo)).toBe(true)
    expect(existsSync(`${r.archivo}.1`)).toBe(true)
    expect(existsSync(`${r.archivo}.2`)).toBe(true)
    expect(existsSync(`${r.archivo}.3`)).toBe(false)
    for (const a of [r.archivo, `${r.archivo}.1`, `${r.archivo}.2`]) expect(statSync(a).size).toBeLessThanOrEqual(2000)
    // lo más reciente está en el actual; lo más antiguo conservado, en .2
    expect(lineas(r.archivo).at(-1)?.message).toContain('lote 11')
    const loteDe = (e: LogEntry): number => Number(/lote (\d+)/.exec(e.message)![1])
    expect(loteDe(lineas(`${r.archivo}.2`)[0])).toBeLessThan(loteDe(lineas(`${r.archivo}.1`)[0]))
    expect(loteDe(lineas(`${r.archivo}.1`)[0])).toBeLessThan(loteDe(lineas(r.archivo)[0]))
  })

  it('mantiene en memoria solo las últimas maxMemoria entradas', () => {
    const { r } = montar({ maxMemoria: 50 })
    for (let i = 0; i < 400; i++) r.debug('sistema', `n${i}`)
    const todas = r.list()
    expect(todas).toHaveLength(50)
    expect(todas[0].message).toBe('n399')
    expect(todas[49].message).toBe('n350')
  })

  it('recupera las entradas de la sesión anterior e ignora líneas dañadas', async () => {
    const dir = carpeta()
    const a = montar({}, dir).r
    a.error('cerebro', 'Ollama no responde')
    a.info('voz', 'listo')
    await a.flush()
    writeFileSync(a.archivo, readFileSync(a.archivo, 'utf8') + '{"id":"cortada","ts":1,"lev', 'utf8')
    const b = montar({}, dir).r
    expect(b.list().map((e) => e.message)).toEqual(['listo', 'Ollama no responde'])
  })

  it('filtra por nivel, módulo y texto (sin tildes ni mayúsculas, todos los términos)', () => {
    const { r } = montar()
    r.error('cerebro', 'OpenRouter respondió 401')
    r.aviso('mensajeria', 'No se encontró la ventana de WhatsApp')
    r.info('voz', 'Micrófono listo')
    r.error('vision', 'OCR falló', 'Tesseract: idioma spa no instalado')
    r.debug('herramientas', 'captura_pantalla correcta')
    expect(r.list({ levels: ['error'] }).map((e) => e.source)).toEqual(['vision', 'cerebro'])
    expect(r.list({ levels: ['error', 'aviso'] })).toHaveLength(3)
    expect(r.list({ source: 'mensajeria' })[0].message).toContain('WhatsApp')
    expect(r.list({ text: 'RESPONDIO' })[0].message).toBe('OpenRouter respondió 401')
    expect(r.list({ text: 'tesseract spa' })[0].source).toBe('vision') // también busca en el detalle
    expect(r.list({ text: 'whatsapp micrófono' })).toHaveLength(0)
    expect(r.list({ limit: 2 }).map((e) => e.level)).toEqual(['debug', 'error'])
    expect(r.sources()).toEqual(['cerebro', 'herramientas', 'mensajeria', 'vision', 'voz'])
  })

  it('descarta duplicados idénticos dentro de la ventana', () => {
    let t = 1000
    const r = createRegistro(carpeta(), { ahora: () => t, ventanaDuplicados: 3000 })
    expect(r.error('cerebro', 'Ollama no responde')).not.toBeNull()
    t += 500
    expect(r.error('interfaz', 'Ollama no responde')).toBeNull()
    t += 4000
    expect(r.error('cerebro', 'Ollama no responde')).not.toBeNull()
    expect(r.list()).toHaveLength(2)
  })

  it('avisa a los oyentes y tolera oyentes que lanzan', () => {
    const { r } = montar()
    const vistos: string[] = []
    r.onEntry(() => {
      throw new Error('oyente roto')
    })
    const quitar = r.onEntry((e) => vistos.push(e.message))
    r.info('voz', 'uno')
    quitar()
    r.info('voz', 'dos')
    expect(vistos).toEqual(['uno'])
  })

  it('clear vacía la memoria y borra los archivos, incluidos los rotados', async () => {
    const { r } = montar({ maxBytes: 300 })
    for (let i = 0; i < 10; i++) {
      r.info('sistema', 'x'.repeat(100))
      await r.flush()
    }
    expect(existsSync(`${r.archivo}.1`)).toBe(true)
    r.info('sistema', 'pendiente sin escribir')
    await r.clear()
    expect(r.list()).toHaveLength(0)
    expect(existsSync(r.archivo)).toBe(false)
    expect(existsSync(`${r.archivo}.1`)).toBe(false)
    r.info('sistema', 'después')
    await r.flush()
    expect(lineas(r.archivo).map((e) => e.message)).toEqual(['después'])
  })

  it('volcarSincrono escribe lo pendiente de inmediato', () => {
    const { r } = montar({ esperaEscritura: 60_000 })
    r.info('sistema', 'antes del cierre')
    r.volcarSincrono()
    expect(lineas(r.archivo)[0].message).toBe('antes del cierre')
  })

  it('no lanza si la carpeta no se puede escribir y avisa una sola vez', async () => {
    const dir = carpeta()
    writeFileSync(join(dir, 'registro'), 'soy un archivo, no una carpeta')
    const warn = vi.fn()
    const r = createRegistro(dir, { ahora: reloj(), esperaEscritura: 1, ventanaDuplicados: 0, consola: { warn } })
    r.error('sistema', 'uno')
    r.error('sistema', 'dos')
    await r.flush()
    expect(r.list()).toHaveLength(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('report', () => {
  it('incluye cabecera con versión, sistema y proveedor, y las entradas en orden cronológico', async () => {
    const { r } = montar({ appVersion: '0.3.0', infoProveedor: () => ({ proveedor: 'OpenRouter', modelo: 'anthropic/claude-sonnet-4' }) })
    r.info('voz', 'Micrófono listo')
    r.error('cerebro', 'OpenRouter respondió 401', 'cuerpo: {"error":"invalid key"}')
    const texto = await r.report()
    expect(texto).toMatch(/^Informe de Zenpas · \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \(UTC[+-]\d{2}:\d{2}\)/)
    expect(texto).toContain('Versión: 0.3.0')
    expect(texto).toContain('Sistema: Windows 11 (compilación 22631) · x64')
    expect(texto).toContain('Proveedor: OpenRouter · modelo: anthropic/claude-sonnet-4')
    expect(texto).toContain('Entradas: 2 (errores 1, avisos 0, info 1, depuración 0)')
    expect(texto.indexOf('Micrófono listo')).toBeLessThan(texto.indexOf('OpenRouter respondió 401'))
    expect(texto).toMatch(/ERROR {2}cerebro +OpenRouter respondió 401/)
    expect(texto).toContain('    cuerpo: {"error":"invalid key"}')
  })

  it('no contiene claves, tokens, correos, teléfonos completos ni el usuario de Windows', async () => {
    const { r } = montar({ infoProveedor: () => ({ proveedor: 'Local', modelo: 'C:\\Users\\Juan\\modelos\\qwen.gguf' }) })
    r.log('error', 'remoto', 'Telegram 7123456789:AAHk3J_x-9YqZr0aB1cD2eF3gH4iJ5kL6mN rechazó la conexión')
    r.aviso('mensajeria', 'No se pudo escribir a +57 300 123 4567 (laura.gomez@gmail.com)')
    r.error('correo', 'IMAP falló', 'imaps://laura:SuperClave99@imap.gmail.com · Authorization: Bearer ya29.a0AfH6SMBxxxxxxxxxxxxxxxxxxxx')
    const texto = await r.report()
    for (const fuga of ['AAHk3J', '300 123 4567', 'laura.gomez', 'SuperClave99', 'ya29.a0Af', 'Juan']) expect(texto).not.toContain(fuga)
    expect(texto).toContain('+57 *** *** **67')
    expect(texto).toContain('l***@g***.com')
    expect(texto).toContain('C:\\Users\\<usuario>\\modelos\\qwen.gguf')
  })

  it('respeta el filtro y lo indica en la cabecera', async () => {
    const { r } = montar()
    r.info('voz', 'listo')
    r.error('vision', 'OCR falló')
    const texto = await r.report({ levels: ['error'] })
    expect(texto).toContain('OCR falló')
    expect(texto).not.toContain('listo')
    expect(texto).toContain('filtro: niveles error')
  })

  it('sigue funcionando si la información del sistema falla', async () => {
    const { r } = montar({
      infoSistema: () => {
        throw new Error('WMI no responde')
      }
    })
    expect(await r.report()).toContain('Sistema: no disponible (WMI no responde)')
    expect(await createRegistro(carpeta()).report()).toContain('(sin eventos)')
  })
})

describe('errores', () => {
  it('errorADetalle incluye pila, propiedades y causas encadenadas', () => {
    const causa = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' })
    const e = new TypeError('fetch failed', { cause: causa })
    const d = errorADetalle(e)
    expect(d).toMatch(/^TypeError: fetch failed\n\s+at /)
    expect(d).toContain('Causa: Error: connect ECONNREFUSED 127.0.0.1:11434')
    expect(d).toContain('Datos: {"code":"ECONNREFUSED"}')
    expect(mensajeDeError(e)).toBe('fetch failed (ECONNREFUSED)')
  })

  it('errorADetalle maneja AggregateError, objetos, cadenas y valores vacíos', () => {
    expect(errorADetalle(new AggregateError([new Error('a'), new Error('b')], 'varios'))).toMatch(/\[1\] Error: a[\s\S]*\[2\] Error: b/)
    expect(errorADetalle({ token: 'abc', status: 500 })).toBe('{\n  "token": "[oculto]",\n  "status": 500\n}')
    expect(errorADetalle('texto')).toBe('texto')
    expect(errorADetalle(undefined)).toBe('')
    const circular: Record<string, unknown> = {}
    circular.yo = circular
    expect(() => errorADetalle(circular)).not.toThrow()
  })

  it('describirArgumentos reconoce el prefijo [zenpas] y el módulo', () => {
    expect(describirArgumentos(['[zenpas] herramientas', new Error('MCP caído')])).toMatchObject({ source: 'herramientas', message: 'herramientas MCP caído' })
    expect(describirArgumentos(['[zenpas] atajo global inválido', 'Ctrl+K'])).toMatchObject({ source: 'sistema', message: 'atajo global inválido Ctrl+K' })
    expect(describirArgumentos(['Algo de una librería', { a: 1 }])).toMatchObject({ source: 'consola', detail: '{\n  "a": 1\n}' })
  })
})

describe('instalarCapturaGlobal', () => {
  function procesoFalso(): ProcesoCaptura & { emitir(ev: string, ...a: unknown[]): void; cuantos(ev: string): number } {
    const oyentes = new Map<string, Set<(...a: any[]) => void>>()
    return {
      on(ev, fn) {
        if (!oyentes.has(ev)) oyentes.set(ev, new Set())
        oyentes.get(ev)!.add(fn)
        return this
      },
      removeListener(ev, fn) {
        oyentes.get(ev)?.delete(fn)
        return this
      },
      emitir: (ev, ...a) => oyentes.get(ev)?.forEach((f) => f(...a)),
      cuantos: (ev) => oyentes.get(ev)?.size ?? 0
    }
  }

  it('registra excepciones, rechazos y avisos de Node, y vuelca a disco', () => {
    const { r } = montar({ esperaEscritura: 60_000 })
    const proceso = procesoFalso()
    const consola: ConsolaCaptura = { error: vi.fn(), warn: vi.fn() }
    instalarCapturaGlobal(r, { proceso, consola })
    proceso.emitir('uncaughtException', new RangeError('índice fuera de rango'))
    proceso.emitir('unhandledRejection', 'sin motivo')
    proceso.emitir('warning', Object.assign(new Error('Buffer() está obsoleto'), { name: 'DeprecationWarning' }))
    const l = r.list()
    expect(l.map((e) => e.message)).toEqual(['Aviso de Node: Buffer() está obsoleto', 'Promesa rechazada sin capturar: sin motivo', 'Excepción no controlada: índice fuera de rango'])
    expect(l[2].detail).toContain('RangeError: índice fuera de rango')
    // la excepción no controlada se escribió ya (síncrono), sin esperar al temporizador
    expect(readFileSync(r.archivo, 'utf8')).toContain('índice fuera de rango')
  })

  it('envuelve console.error/warn conservando la salida original', () => {
    const { r } = montar()
    const error = vi.fn()
    const warn = vi.fn()
    const consola: ConsolaCaptura = { error, warn }
    instalarCapturaGlobal(r, { proceso: procesoFalso(), consola })
    consola.error('[zenpas] herramientas', new Error('MCP caído'))
    consola.warn('[zenpas] voz: micrófono ocupado')
    expect(error).toHaveBeenCalledWith('[zenpas] herramientas', expect.any(Error))
    expect(warn).toHaveBeenCalledWith('[zenpas] voz: micrófono ocupado')
    expect(r.list().map((e) => [e.level, e.source])).toEqual([
      ['aviso', 'voz'],
      ['error', 'herramientas']
    ])
  })

  it('registra los console.info de Zenpas (tiempos del cerebro) y no el resto', () => {
    const { r } = montar()
    const info = vi.fn()
    const consola: ConsolaCaptura = { error: vi.fn(), warn: vi.fn(), info }
    instalarCapturaGlobal(r, { proceso: procesoFalso(), consola })
    consola.info!('[zenpas] Cerebro listo: Ollama cargó qwen3:4b en 8.2 s')
    consola.info!('[node-llama-cpp] mensaje de una librería')
    expect(info).toHaveBeenCalledTimes(2)
    expect(r.list().map((e) => [e.level, e.message])).toEqual([['info', 'Cerebro listo: Ollama cargó qwen3:4b en 8.2 s']])
  })

  it('no entra en recursión si un oyente del registro escribe en la consola', () => {
    const { r } = montar()
    const error = vi.fn()
    const consola: ConsolaCaptura = { error, warn: vi.fn() }
    instalarCapturaGlobal(r, { proceso: procesoFalso(), consola })
    // un oyente que vuelve a llamar a console.error (p. ej. el reenvío por IPC falla y lo cuenta)
    r.onEntry((e) => consola.error('[zenpas] reenvío fallido de', e.id))
    consola.error('[zenpas] primer error')
    expect(r.list()).toHaveLength(1)
    expect(error).toHaveBeenCalledTimes(2) // la salida original sí se conserva
  })

  it('no entra en recursión si el propio registro avisa por la consola envuelta', async () => {
    const dir = carpeta()
    writeFileSync(join(dir, 'registro'), 'archivo en lugar de carpeta: la escritura falla')
    const warn = vi.fn()
    const consola: ConsolaCaptura = { error: vi.fn(), warn }
    // el registro usa la consola ya envuelta para avisar del fallo
    const r = createRegistro(dir, { ahora: reloj(), esperaEscritura: 1, ventanaDuplicados: 0, consola: { warn: (...a: unknown[]) => consola.warn(...a) } })
    instalarCapturaGlobal(r, { proceso: procesoFalso(), consola })
    r.error('sistema', 'provoca escritura')
    await r.flush()
    await r.flush()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(r.list().map((e) => e.message)).toEqual(['provoca escritura'])
  })

  it('no rompe si la consola original lanza (EPIPE) y se desinstala limpiamente', () => {
    const { r } = montar()
    const proceso = procesoFalso()
    const original = (): void => {
      throw new Error('EPIPE')
    }
    const consola: ConsolaCaptura = { error: original, warn: vi.fn() }
    const quitar = instalarCapturaGlobal(r, { proceso, consola })
    expect(() => consola.error('sin consola')).not.toThrow()
    expect(r.list()[0].message).toBe('sin consola')
    quitar()
    expect(consola.error).toBe(original)
    expect(proceso.cuantos('uncaughtException')).toBe(0)
    expect(proceso.cuantos('unhandledRejection')).toBe(0)
  })
})

describe('instrumentación', () => {
  const ctx = {} as ToolContext
  const call = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ id: 'c1', name, arguments: args })

  it('instrumentarHerramientas registra fallos, rechazos y excepciones sin secretos', async () => {
    const { r } = montar()
    const tools = {
      async execute(c: ToolCall, _ctx?: ToolContext): Promise<ToolResult> {
        if (c.name === 'enviar_whatsapp') return { ok: false, content: 'No se encontró la ventana de WhatsApp Desktop.' }
        if (c.name === 'borrar') return { ok: false, content: 'El usuario no autorizó esta acción. No la repitas sin que lo pida de nuevo.' }
        if (c.name === 'ocr') throw new Error('Tesseract no está instalado')
        return { ok: true, content: 'hecho' }
      }
    }
    instrumentarHerramientas(tools, r)
    await tools.execute(call('enviar_whatsapp', { contacto: 'mamá', token: 'secreto123' }), ctx)
    await tools.execute(call('borrar'), ctx)
    await expect(tools.execute(call('ocr'), ctx)).rejects.toThrow('Tesseract')
    await tools.execute(call('abrir_app'), ctx)
    const [ok, exc, rechazo, fallo] = r.list()
    expect(fallo).toMatchObject({ level: 'aviso', source: 'herramientas' })
    expect(fallo.message).toContain('«enviar_whatsapp» falló: No se encontró la ventana')
    expect(fallo.detail).toContain('"token":"[oculto]"')
    expect(fallo.detail).not.toContain('secreto123')
    expect(rechazo.level).toBe('info')
    expect(exc).toMatchObject({ level: 'error', message: '«ocr» lanzó una excepción: Tesseract no está instalado' })
    expect(ok.level).toBe('debug')
  })

  it('registrarEventoCerebro solo registra los eventos de error', () => {
    const { r } = montar()
    registrarEventoCerebro(r, { type: 'token', conversationId: 'c', messageId: 'm', text: 'hola' })
    registrarEventoCerebro(r, { type: 'error', conversationId: 'c', error: 'OpenRouter respondió 401' }, () => 'Proveedor: OpenRouter')
    expect(r.list()).toHaveLength(1)
    expect(r.list()[0]).toMatchObject({ level: 'error', source: 'cerebro', message: 'OpenRouter respondió 401' })
    expect(r.list()[0].detail).toBe('Proveedor: OpenRouter\nConversación: c')
  })
})

describe('archivos heredados', () => {
  it('lee también el rotado .1 si el actual tiene pocas entradas', () => {
    const dir = carpeta()
    mkdirSync(join(dir, 'registro'))
    const e = (id: string, message: string): string => JSON.stringify({ id, ts: 1, level: 'info', source: 'voz', message }) + '\n'
    writeFileSync(join(dir, 'registro', 'zenpas.log.1'), e('a', 'antigua'))
    writeFileSync(join(dir, 'registro', 'zenpas.log'), e('b', 'nueva'))
    expect(createRegistro(dir).list().map((x) => x.message)).toEqual(['nueva', 'antigua'])
  })
})
