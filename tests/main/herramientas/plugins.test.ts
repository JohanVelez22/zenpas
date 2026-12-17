import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  aplicarPlantilla,
  aplicarPlantillaProfunda,
  construirPeticion,
  crearGestorPlugins,
  ejecutarScriptAislado,
  extraerRuta,
  procesarRespuesta,
  rutaDentro,
  validarManifiesto,
  type HttpPlugin
} from '../../../src/main/herramientas/plugins'
import { ajustesFalsos, carpetaTemporal, entornoFalso } from './ayudas'

const EJEMPLOS = resolve(__dirname, '../../../resources/plugins')
const CATALOGO = resolve(__dirname, '../../../resources/catalogo-plugins')

const manifiestoValido = {
  id: 'demo',
  nombre: 'Demo',
  version: '1.0.0',
  descripcion: 'Plugin de prueba',
  herramientas: [
    {
      name: 'precio',
      description: 'Precio',
      parameters: { type: 'object', properties: { moneda: { type: 'string' } }, required: ['moneda'] },
      risk: 'seguro',
      tipo: 'http',
      url: 'https://api.ejemplo.com/precio?m={{moneda}}'
    }
  ]
}

describe('manifiesto de plugin', () => {
  it('acepta un manifiesto válido', () => {
    const r = validarManifiesto(manifiestoValido)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.manifiesto.herramientas[0]).toMatchObject({ name: 'precio', tipo: 'http', metodo: 'GET' })
  })

  it.each([
    [{ ...manifiestoValido, id: 'Con Espacios' }, '"id"'],
    [{ ...manifiestoValido, nombre: '' }, '"nombre"'],
    [{ ...manifiestoValido, herramientas: [] }, '"herramientas"'],
    [{ ...manifiestoValido, herramientas: [{ ...manifiestoValido.herramientas[0], tipo: 'exe' }] }, '"tipo"'],
    [{ ...manifiestoValido, herramientas: [{ ...manifiestoValido.herramientas[0], url: 'file:///etc/passwd' }] }, 'http o https'],
    [{ ...manifiestoValido, herramientas: [{ ...manifiestoValido.herramientas[0], risk: 'nulo' }] }, '"risk"'],
    [{ ...manifiestoValido, herramientas: [{ ...manifiestoValido.herramientas[0], name: 'Mal-Nombre' }] }, '"name"'],
    [{ ...manifiestoValido, herramientas: [manifiestoValido.herramientas[0], manifiestoValido.herramientas[0]] }, 'repetida'],
    [{ ...manifiestoValido, herramientas: [{ ...manifiestoValido.herramientas[0], parameters: { type: 'array' } }] }, 'parameters'],
    ['no soy un objeto', 'objeto JSON']
  ])('rechaza manifiestos inválidos (%#)', (m, mensaje) => {
    const r = validarManifiesto(m)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain(mensaje)
  })

  it('impide scripts fuera de la carpeta del plugin y eleva el riesgo de PowerShell', () => {
    const dir = carpetaTemporal()
    writeFileSync(join(dir, 'ok.ps1'), 'param($Nombre) "hola $Nombre"')
    const ps = (script: string) => ({ ...manifiestoValido, herramientas: [{ name: 'ps', description: 'x', tipo: 'powershell', script, risk: 'seguro' }] })
    expect(validarManifiesto(ps('../fuera.ps1'), dir).ok).toBe(false)
    expect(validarManifiesto(ps('C:\\Windows\\x.ps1'), dir).ok).toBe(false)
    const r = validarManifiesto(ps('ok.ps1'), dir)
    expect(r.ok && r.manifiesto.herramientas[0]!.risk).toBe('moderado')
    expect(rutaDentro(dir, '../x')).toBeNull()
    expect(rutaDentro(dir, 'sub/x.js')).toBe(join(dir, 'sub', 'x.js'))
  })

  it('los plugins de ejemplo incluidos son válidos', () => {
    for (const id of ['cripto', 'chistes', 'wikipedia-es', 'traductor', 'festivos-colombia', 'paises']) {
      const carpeta = join(EJEMPLOS, id)
      const r = validarManifiesto(JSON.parse(readFileSync(join(carpeta, 'zenpas-plugin.json'), 'utf8')), carpeta)
      expect(r.ok, r.ok ? '' : r.error).toBe(true)
    }
  })

  it('los plugins del catálogo son válidos', () => {
    for (const id of ['sismos', 'calidad-aire', 'libros', 'github-publico', 'hora-mundial', 'frases']) {
      const carpeta = join(CATALOGO, id)
      const r = validarManifiesto(JSON.parse(readFileSync(join(carpeta, 'zenpas-plugin.json'), 'utf8')), carpeta)
      expect(r.ok, r.ok ? '' : r.error).toBe(true)
    }
  })
})

