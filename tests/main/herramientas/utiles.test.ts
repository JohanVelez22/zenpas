import { describe, expect, it } from 'vitest'
import { convertir, herramientasUtiles, interpretarFecha, nombreLista } from '../../../src/main/herramientas/integradas/utiles'
import { ajustesFalsos, carpetaTemporal, entornoFalso, memoriaFalsa } from './ayudas'

// miércoles 9 de diciembre de 2026, 10:00 hora local
const HOY = new Date(2026, 11, 9, 10, 0).getTime()

function crear(azar = () => 0.4) {
  const dir = carpetaTemporal()
  const entorno = { ...entornoFalso(dir), ahora: () => HOY }
  const hs = herramientasUtiles({ entorno, settings: ajustesFalsos(dir), memory: memoriaFalsa() } as never, azar)
  const ctx = { signal: new AbortController().signal } as never
  return async (n: string, a: Record<string, unknown>) => {
    const r = await hs.find((x) => x.name === n)!.run(a, ctx)
    return { ok: r.ok, texto: String(r.content) }
  }
}

describe('listas', () => {
  it('añade, evita duplicados, muestra, tacha y vacía', async () => {
    const h = crear()
    expect((await h('lista', { accion: 'anadir', lista: 'la lista de la compra', elementos: ['leche', 'pan'] })).texto).toBe('Añadí leche y pan a la lista de compras. Ahora tiene 2.')
    expect((await h('lista', { accion: 'anadir', lista: 'compras', elementos: ['Leche', 'huevos'] })).texto).toContain('Uno ya estaba')
    expect((await h('lista', { accion: 'ver', lista: 'mercado' })).texto).toBe('En la lista de compras hay: leche, pan y huevos.')
    expect((await h('lista', { accion: 'quitar', lista: 'compras', elementos: ['pan'] })).texto).toBe('Taché pan. Quedan 2.')
    expect((await h('lista', { accion: 'listas' })).texto).toBe('Tienes estas listas: compras (2).')
    await h('lista', { accion: 'vaciar', lista: 'compras' })
    expect((await h('lista', { accion: 'ver', lista: 'compras' })).texto).toBe('La lista de compras está vacía.')
  })
  it('normaliza nombres de listas', () => {
    expect(nombreLista('Lista de tareas')).toBe('tareas')
    expect(nombreLista('las películas')).toBe('peliculas')
  })
})

describe('azar', () => {
  it('moneda, dados, número y elegir usan el azar real', async () => {
    const h = crear(() => 0.4)
    expect((await h('azar', { tipo: 'moneda' })).texto).toBe('Salió cara.')
    expect((await h('azar', { tipo: 'dado' })).texto).toBe('Salió un 3.')
    expect((await h('azar', { tipo: 'dado', dados: 2 })).texto).toBe('Salieron 3 y 3: suman 6.')
    expect((await h('azar', { tipo: 'numero', minimo: 10, maximo: 1 })).texto).toBe('El número es 5.')
    expect((await h('azar', { tipo: 'elegir', opciones: ['pizza', 'sushi'] })).texto).toBe('Elijo: pizza.')
    expect((await h('azar', { tipo: 'elegir', opciones: ['solo una'] })).ok).toBe(false)
  })
})

describe('fechas', () => {
  it('días hasta, día de la semana y sumar días', async () => {
    const h = crear()
    expect((await h('calcular_fecha', { tipo: 'dias_hasta', fecha: 'navidad' })).texto).toBe('Faltan 16 días (unas 2 semanas) para el viernes 25 de diciembre de 2026.')
    expect((await h('calcular_fecha', { tipo: 'dia_semana', fecha: '15 de marzo' })).texto).toBe('El 15 de marzo de 2027 cae lunes.')
    expect((await h('calcular_fecha', { tipo: 'sumar_dias', dias: 45 })).texto).toBe('Dentro de 45 días será el sábado 23 de enero de 2027.')
    expect((await h('calcular_fecha', { tipo: 'dias_hasta', fecha: '2026-12-09' })).texto).toContain('¡Es hoy!')
    expect((await h('calcular_fecha', { tipo: 'dias_hasta', fecha: 'el día que sea' })).ok).toBe(false)
  })
  it('interpreta formatos', () => {
    const hoy = new Date(HOY)
    expect(interpretarFecha('1 de enero', hoy)?.getFullYear()).toBe(2027)
    expect(interpretarFecha('31/12', hoy)?.getMonth()).toBe(11)
  })
})

describe('unidades', () => {
  it('convierte con exactitud y rechaza magnitudes distintas', async () => {
    const h = crear()
    expect((await h('convertir_unidades', { valor: 10, de: 'millas', a: 'km' })).texto).toBe('10 millas son 16,09 km.')
    expect((await h('convertir_unidades', { valor: 100, de: '°F', a: 'celsius' })).texto).toBe('100 °F son 37,78 °C.')
    expect((await h('convertir_unidades', { valor: 150, de: 'libras', a: 'kilos' })).texto).toBe('150 libras son 68,04 kilos.')
    expect((await h('convertir_unidades', { valor: 5, de: 'kg', a: 'litros' })).ok).toBe(false)
    const r = convertir(2048, 'MB', 'GB')
    expect(typeof r !== 'string' && r.resultado).toBe(2)
  })
})

describe('curiosidades', () => {
  it('no repite datos hasta agotarlos', async () => {
    let s = 1
    const h = crear(() => ((s = (s * 9301 + 49297) % 233280) / 233280))
    const vistos = new Set<string>()
    for (let i = 0; i < 20; i++) vistos.add((await h('curiosidad', { tipo: 'dato' })).texto)
    expect(vistos.size).toBe(20)
    const adiv = (await h('curiosidad', { tipo: 'adivinanza' })).texto
    expect(adiv).toMatch(/^Adivinanza para el usuario/)
    expect(adiv).not.toMatch(/Respuesta|solución:/)
    expect((await h('curiosidad', { tipo: 'solucion' })).texto).toMatch(/^La solución de la adivinanza es: /)
    expect((await h('curiosidad', { tipo: 'solucion' })).ok).toBe(false)
  })
})
