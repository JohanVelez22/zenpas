import { describe, expect, it } from 'vitest'
import { herramientasTiempo, type Planificador } from '../../../src/main/herramientas/integradas/tiempo'
import { carpetaTemporal, entornoFalso } from './ayudas'

const planificador = {} as Planificador

function herramienta(respuestas: Record<string, unknown>, urls: string[] = []) {
  const entorno = entornoFalso(carpetaTemporal(), {
    fetch: (async (url: string) => {
      urls.push(url)
      for (const [clave, cuerpo] of Object.entries(respuestas))
        if (url.includes(clave)) return new Response(JSON.stringify(cuerpo), { status: 200 })
      return new Response('{}', { status: 500 })
    }) as unknown as typeof fetch
  })
  const h = herramientasTiempo({ entorno } as never, planificador).find((t) => t.name === 'precio_divisa')!
  return (args: Record<string, unknown>) => h.run(args, { signal: new AbortController().signal } as never)
}

const ER = { result: 'success', time_last_update_unix: 1765238400, rates: { COP: 3912.456, EUR: 0.86 } }
const TRM = [{ valor: '3905.12', vigenciadesde: '2026-12-09T00:00:00.000' }]

describe('precio_divisa', () => {
  it('dólar a pesos: TRM oficial y cambio de mercado', async () => {
    const urls: string[] = []
    const r = await herramienta({ 'datos.gov.co': TRM, 'open.er-api.com': ER }, urls)({ de: 'usd' })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('TRM oficial vigente desde el 2026-12-09: 1 USD = 3.905,12 COP')
    expect(r.content).toContain('1 USD = 3.912,46 COP')
    expect(urls.some((u) => u.endsWith('/v6/latest/USD'))).toBe(true)
  })

  it('si falla la TRM, responde con el cambio de mercado', async () => {
    const r = await herramienta({ 'open.er-api.com': ER })({ de: 'USD', a: 'COP', cantidad: 100 })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('100 USD = 391.245,6 COP')
  })

  it('otra pareja de monedas no consulta la TRM', async () => {
    const urls: string[] = []
    const r = await herramienta({ 'open.er-api.com': ER }, urls)({ de: 'USD', a: 'EUR' })
    expect(r.content).toContain('1 USD = 0,86 EUR')
    expect(urls.some((u) => u.includes('datos.gov.co'))).toBe(false)
  })

  it('código desconocido o sin servicio: falla con un mensaje claro', async () => {
    expect((await herramienta({ 'open.er-api.com': ER })({ de: 'USD', a: 'XYZ' })).ok).toBe(false)
    expect((await herramienta({})({ de: 'USD', a: 'EUR' })).ok).toBe(false)
    expect((await herramienta({})({ de: 'dolar' })).ok).toBe(false)
  })
})