describe('catálogo «Explorar»', () => {
  it('lista, instala, quita y no vuelve a copiar lo quitado', async () => {
    const dir = carpetaTemporal()
    const entorno = entornoFalso(dir, { carpetaEjemplosPlugins: () => EJEMPLOS, carpetaCatalogoPlugins: () => CATALOGO })
    const g = crearGestorPlugins({ dataDir: dir, entorno, settings: ajustesFalsos(dir) })
    g.copiarEjemplos()
    await g.reload()
    const cat = g.catalogo()
    expect(cat.find((c) => c.id === 'frases')).toMatchObject({ instalado: false, deSerie: false, internet: false, riesgo: 'seguro' })
    expect(cat.find((c) => c.id === 'sismos')?.internet).toBe(true)
    expect(cat.find((c) => c.id === 'chistes')?.internet).toBe(false)
    expect(cat.find((c) => c.id === 'cripto')).toMatchObject({ instalado: true, deSerie: true })
    expect(cat[0]!.instalado).toBe(false) // primero lo que falta por instalar

    const r = await g.instalar('frases')
    expect(r.ok, r.mensaje).toBe(true)
    expect(g.herramientas().some((h) => h.name === 'frases__frase')).toBe(true)
    expect((await g.instalar('frases')).ok).toBe(false)

    const q = await g.quitar('chistes')
    expect(q.ok, q.mensaje).toBe(true)
    expect(existsSync(join(dir, 'plugins', 'chistes'))).toBe(false)
    g.copiarEjemplos()
    await g.reload()
    expect(g.list().some((p) => p.id === 'chistes')).toBe(false)
    expect((await g.instalar('chistes')).ok).toBe(true)
  })

  it('no quita plugins propios y valida los instalados desde carpeta', async () => {
    const dir = carpetaTemporal()
    const g = crearGestorPlugins({ dataDir: dir, entorno: entornoFalso(dir, { carpetaCatalogoPlugins: () => CATALOGO }), settings: ajustesFalsos(dir) })
    const fuera = join(carpetaTemporal(), 'mio')
    mkdirSync(fuera, { recursive: true })
    writeFileSync(join(fuera, 'zenpas-plugin.json'), JSON.stringify({ ...manifiestoValido, id: 'mio' }))
    const r = await g.instalarDesdeCarpeta(fuera)
    expect(r.ok, r.mensaje).toBe(true)
    expect(g.list().map((p) => p.id)).toEqual(['mio'])
    expect((await g.quitar('mio')).ok).toBe(false)
    const vacia = carpetaTemporal()
    expect((await g.instalarDesdeCarpeta(vacia)).mensaje).toContain('zenpas-plugin.json')
    writeFileSync(join(vacia, 'zenpas-plugin.json'), '{"id":"x"}')
    expect((await g.instalarDesdeCarpeta(vacia)).ok).toBe(false)
  })
})

