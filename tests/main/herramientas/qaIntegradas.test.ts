/**
 * QA de herramientas integradas (diciembre 2026): fallos confirmados y sus correcciones.
 * Sin Windows: se usa el entorno falso (plataforma win32 simulada) y se inspeccionan las órdenes generadas.
 */
import { describe, expect, it } from 'vitest'
import { calcular } from '../../../src/main/herramientas/calculadora'
import { herramientasInfo } from '../../../src/main/herramientas/integradas/info'
import { herramientasSistema } from '../../../src/main/herramientas/integradas/sistema'
import { codigoMoneda, herramientasTiempo, interpretarFechaHora, resolverZona, type Planificador } from '../../../src/main/herramientas/integradas/tiempo'
import { herramientasWindows } from '../../../src/main/herramientas/integradas/windows'
import type { Herramienta } from '../../../src/main/herramientas/tipos'
import { validarArgumentos } from '../../../src/main/herramientas/validacion'
import { ajustesFalsos, carpetaTemporal, entornoFalso, memoriaFalsa } from './ayudas'
import { crearIntegradas } from '../../../src/main/herramientas/integradas'

const ctx = { signal: new AbortController().signal, conversationId: 'c' }
const decodificar = (args: string[]): string => Buffer.from(args[args.length - 1]!, 'base64').toString('utf16le')
/** ejecuta como lo hace createToolSystem: primero valida y normaliza los argumentos */
async function ejecutar(h: Herramienta, args: Record<string, unknown>) {
  const v = validarArgumentos(h.parameters, args)
  if (!v.ok) return { ok: false, content: v.errores.join('; ') }
  return h.run(v.valor, ctx)
}

describe('calcular: números al estilo colombiano y frases que copian los modelos', () => {
  it.each([
    ['1.200.000/3', 400_000], // antes daba 0 en silencio (1.2 × .000)
    ['1.000.000 + 1', 1_000_001], // antes 1
    ['0.15*80.000', 12_000], // antes 12
    ['1,200,000/3', 400_000],
    ['1.200.000,50*2', 2_400_001],
    ['15% de 80000', 12_000],
    ['15 % de 80.000', 12_000],
    ['80000*15%', 12_000],
    ['15%*80000', 12_000],
    ['15 por 23', 345],
    ['10 entre 4', 2.5],
    ['2 elevado a 10', 1024],
    ['5 más 3 menos 1', 7],
    ['max(1,2)', 2], // antes 1,2 → 1.2 y max(1.2) = 1.2
    ['min(3,5)', 3],
    // lo que ya funcionaba sigue igual
    ['10 % 3', 1],
    ['3,5*2', 7],
    ['2.5*2', 5],
    ['1.125*8', 9],
    ['0.125*8', 1]
  ])('%s = %d', (expr, esperado) => {
    expect(calcular(expr)).toBeCloseTo(esperado, 9)
  })
})

describe('recordatorio: horas como las escriben los modelos pequeños', () => {
  const ahora = new Date(2026, 11, 9, 10, 0, 0).getTime()
  it.each([
    ['18:30', 18, 30],
    ['17:00:00', 17, 0], // antes: «Indica cuándo…» (no se entendía con segundos)
    ['5 pm', 17, 0],
    ['5:30 p. m.', 17, 30],
    ['9 am', 9, 0], // ya pasó hoy a las 10:00 → mañana
    ['12 pm', 12, 0],
    ['12 am', 0, 0],
    ['17h', 17, 0],
    ['18h30', 18, 30]
  ])('«%s» → %d:%d', (texto, h, m) => {
    const t = interpretarFechaHora(texto, ahora)
    expect(t).not.toBeNull()
    const d = new Date(t!)
    expect([d.getHours(), d.getMinutes()]).toEqual([h, m])
    expect(t!).toBeGreaterThan(ahora)
  })
  it.each(['25:00', '13 pm', '0 am', '10:75', 'mañana', '5'])('«%s» no es una hora válida', (texto) => {
    expect(interpretarFechaHora(texto, ahora)).toBeNull()
  })
})

