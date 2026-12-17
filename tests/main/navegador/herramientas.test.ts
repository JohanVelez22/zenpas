import { describe, expect, it, vi } from 'vitest'
import { crearHerramientasNavegador } from '../../../src/main/navegador/herramientas'
import { ErrorNavegador, type Navegador, type ResultadoLectura } from '../../../src/main/navegador/tipos'

function navegadorFalso(parcial: Partial<Navegador> = {}): Navegador {
  const lectura: ResultadoLectura = {
    titulo: 'Ejemplo',
    url: 'https://ejemplo.com/',
    texto: 'Hola',
    truncado: false,
    elementos: [{ id: 1, tipo: 'botón', etiqueta: 'Aceptar', enVista: true }],
    totalElementos: 1,
    desplazamiento: { y: 0, alto: 800, vista: 800 }
  }
  return {
    status: () => ({ open: true, url: 'https://ejemplo.com/', title: 'Ejemplo' }),
    show: vi.fn(),
    close: vi.fn(),
    abrir: vi.fn(async (d: string) => ({ url: d.startsWith('http') ? d : 'https://www.google.com/search?q=x', titulo: 'Ejemplo', busqueda: !d.startsWith('http') })),
    leer: vi.fn(async () => lectura),
    clic: vi.fn(async () => 'Hice clic.'),
    escribir: vi.fn(async () => 'Escribí.'),
    teclas: vi.fn(async () => 'Pulsé Intro.'),
    desplazar: vi.fn(async () => 'Desplacé.'),
    atras: vi.fn(async () => 'Volví.'),
    adelante: vi.fn(async () => 'Avancé.'),
    captura: vi.fn(async () => Buffer.from('png')),
    ver: vi.fn(async () => 'Un botón azul'),
    esperarCarga: vi.fn(async () => true),
    descargas: () => [{ nombre: 'a.pdf', ruta: '/d/a.pdf', estado: 'completada' as const }],
    alCambiar: () => () => undefined,
    dispose: vi.fn(),
    ...parcial
  }
}

const ctx = { signal: new AbortController().signal, conversationId: 'c1' }
const porNombre = (nav: Navegador): Record<string, ReturnType<typeof crearHerramientasNavegador>[number]> =>
  Object.fromEntries(crearHerramientasNavegador(nav).map((h) => [h.name, h]))

describe('herramientas del navegador', () => {
  it('expone las 9 herramientas con su nivel de riesgo', () => {
    const h = crearHerramientasNavegador(navegadorFalso())
    expect(Object.fromEntries(h.map((x) => [x.name, x.risk]))).toEqual({
      navegador_abrir: 'seguro',
      navegador_leer: 'seguro',
      navegador_clic: 'moderado',
      navegador_escribir: 'moderado',
      navegador_tecla: 'moderado',
      navegador_desplazar: 'seguro',
      navegador_atras: 'seguro',
      navegador_ver: 'seguro',
      navegador_cerrar: 'seguro'
    })
    for (const x of h) {
      expect(x.source).toBe('integrada')
      expect(x.parameters.type).toBe('object')
      expect(x.description.length).toBeGreaterThan(40)
    }
    expect(h.find((x) => x.name === 'navegador_abrir')!.description).toContain('navegador_leer')
  })

  it('navegador_abrir rechaza esquemas peligrosos sin tocar el navegador', async () => {
    const nav = navegadorFalso()
    const r = await porNombre(nav)['navegador_abrir']!.run({ destino: 'javascript:alert(1)' }, ctx)
    expect(r.ok).toBe(false)
    expect(nav.abrir).not.toHaveBeenCalled()
    const r2 = await porNombre(nav)['navegador_abrir']!.run({ destino: 'https://ejemplo.com/' }, ctx)
    expect(r2.ok).toBe(true)
    expect(r2.content).toContain('navegador_leer')
  })

  it('navegador_leer formatea el resultado y añade las descargas', async () => {
    const r = await porNombre(navegadorFalso())['navegador_leer']!.run({}, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toContain('[1] botón «Aceptar»')
    expect(r.content).toContain('Descargas recientes: a.pdf (completada)')
  })

  it('navegador_escribir avisa en el resumen y devuelve ok:false en campos sensibles', async () => {
    const nav = navegadorFalso({
      escribir: vi.fn(async () => {
        throw new ErrorNavegador('Ese campo es una contraseña…', 'campo_sensible')
      })
    })
    const h = porNombre(nav)['navegador_escribir']!
    expect(h.resumen!({ objetivo: '4', texto: 'hola', enviar: true })).toMatch(/Escribir «hola» en el elemento \[4\] y pulsar Intro.*nunca escribe contraseñas/)
    const r = await h.run({ objetivo: '4', texto: 'secreto' }, ctx)
    expect(r).toEqual({ ok: false, content: 'Ese campo es una contraseña…' })
    expect(nav.escribir).toHaveBeenCalledWith('4', 'secreto', false)
  })

  it('pasa los argumentos a la API y convierte errores en fallos', async () => {
    const nav = navegadorFalso({
      clic: vi.fn(async () => {
        throw new Error('boom')
      })
    })
    const h = porNombre(nav)
    expect((await h['navegador_clic']!.run({ objetivo: 7 }, ctx)).content).toBe('Error del navegador: boom')
    expect(nav.clic).toHaveBeenCalledWith('7')
    await h['navegador_tecla']!.run({ tecla: 'Intro' }, ctx)
    expect(nav.teclas).toHaveBeenCalledWith('Intro')
    await h['navegador_desplazar']!.run({ direccion: 'abajo' }, ctx)
    expect(nav.desplazar).toHaveBeenCalledWith('abajo')
    expect((await h['navegador_ver']!.run({ pregunta: '¿Qué ves?' }, ctx)).content).toContain('Un botón azul')
    expect((await h['navegador_cerrar']!.run({}, ctx)).ok).toBe(true)
    expect(nav.close).toHaveBeenCalled()
  })
})