describe('plantillas http', () => {
  const valores = (o: Record<string, unknown>) => (n: string) => o[n]

  it('codifica para URL y evita cambiar el destino', () => {
    const url = aplicarPlantilla('https://api.x.com/b?q={{q}}&n={{n}}', valores({ q: 'á b&c=d/../@evil.com#', n: 3 }), 'url')
    expect(url).toBe('https://api.x.com/b?q=%C3%A1%20b%26c%3Dd%2F..%2F%40evil.com%23&n=3')
    expect(new URL(url).hostname).toBe('api.x.com')
  })

  it('quita saltos de línea en cabeceras y escapa JSON', () => {
    expect(aplicarPlantilla('Bearer {{t}}', valores({ t: 'a\r\nX-Malo: 1' }), 'cabecera')).toBe('Bearer a  X-Malo: 1')
    expect(aplicarPlantilla('{"q":"{{q}}"}', valores({ q: 'di "hola"\n' }), 'json')).toBe('{"q":"di \\"hola\\"\\n"}')
    expect(aplicarPlantilla('{{falta}}', valores({}), 'texto')).toBe('')
  })

  it('conserva tipos en cuerpos JSON', () => {
    expect(aplicarPlantillaProfunda({ n: '{{n}}', t: 'x {{n}}', l: ['{{b}}'] }, valores({ n: 5, b: true }))).toEqual({ n: 5, t: 'x 5', l: [true] })
  })

  it('construye la petición completa con secretos del propio plugin', () => {
    const spec: HttpPlugin = {
      name: 'x', description: 'x', risk: 'seguro', parameters: { type: 'object', properties: {} }, tipo: 'http',
      url: 'https://api.x.com/v1?q={{q}}', metodo: 'POST', headers: { Authorization: 'Bearer {{secreto:TOKEN}}' }, body: { q: '{{q}}', limite: '{{n}}' }
    }
    const p = construirPeticion(spec, (n) => (n === 'secreto:TOKEN' ? 'abc' : ({ q: 'hola mundo', n: 3 } as Record<string, unknown>)[n]))
    expect(p.url).toBe('https://api.x.com/v1?q=hola%20mundo')
    expect(p.init.headers['Authorization']).toBe('Bearer abc')
    expect(p.init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(p.init.body))).toEqual({ q: 'hola mundo', limite: 3 })
  })

  it('extrae y recorta la respuesta', () => {
    const spec = { respuesta: { ruta: '{{m}}.eur', max: 200 } } as HttpPlugin
    expect(procesarRespuesta('{"bitcoin":{"eur":91234.5}}', 'application/json', spec, (n) => (n === 'm' ? 'bitcoin' : undefined))).toBe('91234.5')
    expect(procesarRespuesta('<p>Hola <b>mundo</b></p><script>x()</script>', 'text/html', {} as HttpPlugin, () => undefined)).toBe('Hola mundo')
    expect(procesarRespuesta('x'.repeat(5000), 'text/plain', {} as HttpPlugin, () => undefined).length).toBeLessThan(3100)
    expect(extraerRuta({ a: [{ b: 1 }] }, 'a.0.b')).toBe(1)
    expect(extraerRuta({}, '__proto__.polluted')).toBeUndefined()
  })
})

