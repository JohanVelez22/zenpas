import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp' },
  clipboard: {},
  desktopCapturer: {},
  Notification: class {},
  screen: {},
  shell: {}
}))

import type { RiskLevel } from '@shared/types'
import { createToolSystem, type ToolSystem } from '../../../src/main/herramientas'
import { requiereConfirmacion } from '../../../src/main/herramientas/politica'
import type { Herramienta } from '../../../src/main/herramientas/tipos'
import { ajustesFalsos, carpetaTemporal, entornoFalso, memoriaFalsa } from './ayudas'

const prueba = (nombre: string, risk: RiskLevel, run?: Herramienta['run'], extra: Partial<Herramienta> = {}): Herramienta => ({
  name: nombre,
  description: 'prueba',
  parameters: { type: 'object', properties: { texto: { type: 'string' } } },
  risk,
  source: 'integrada',
  run: run ?? (async (a) => ({ ok: true, content: `hecho ${String(a['texto'] ?? '')}` })),
  ...extra
})

describe('política de confirmación', () => {
  it.each([
    ['seguro', 'seguro', true],
    ['seguro', 'moderado', false],
    ['seguro', 'peligroso', false],
    ['moderado', 'seguro', true],
    ['moderado', 'moderado', true],
    ['moderado', 'peligroso', false],
    ['peligroso', 'seguro', true],
    ['peligroso', 'moderado', true],
    ['peligroso', 'peligroso', true]
  ] as const)('riesgo %s con confirmFrom=%s → %s', (riesgo, desde, esperado) => {
    expect(requiereConfirmacion(riesgo, desde)).toBe(esperado)
  })

  it('un nivel desconocido se trata como peligroso', () => {
    expect(requiereConfirmacion('raro' as RiskLevel, 'peligroso')).toBe(true)
  })
})

