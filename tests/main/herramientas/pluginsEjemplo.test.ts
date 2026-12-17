import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const EJEMPLOS = resolve(__dirname, '../../../resources/plugins')
/** Carga el módulo como lo hace Zenpas: código CommonJS en un contexto vm propio. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function requerir(archivo: string): any {
  const module = { exports: {} as Record<string, unknown> }
  runInNewContext(readFileSync(archivo, 'utf8'), { module, exports: module.exports })
  return module.exports
}

type Api = { fetch(url: string): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }> }
const api = (respuestas: Record<string, unknown>, pedidas: string[] = []): Api => ({
  async fetch(url) {
    pedidas.push(url)
    const clave = Object.keys(respuestas).find((k) => url.includes(k))
    const cuerpo = clave ? respuestas[clave] : undefined
    return {
      ok: cuerpo !== undefined,
      status: cuerpo !== undefined ? 200 : 404,
      json: async () => cuerpo,
      text: async () => String(cuerpo)
    }
  }
})

describe('plugin festivos-colombia', () => {
  const { proximos, delAnio } = requerir(resolve(EJEMPLOS, 'festivos-colombia/festivos.js'))
  const anio = new Date().getFullYear()
  const lista = (a: number) => [
    { date: `${a}-01-01`, localName: 'Año Nuevo' },
    { date: `${a}-12-08`, localName: 'Inmaculada Concepción' },
    { date: `${a}-12-25`, localName: 'Navidad' }
  ]
  it('lista los del año con el día de la semana', async () => {
    const t = await delAnio({ anio: 2026 }, api({ '/2026/CO': lista(2026) }))
    expect(t).toContain('Festivos de 2026 (3)')
    expect(t).toContain('jueves 2026-01-01: Año Nuevo')
    expect(t).toContain('martes 2026-12-08')
    expect(t).toContain('viernes 2026-12-25: Navidad (puente')
    expect(t).not.toContain('jueves 2026-01-01: Año Nuevo (puente')
  })
  it('da los próximos y completa con el año siguiente', async () => {
    const pedidas: string[] = []
    const t = await proximos({ cantidad: 5 }, api({ [`/${anio}/CO`]: lista(anio), [`/${anio + 1}/CO`]: lista(anio + 1) }, pedidas))
    expect(t).toMatch(/Próximos festivos/)
    expect(t).toContain(`${anio + 1}-01-01`)
    expect(pedidas).toHaveLength(2)
  })
})

describe('plugin paises', () => {
  const { info } = requerir(resolve(EJEMPLOS, 'paises/paises.js'))
  const japon = {
    name: { common: 'Japan', official: 'Japan' },
    translations: { spa: { common: 'Japón' } },
    capital: ['Tokyo'],
    population: 125836021,
    area: 377930,
    currencies: { JPY: { name: 'Japanese yen', symbol: '¥' } },
    languages: { jpn: 'Japanese' },
    region: 'Asia',
    subregion: 'Eastern Asia',
    idd: { root: '+8', suffixes: ['1'] },
    borders: []
  }
  it('resume el país en español', async () => {
    const t = await info({ pais: 'Japón' }, api({ 'translation/Jap': [japon] }))
    expect(t).toContain('Japón (Japan)')
    expect(t).toContain('Capital: Tokyo')
    expect(t).toContain('Prefijo telefónico: +81')
    expect(t).toContain('Sin fronteras terrestres')
  })
  it('avisa si no existe', async () => {
    expect(await info({ pais: 'Narnia' }, api({}))).toContain('No encontré el país')
  })
})

const CATALOGO = resolve(__dirname, '../../../resources/catalogo-plugins')

describe('catálogo: hora en el mundo y frases (sin internet)', () => {
  it('da la hora de otra ciudad y la diferencia con Colombia', () => {
    const { horaEn } = requerir(resolve(CATALOGO, 'hora-mundial/hora.js'))
    expect(horaEn({ lugar: 'Tokio' })).toMatch(/^En Tokio son las .+\(14 horas más que en Colombia\)\.$/)
    expect(horaEn({ lugar: 'Medellín' })).toContain('la misma hora que en Colombia')
    expect(horaEn({ lugar: 'Narnia' })).toContain('No conozco')
  })
  it('da una frase con autor', () => {
    const { frase } = requerir(resolve(CATALOGO, 'frases/frases.js'))
    expect(frase({ tema: 'trabajo' })).toMatch(/^«.+» \(.+\)$/)
  })
})

describe('catálogo: sismos, aire y GitHub', () => {
  it('sismos: lista con magnitud y hora de Colombia', async () => {
    const { recientes } = requerir(resolve(CATALOGO, 'sismos/sismos.js'))
    const datos = { features: [{ properties: { mag: 4.23, place: '10 km de Los Santos, Colombia', time: Date.UTC(2026, 11, 9, 20, 0) }, geometry: { coordinates: [-73, 6.8, 145.6] } }] }
    const pedidas: string[] = []
    const t = await recientes({}, api({ 'earthquake.usgs.gov': datos }, pedidas))
    expect(t).toContain('M4.2 · 10 km de Los Santos, Colombia')
    expect(t).toContain('146 km de profundidad')
    expect(pedidas[0]).toContain('latitude=4.6&longitude=-74.1')
    expect(await recientes({}, api({ 'earthquake.usgs.gov': { features: [] } }))).toContain('No hubo sismos')
  })
  it('calidad del aire: geocodifica y resume', async () => {
    const { actual } = requerir(resolve(CATALOGO, 'calidad-aire/aire.js'))
    const t = await actual(
      { ciudad: 'Medellín' },
      api({
        'geocoding-api': { results: [{ name: 'Medellín', admin1: 'Antioquia', country: 'Colombia', latitude: 6.25, longitude: -75.56 }] },
        'air-quality-api': { current: { us_aqi: 72, pm2_5: 21.43, pm10: 30, ozone: 40, uv_index: 9.1 } }
      })
    )
    expect(t).toContain('Medellín, Antioquia, Colombia')
    expect(t).toContain('Índice AQI: 72 (moderada)')
    expect(t).toContain('muy alto')
  })
  it('github: resumen con última versión', async () => {
    const { repositorio } = requerir(resolve(CATALOGO, 'github-publico/github.js'))
    const t = await repositorio(
      { repo: 'a/b' },
      api({
        'repos/a/b/releases/latest': { tag_name: 'v1.2.0', published_at: '2026-11-01T00:00:00Z' },
        'repos/a/b': { full_name: 'a/b', stargazers_count: 1234, forks_count: 5, open_issues_count: 7, language: 'TypeScript', pushed_at: '2026-12-01T00:00:00Z' }
      })
    )
    expect(t).toContain('Estrellas: 1.234')
    expect(t).toContain('Última versión: v1.2.0')
  })
})