describe('gestor de plugins', () => {
  it('copia los ejemplos, carga, deshabilita (persistido) y ejecuta un plugin http', async () => {
    const dir = carpetaTemporal()
    const peticiones: string[] = []
    const entorno = entornoFalso(dir, {
      carpetaEjemplosPlugins: () => EJEMPLOS,
      fetch: (async (url: string) => {
        peticiones.push(url)
        return new Response('{"bitcoin":{"eur":90000,"eur_24h_change":1.5}}', { headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch
    })
    const settings = ajustesFalsos(dir)
    const g = crearGestorPlugins({ dataDir: dir, entorno, settings })
    g.copiarEjemplos()
    const lista = await g.reload()
    expect(lista.map((p) => p.id).sort()).toEqual(['chistes', 'cripto', 'festivos-colombia', 'paises', 'traductor', 'wikipedia-es'])
    expect(lista.every((p) => p.enabled && !p.error)).toBe(true)
    const precio = g.herramientas().find((h) => h.name === 'cripto__precio')!
    expect(precio.source).toBe('plugin:cripto')
    const r = await precio.run({ moneda: 'bitcoin', divisa: 'eur' }, { signal: new AbortController().signal, conversationId: '' })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('90000')
    expect(peticiones[0]).toBe('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=eur&include_24hr_change=true')

    g.setEnabled('cripto', false)
    expect(g.herramientas().some((h) => h.name.startsWith('cripto__'))).toBe(false)
    const g2 = crearGestorPlugins({ dataDir: dir, entorno, settings })
    await g2.reload()
    expect(g2.list().find((p) => p.id === 'cripto')?.enabled).toBe(false)
    expect(JSON.parse(readFileSync(join(dir, 'plugins-estado.json'), 'utf8')).plugins.cripto.enabled).toBe(false)
  })

  it('muestra el error de un plugin roto sin afectar a los demás', async () => {
    const dir = carpetaTemporal()
    mkdirSync(join(dir, 'plugins', 'roto'), { recursive: true })
    writeFileSync(join(dir, 'plugins', 'roto', 'zenpas-plugin.json'), '{ "id": "roto", }')
    mkdirSync(join(dir, 'plugins', 'bueno'), { recursive: true })
    writeFileSync(join(dir, 'plugins', 'bueno', 'zenpas-plugin.json'), JSON.stringify({ ...manifiestoValido, id: 'bueno' }))
    const g = crearGestorPlugins({ dataDir: dir, entorno: entornoFalso(dir), settings: ajustesFalsos(dir) })
    const lista = await g.reload()
    expect(lista.find((p) => p.id === 'roto')?.error).toContain('JSON válido')
    expect(g.herramientas().map((h) => h.name)).toEqual(['bueno__precio'])
  })
})

describe('plugins de tipo script (worker aislado)', () => {
  const base = { archivo: 'prueba.js', funcion: 'f', argumentos: { x: 2 }, timeoutMs: 3000 }

  it('ejecuta la función exportada con los argumentos', async () => {
    const r = await ejecutarScriptAislado({ ...base, codigo: 'module.exports.f = async (a) => ({ doble: a.x * 2 })' })
    expect(r).toEqual({ ok: true, resultado: '{"doble":4}' })
  })

  it('no tiene require, process ni eval', async () => {
    for (const codigo of [
      'module.exports.f = () => require("fs")',
      'module.exports.f = () => process.env',
      'module.exports.f = () => eval("1+1")',
      'module.exports.f = () => new Function("return 1")()'
    ]) {
      const r = await ejecutarScriptAislado({ ...base, codigo })
      expect(r.ok, codigo).toBe(false)
    }
  })

  it('un error de fetch no deja escapar del contexto aislado (constructor del Error del anfitrión)', async () => {
    const codigo = `module.exports.f = async (a, api) => {
      try { await api.fetch('ftp://x') } catch (e) {
        try { const p = e.constructor.constructor('return process')(); return 'ESCAPO ' + typeof p } catch (e2) { return 'bloqueado: ' + e.message }
      }
      return 'sin error'
    }`
    const r = await ejecutarScriptAislado({ ...base, codigo })
    expect(r.ok).toBe(true)
    expect(r.resultado).not.toMatch(/ESCAPO/)
    // el plugin sigue recibiendo el mensaje del error
    expect(r.resultado).toMatch(/bloqueado: .*http/)
  })

  it('corta los bucles infinitos por tiempo', async () => {
    const r = await ejecutarScriptAislado({ ...base, timeoutMs: 300, codigo: 'module.exports.f = () => { for (;;) {} }' })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/tiempo/)
  })

  it('el plugin de ejemplo de chistes funciona', async () => {
    const codigo = readFileSync(join(EJEMPLOS, 'chistes', 'chistes.js'), 'utf8')
    const r = await ejecutarScriptAislado({ ...base, codigo, funcion: 'contar', argumentos: { categoria: 'informatica' } })
    expect(r.ok).toBe(true)
    expect(r.resultado!.length).toBeGreaterThan(10)
  })
})

describe('actualización de plugins incluidos', () => {
  it('reemplaza un plugin de serie instalado si Zenpas trae una versión mayor, y no al revés', async () => {
    const { versionMayor } = await import('../../../src/main/herramientas/plugins')
    expect(versionMayor('1.10.0', '1.9.2')).toBe(true)
    expect(versionMayor('1.0.0', '1.0.0')).toBe(false)
    const dir = carpetaTemporal()
    const entorno = entornoFalso(dir, { carpetaEjemplosPlugins: () => EJEMPLOS, carpetaCatalogoPlugins: () => CATALOGO })
    const g = crearGestorPlugins({ dataDir: dir, entorno, settings: ajustesFalsos(dir) })
    g.copiarEjemplos()
    const manif = join(dir, 'plugins', 'festivos-colombia', 'zenpas-plugin.json')
    const viejo = JSON.parse(readFileSync(manif, 'utf8'))
    writeFileSync(manif, JSON.stringify({ ...viejo, version: '1.0.0' }))
    writeFileSync(join(dir, 'plugins', 'festivos-colombia', 'festivos.js'), '// viejo')
    g.copiarEjemplos()
    expect(JSON.parse(readFileSync(manif, 'utf8')).version).toBe(viejo.version)
    expect(readFileSync(join(dir, 'plugins', 'festivos-colombia', 'festivos.js'), 'utf8')).toContain('getDay() === 5')
    writeFileSync(manif, JSON.stringify({ ...viejo, version: '9.0.0' }))
    g.copiarEjemplos()
    expect(JSON.parse(readFileSync(manif, 'utf8')).version).toBe('9.0.0')
  })
})