describe('createToolSystem', () => {
  let sistema: ToolSystem | null = null
  afterEach(async () => {
    await sistema?.dispose()
    sistema = null
  })

  function crear(confirmFrom: RiskLevel, respuesta = true, extra: Herramienta[] = []) {
    const dir = carpetaTemporal()
    const settings = ajustesFalsos(dir, { confirmFrom })
    const confirm = vi.fn(async (_req: unknown) => respuesta)
    const setOrb = vi.fn()
    const entorno = entornoFalso(dir)
    sistema = createToolSystem({ settings, memory: memoriaFalsa(), setOrb, confirm }, { entorno, extra })
    return { sistema, settings, confirm, setOrb, dir, entorno }
  }
  const ctx = { conversationId: 'c1', confirm: async () => true }

  it('pide confirmación según confirmFrom e ignora ctx.confirm', async () => {
    const { sistema, confirm } = crear('peligroso', true, [prueba('t_seguro', 'seguro'), prueba('t_moderado', 'moderado'), prueba('t_peligroso', 'peligroso')])
    expect((await sistema.execute({ id: '1', name: 't_seguro', arguments: {} }, ctx)).ok).toBe(true)
    expect((await sistema.execute({ id: '2', name: 't_moderado', arguments: {} }, ctx)).ok).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect((await sistema.execute({ id: '3', name: 't_peligroso', arguments: {} }, ctx)).ok).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0]![0]).toMatchObject({ tool: 't_peligroso', risk: 'peligroso' })
  })

  it('con confirmFrom=seguro confirma todo', async () => {
    const { sistema, confirm } = crear('seguro', true, [prueba('t_seguro', 'seguro')])
    await sistema.execute({ id: '1', name: 't_seguro', arguments: {} }, ctx)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('si el usuario rechaza, no ejecuta', async () => {
    const run = vi.fn(async () => ({ ok: true, content: 'no debería' }))
    const { sistema } = crear('moderado', false, [prueba('t_mod', 'moderado', run)])
    const r = await sistema.execute({ id: '1', name: 't_mod', arguments: {} }, { ...ctx, confirm: async () => true })
    expect(r.ok).toBe(false)
    expect(r.content).toContain('no autorizó')
    expect(run).not.toHaveBeenCalled()
  })

  it('valida argumentos antes de pedir confirmación', async () => {
    const { sistema, confirm } = crear('seguro', true, [prueba('t', 'seguro', undefined, { parameters: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } })])
    const r = await sistema.execute({ id: '1', name: 't', arguments: { n: 'abc' } }, ctx)
    expect(r.ok).toBe(false)
    expect(r.content).toContain('Argumentos no válidos')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('responde error si la herramienta no existe o está deshabilitada, y persiste setEnabled', async () => {
    const { sistema, settings } = crear('peligroso', true, [prueba('t', 'seguro')])
    expect((await sistema.execute({ id: '1', name: 'inventada', arguments: {} }, ctx)).content).toContain('no existe')
    sistema.setEnabled('t', false)
    expect(settings.get().disabledTools).toContain('t')
    expect(sistema.list().some((d) => d.name === 't')).toBe(false)
    expect(sistema.all().find((d) => d.name === 't')?.enabled).toBe(false)
    const r = await sistema.execute({ id: '2', name: 't', arguments: {} }, ctx)
    expect(r.ok).toBe(false)
    expect(r.content).toContain('desactivada')
    sistema.setEnabled('t', true)
    expect((await sistema.execute({ id: '3', name: 't', arguments: {} }, ctx)).ok).toBe(true)
  })

  it('ejecutar_powershell está deshabilitada por defecto, pero se respeta si el usuario la activa', async () => {
    const dir = carpetaTemporal()
    const settings = ajustesFalsos(dir)
    const deps = { settings, memory: memoriaFalsa(), setOrb: () => undefined, confirm: async () => true }
    const s1 = createToolSystem(deps, { entorno: entornoFalso(dir) })
    expect(settings.get().disabledTools).toContain('ejecutar_powershell')
    expect(s1.all().find((d) => d.name === 'ejecutar_powershell')).toMatchObject({ enabled: false, risk: 'peligroso' })
    s1.setEnabled('ejecutar_powershell', true)
    const s2 = createToolSystem(deps, { entorno: entornoFalso(dir) })
    expect(settings.get().disabledTools).not.toContain('ejecutar_powershell')
    expect(s2.list().some((d) => d.name === 'ejecutar_powershell')).toBe(true)
  })

  it('aplica el tiempo máximo y captura excepciones', async () => {
    const lenta = prueba('lenta', 'seguro', (_a, { signal }) => new Promise((r) => signal.addEventListener('abort', () => r({ ok: true, content: 'tarde' }))), { timeoutMs: 50 })
    const rota = prueba('rota', 'seguro', async () => {
      throw new Error('explotó')
    })
    const { sistema, setOrb } = crear('peligroso', true, [lenta, rota])
    const r1 = await sistema.execute({ id: '1', name: 'lenta', arguments: {} }, ctx)
    expect(r1.ok).toBe(false)
    expect(r1.content).toContain('tardó demasiado')
    const r2 = await sistema.execute({ id: '2', name: 'rota', arguments: {} }, ctx)
    expect(r2).toEqual({ ok: false, content: 'Error al ejecutar «rota»: explotó' })
    expect(setOrb).toHaveBeenCalledWith('ejecutando')
  })

  it('registra auditoría sin secretos', async () => {
    const h = prueba('t', 'seguro', undefined, { parameters: { type: 'object', properties: { api_key: { type: 'string' }, texto: { type: 'string' } } } })
    const { sistema, dir } = crear('peligroso', true, [h])
    await sistema.execute({ id: '1', name: 't', arguments: { api_key: 'super-secreta', texto: 'token sk-abcdefghijklmnopqrstuvwx' } }, ctx)
    const archivo = join(dir, 'auditoria.log')
    // el archivo puede existir antes de que termine la escritura: se espera a que tenga la línea
    await vi.waitFor(() => expect(existsSync(archivo) && readFileSync(archivo, 'utf8')).toContain('"herramienta":"t"'))
    const log = readFileSync(archivo, 'utf8')
    expect(log).toContain('"herramienta":"t"')
    expect(log).not.toContain('super-secreta')
    expect(log).not.toContain('sk-abcdefghijklmnopqrstuvwx')
  })

  it('las herramientas de Windows responden con un mensaje claro fuera de Windows', async () => {
    const { sistema } = crear('peligroso', true)
    const r = await sistema.execute({ id: '1', name: 'control_volumen', arguments: { accion: 'subir' } }, ctx)
    expect(r).toEqual({ ok: false, content: 'Esta acción solo está disponible en Windows.' })
  })

  it('herramientas integradas multiplataforma funcionan con el entorno falso', async () => {
    const { sistema, entorno } = crear('peligroso', true)
    const calc = await sistema.execute({ id: '1', name: 'calcular', arguments: { expresion: '2+2*3' } }, ctx)
    expect(calc.content).toBe('2+2*3 = 8')
    await sistema.execute({ id: '2', name: 'buscar_web', arguments: { consulta: 'a&b c', motor: 'YouTube' } }, ctx)
    expect(entorno.externos.at(-1)).toBe('https://www.youtube.com/results?search_query=a%26b%20c')
    const url = await sistema.execute({ id: '3', name: 'abrir_url', arguments: { url: 'javascript:alert(1)' } }, ctx)
    expect(url.ok).toBe(false)
    const portapapeles = await sistema.execute({ id: '4', name: 'portapapeles_escribir', arguments: { texto: 'hola' } }, ctx)
    expect(portapapeles.ok).toBe(true)
    const nota = await sistema.execute({ id: '5', name: 'crear_nota', arguments: { titulo: 'Compra: leche/pan?', contenido: '- leche' } }, ctx)
    expect(nota.ok).toBe(true)
    expect(readFileSync((nota.data as { ruta: string }).ruta, 'utf8')).toContain('- leche')
  })

  it('los temporizadores se persisten y avisan al vencer', async () => {
    const { sistema, dir, entorno } = crear('peligroso', true)
    await sistema.init()
    const r = await sistema.execute({ id: '1', name: 'temporizador', arguments: { segundos: 1, etiqueta: 'té' } }, ctx)
    expect(r.ok).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, 'recordatorios.json'), 'utf8'))).toHaveLength(1)
    await vi.waitFor(() => expect(entorno.notificaciones.join()).toContain('té'), { timeout: 3000 })
  })
})