describe('hora_fecha: zona por ciudad', () => {
  const entorno = entornoFalso(carpetaTemporal())
  const hora = herramientasTiempo({ entorno } as never, {} as Planificador).find((t) => t.name === 'hora_fecha')!
  it('acepta ciudades y países además de zonas IANA', async () => {
    expect(resolverZona('Madrid')).toBe('Europe/Madrid')
    expect(resolverZona('en Nueva York')).toBe('America/New_York')
    expect(resolverZona('Bogotá, Colombia')).toBe('America/Bogota')
    expect(resolverZona('America/Mexico_City')).toBe('America/Mexico_City')
    expect(resolverZona('Narnia')).toBeNull()
    const r = await ejecutar(hora, { zona: 'Madrid' })
    expect(r.ok).toBe(true)
    expect(r.content).toMatch(/en Madrid/i)
    // un lugar desconocido o un relleno del modelo («no especificado») da la hora local, no un error
    for (const zona of ['Narnia', 'no especificado', 'local']) {
      const r2 = await ejecutar(hora, { zona })
      expect(r2.ok).toBe(true)
      expect(r2.content).toMatch(/^Hora local: (Son las|Es la) /)
    }
  })
})

describe('precio_divisa: nombres de monedas', () => {
  it('convierte nombres y códigos a ISO', () => {
    expect(codigoMoneda('dólar')).toBe('USD')
    expect(codigoMoneda('Dólares')).toBe('USD')
    expect(codigoMoneda('euros')).toBe('EUR')
    expect(codigoMoneda('pesos colombianos')).toBe('COP')
    expect(codigoMoneda('peso mexicano')).toBe('MXN')
    expect(codigoMoneda('usd')).toBe('USD')
    expect(codigoMoneda('patacón')).toBeNull()
  })
  it('«de: "dólar"» ya no falla en la validación (antes: maxLength 3)', async () => {
    const urls: string[] = []
    const entorno = entornoFalso(carpetaTemporal(), {
      fetch: (async (url: string) => {
        urls.push(url)
        if (url.includes('open.er-api.com')) return new Response(JSON.stringify({ result: 'success', rates: { COP: 4000 } }), { status: 200 })
        return new Response('[]', { status: 200 })
      }) as unknown as typeof fetch
    })
    const h = herramientasTiempo({ entorno } as never, {} as Planificador).find((t) => t.name === 'precio_divisa')!
    const r = await ejecutar(h, { de: 'dólar', a: 'pesos' })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('1 USD = 4.000 COP')
    expect(urls.some((u) => u.endsWith('/v6/latest/USD'))).toBe(true)
    expect((await ejecutar(h, { de: 'patacón' })).content).toMatch(/No reconozco la moneda/)
  })
})

describe('cerrar_proceso: sin comodines', () => {
  const crear = (plataforma: NodeJS.Platform) => {
    const entorno = entornoFalso(carpetaTemporal(), { plataforma })
    const h = herramientasInfo({ entorno } as never).find((t) => t.name === 'cerrar_proceso')!
    return { entorno, h }
  }
  it.each(['*', 'chrome*', '?', '[a-z]*', '.*', 'a|b', 'x$'])('rechaza «%s» sin ejecutar nada (Windows y Linux)', async (nombre) => {
    for (const p of ['win32', 'linux'] as const) {
      const { entorno, h } = crear(p)
      const r = await ejecutar(h, { nombre })
      expect(r.ok).toBe(false)
      expect(r.content).toMatch(/sin comodines/)
      expect(entorno.llamadas).toHaveLength(0)
    }
  })
  it('un nombre normal sigue funcionando y va como literal', async () => {
    const { entorno, h } = crear('win32')
    entorno.ejecutor = async (archivo, args) => {
      entorno.llamadas.push({ archivo, args })
      return { stdout: '2', stderr: '', code: 0 }
    }
    const r = await ejecutar(h, { nombre: 'chrome.exe' })
    expect(r.ok).toBe(true)
    const script = decodificar(entorno.llamadas[0]!.args)
    expect(script).toContain("Get-Process -Name 'chrome'")
    expect(entorno.llamadas[0]!.archivo).toBe('powershell.exe')
  })
  it('sigue protegiendo los procesos críticos', async () => {
    const { h } = crear('win32')
    expect((await ejecutar(h, { nombre: 'csrss' })).content).toMatch(/protegido/)
  })
})

describe('apagar / reiniciar / suspender: «en 10 minutos»', () => {
  const crear = () => {
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    const w = herramientasWindows({ entorno } as never)
    const h = (n: string) => w.herramientas.find((t) => t.name === n)!
    return { entorno, h, w }
  }
  it('retardo_minutos=10 programa shutdown /t 600 y lo dice en minutos', async () => {
    const { entorno, h } = crear()
    const r = await ejecutar(h('apagar'), { retardo_minutos: 10 })
    expect(r.ok).toBe(true)
    expect(entorno.llamadas[0]!.args.slice(0, 3)).toEqual(['/s', '/t', '600'])
    expect(r.content).toContain('10 minutos')
    expect(h('apagar').resumen!(validarArgumentos(h('apagar').parameters, { retardo_minutos: 10 }).valor)).toContain('10 minutos')
  })
  it('sin argumentos sigue siendo 60 s y retardo_segundos sigue valiendo', async () => {
    const { entorno, h } = crear()
    await ejecutar(h('reiniciar'), {})
    expect(entorno.llamadas[0]!.args.slice(0, 3)).toEqual(['/r', '/t', '60'])
    await ejecutar(h('apagar'), { retardo_segundos: 30 })
    expect(entorno.llamadas[1]!.args.slice(0, 3)).toEqual(['/s', '/t', '30'])
  })
  it('el máximo es una hora', async () => {
    const { h } = crear()
    expect((await ejecutar(h('apagar'), { retardo_minutos: 120 })).ok).toBe(false)
  })
  it('suspender acepta minutos y se cancela', async () => {
    const { entorno, h, w } = crear()
    const r = await ejecutar(h('suspender'), { retardo_minutos: 5 })
    expect(r.content).toContain('5 minutos')
    expect(entorno.notificaciones[0]).toContain('5 minutos')
    w.detener()
  })
})

describe('abrir_aplicacion: webs que el usuario llama «aplicación»', () => {
  const crear = (apps: unknown[] = []) => {
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    entorno.ejecutor = async (archivo, args) => {
      entorno.llamadas.push({ archivo, args })
      return { stdout: JSON.stringify(apps), stderr: '', code: 0 }
    }
    const h = herramientasSistema({ entorno } as never).find((t) => t.name === 'abrir_aplicacion')!
    return { entorno, h }
  }
  it('«youtube» sin app instalada abre la web (antes: «No encontré ninguna aplicación»)', async () => {
    const { entorno, h } = crear()
    const r = await ejecutar(h, { nombre: 'YouTube' })
    expect(r.ok).toBe(true)
    expect(entorno.externos).toEqual(['https://www.youtube.com'])
  })
  it('un dominio escrito tal cual también se abre', async () => {
    const { entorno, h } = crear()
    expect((await ejecutar(h, { nombre: 'eltiempo.com' })).ok).toBe(true)
    expect(entorno.externos).toEqual(['https://eltiempo.com/'])
  })
  it('si hay una app instalada con ese nombre, gana la app', async () => {
    const { entorno, h } = crear([{ Name: 'Netflix', AppID: '4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App' }])
    const r = await ejecutar(h, { nombre: 'netflix' })
    expect(r.content).toBe('Abrí Netflix.')
    expect(entorno.externos).toEqual([])
    expect(entorno.llamadas.at(-1)).toEqual({ archivo: 'explorer.exe', args: ['shell:AppsFolder\\4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App'] })
  })
  it('un nombre desconocido sigue fallando con un mensaje en español', async () => {
    const { h } = crear()
    expect((await ejecutar(h, { nombre: 'programa inexistente' })).content).toMatch(/No encontré ninguna aplicación/)
  })
})

describe('validación: porcentajes', () => {
  it('«50%» y «50 %» valen como número (volumen y brillo)', () => {
    const esquema = { properties: { cantidad: { type: 'number', minimum: 0, maximum: 100 } } }
    expect(validarArgumentos(esquema, { cantidad: '50%' })).toEqual({ ok: true, valor: { cantidad: 50 }, errores: [] })
    expect(validarArgumentos(esquema, { cantidad: '50 %' }).valor).toEqual({ cantidad: 50 })
    expect(validarArgumentos(esquema, { cantidad: 'mucho' }).ok).toBe(false)
  })
})

describe('inyección en PowerShell: ninguna herramienta integrada mete texto del modelo sin escapar', () => {
  const VENENO = ["x'; Start-Process calc; '", "x’; Start-Process calc; ’", 'x"; Start-Process calc; "', 'x$(Start-Process calc)', 'x`; Start-Process calc']
  const NOVENENO_CRUDO = [/x'; Start-Process calc/, /x’; Start-Process calc/]

  it('todas las herramientas con argumentos de texto, en Windows simulado', async () => {
    const dir = carpetaTemporal()
    const entorno = entornoFalso(dir, { plataforma: 'win32' })
    const integradas = crearIntegradas({ entorno, settings: ajustesFalsos(dir), memory: memoriaFalsa() as never })
    let probadas = 0
    let conVeneno = 0
    for (const h of integradas.herramientas) {
      if (h.name === 'ejecutar_powershell') continue // arbitrario a propósito: desactivado por defecto y siempre confirmado
      const props = (h.parameters.properties ?? {}) as Record<string, { type?: string; enum?: unknown[] }>
      const texto = Object.entries(props).filter(([, p]) => p.type === 'string' && !p.enum)
      if (!texto.length) continue
      for (const veneno of VENENO) {
        const args: Record<string, unknown> = {}
        for (const [k] of texto) args[k] = veneno
        for (const [k, p] of Object.entries(props)) if (p.enum) args[k] = p.enum[0]
        entorno.llamadas.length = 0
        await ejecutar(h, args).catch(() => undefined)
        for (const l of entorno.llamadas) {
          const script = l.archivo === 'powershell.exe' ? decodificar(l.args) : l.args.join(' ')
          if (script.includes('Start-Process calc')) conVeneno++
          for (const patron of NOVENENO_CRUDO) expect(script, `${h.name}: ${veneno}`).not.toMatch(patron)
        }
      }
      probadas++
    }
    integradas.detener()
    expect(probadas).toBeGreaterThan(15)
    // la prueba sí llega a generar scripts con el texto (escapado) dentro
    expect(conVeneno).toBeGreaterThan(0)
  })
})

describe('inventario de aplicaciones instaladas', () => {
  const crear = (apps: unknown[], dataDir?: string) => {
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    entorno.ejecutor = async (archivo, args) => {
      entorno.llamadas.push({ archivo, args })
      return { stdout: JSON.stringify(apps), stderr: '', code: 0 }
    }
    const hs = herramientasSistema({ entorno, settings: dataDir ? { dataDir } : undefined } as never)
    return { entorno, abrir: hs.find((t) => t.name === 'abrir_aplicacion')!, listar: hs.find((t) => t.name === 'aplicaciones_instaladas')! }
  }
  const APPS = [
    { Name: 'Brave', AppID: 'Brave' },
    { Name: 'Spotify', AppID: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify' },
    { Name: 'LM Studio', AppID: 'C:\\Users\\J\\AppData\\Local\\Programs\\LM Studio\\LM Studio.exe', tipo: 'exe' },
    { Name: 'Desinstalar Brave', AppID: 'x' },
    { Name: 'Spotify', AppID: 'C:\\Users\\J\\AppData\\Roaming\\Spotify\\Spotify.exe', tipo: 'exe' }
  ]
  it('depura duplicados y desinstaladores, y prefiere el menú Inicio al registro', async () => {
    const { depurarApps } = await import('../../../src/main/herramientas/integradas/inventarioApps')
    const d = depurarApps(APPS as never)
    expect(d.map((a) => a.Name)).toEqual(['Brave', 'LM Studio', 'Spotify'])
    expect(d.find((a) => a.Name === 'Spotify')!.tipo).toBeUndefined()
  })
  it('destacadas: las conocidas con su nombre habitual', async () => {
    const { appsDestacadas } = await import('../../../src/main/herramientas/integradas/inventarioApps')
    expect(appsDestacadas([{ Name: 'Brave' }, { Name: 'Spotify' }, { Name: 'LM Studio' }, { Name: 'Visual Studio Code' }, { Name: 'Calculadora' }])).toEqual(['Brave', 'Spotify', 'Visual Studio Code', 'LM Studio'])
  })
  it('abre un programa que solo está en el registro (con su .exe)', async () => {
    const { entorno, abrir } = crear(APPS)
    const r = await ejecutar(abrir, { nombre: 'lm studio' })
    expect(r.content).toBe('Abrí LM Studio.')
    expect(decodificar(entorno.llamadas.at(-1)!.args)).toContain("Start-Process -FilePath 'C:\\Users\\J\\AppData\\Local\\Programs\\LM Studio\\LM Studio.exe'")
  })
  it('si no existe, sugiere las más parecidas', async () => {
    const { abrir } = crear(APPS)
    const r = await ejecutar(abrir, { nombre: 'studio de musica' })
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/más parecidas son: LM Studio/)
  })
  it('aplicaciones_instaladas lista y filtra', async () => {
    const { listar } = crear(APPS)
    const todo = await ejecutar(listar, {})
    expect(todo.content).toMatch(/Hay 3 aplicaciones instaladas \(destacadas: Brave, Spotify, LM Studio\)/)
    expect((await ejecutar(listar, { filtro: 'spoti' })).content).toBe('Coinciden 1: Spotify.')
  })
  it('se guarda en disco para tenerlo desde el arranque', async () => {
    const dir = carpetaTemporal()
    const { listar } = crear(APPS, dir)
    await ejecutar(listar, {})
    const { crearInventarioApps } = await import('../../../src/main/herramientas/integradas/inventarioApps')
    const inv = crearInventarioApps(entornoFalso(dir, { plataforma: 'win32' }), dir)
    expect(inv.destacadas()).toEqual(['Brave', 'Spotify', 'LM Studio'])
  })
  it('van al prompt del cerebro', async () => {
    const { buildSystemPrompt } = await import('../../../src/main/cerebro/contexto')
    const p = buildSystemPrompt({
      settings: { assistantName: 'Zenpas', userName: '', personality: 'Eres Zenpas.', language: 'es', memoryEnabled: false },
      memories: [],
      tools: [{ name: 'abrir_aplicacion', description: '', parameters: {}, risk: 'moderado', source: 'integrada', enabled: true }] as never,
      appsInstaladas: ['Brave', 'Spotify']
    })
    expect(p).toContain('Aplicaciones instaladas en este equipo que puedes abrir con abrir_aplicacion: Brave, Spotify.')
  })
})

describe('crear_archivo dentro de una carpeta (caso real: la nota quedaba en el escritorio)', () => {
  it('acepta «escritorio/Carpeta» y el nombre de una carpeta que ya existe', async () => {
    const { existsSync, mkdirSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { herramientasArchivos } = await import('../../../src/main/herramientas/integradas/archivos')
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    const [crear] = herramientasArchivos({ entorno } as never)
    const r = await ejecutar(crear!, { nombre: 'nota.txt', contenido: 'hola', carpeta: 'escritorio/Prueba Zenpas' })
    expect(r.ok).toBe(true)
    expect(existsSync(join(entorno.rutas.escritorio, 'Prueba Zenpas', 'nota.txt'))).toBe(true)
    mkdirSync(join(entorno.rutas.escritorio, 'Facturas'), { recursive: true })
    await ejecutar(crear!, { nombre: 'enero.txt', contenido: 'x', carpeta: 'Facturas' })
    expect(existsSync(join(entorno.rutas.escritorio, 'Facturas', 'enero.txt'))).toBe(true)
    expect((await ejecutar(crear!, { nombre: 'x.txt', contenido: 'x', carpeta: 'no existe' })).ok).toBe(false)
    // «..» no sale de la carpeta: se limpia como nombre
    const fuera = await ejecutar(crear!, { nombre: 'x.txt', contenido: 'x', carpeta: 'escritorio/../../fuera' })
    if (fuera.ok) expect(String((fuera as { data?: { ruta: string } }).data?.ruta)).toContain(entorno.rutas.escritorio)
  })
})

describe('eliminar «escritorio/Carpeta» (caso real: buscaba en Desktop\\escritorio)', () => {
  it('la carpeta nombrada en la ruta manda, y sin carpeta también mira el escritorio', async () => {
    const { mkdirSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { encontrarElemento } = await import('../../../src/main/herramientas/integradas/archivos')
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    const destino = join(entorno.rutas.escritorio, 'Prueba Zenpas')
    mkdirSync(destino, { recursive: true })
    expect(await encontrarElemento(entorno, 'escritorio/Prueba Zenpas', 'escritorio')).toEqual({ ruta: destino })
    expect(await encontrarElemento(entorno, 'Prueba Zenpas')).toEqual({ ruta: destino })
  })
})

describe('crear_nota dentro de una carpeta (caso real: la nota iba a Zenpas\\Notas)', () => {
  it('con «carpeta» se guarda ahí', async () => {
    const { existsSync, mkdirSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { herramientasPersonales } = await import('../../../src/main/herramientas/integradas/personal')
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    mkdirSync(join(entorno.rutas.escritorio, 'Prueba Zenpas'), { recursive: true })
    const nota = herramientasPersonales({ entorno, memory: memoriaFalsa(), settings: ajustesFalsos(carpetaTemporal()) } as never).find((t) => t.name === 'crear_nota')!
    const r = await ejecutar(nota, { titulo: 'hola', contenido: 'hola', carpeta: 'escritorio/Prueba Zenpas' })
    expect(r.ok).toBe(true)
    expect(existsSync(join(entorno.rutas.escritorio, 'Prueba Zenpas', 'hola.md'))).toBe(true)
  })
})
