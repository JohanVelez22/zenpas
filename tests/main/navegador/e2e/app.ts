/**
 * Prueba de integración REAL del Navegador de Zenpas (Electron + Chromium, sin internet).
 * La empaqueta y lanza tests/main/navegador/e2e/ejecutar.mjs. Sirve páginas locales con un servidor
 * http de Node y ejercita abrir/leer/clic/escribir/teclas/desplazar/atrás/captura/ver/descargas/seguridad.
 * Imprime una línea «RESULTADO {json}» y sale con código 0 si todo pasó.
 */
import { app, BrowserWindow } from 'electron'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crearNavegador, ErrorNavegador, formatearLectura, type Navegador } from '../../../../src/main/navegador'

declare const __SCRIPT_REACT__: string

const tmp = mkdtempSync(join(tmpdir(), 'zenpas-nav-e2e-'))
app.setPath('userData', join(tmp, 'datos'))
app.setPath('downloads', join(tmp, 'descargas'))

const agentes: string[] = []

const PAGINA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Prueba Zenpas</title>
<style>#tapa{position:fixed;left:0;top:0;width:10px;height:10px}</style></head><body>
<nav><a href="/menu">Menú que no debe salir en el texto</a></nav>
<main>
<h1>Página de prueba</h1>
<p>Este es el primer párrafo con <strong>texto importante</strong> para leer.</p>
<ul><li>Elemento uno</li><li>Elemento dos</li></ul>
<table><tr><th>Ciudad</th><th>Habitantes</th></tr><tr><td>Bogotá</td><td>8 millones</td></tr></table>
<a id="enlace2" href="/pagina2">Ir a la página dos</a>
<a id="nueva" href="/pagina2?nueva=1" target="_blank">Abrir en ventana nueva</a>
<a id="malo" href="file:///etc/passwd">Enlace a archivo local</a>
<a href="/archivo.txt">Descargar archivo</a>
<label for="nombre">Nombre</label><input id="nombre" name="nombre">
<div id="eco"></div>
<label for="clave">Contraseña</label><input id="clave" type="password">
<input id="tarjeta" autocomplete="cc-number" placeholder="1234 5678">
<label for="pais">País</label><select id="pais"><option value="">Elige</option><option value="co">Colombia</option><option value="es">España</option></select>
<button id="enviar" type="button" onclick="document.getElementById('estado').textContent='¡Enviado!'">Enviar datos</button>
<div id="estado"></div>
<div id="raiz-react"></div>
<form action="/resultado" method="get"><input name="q" aria-label="Buscar en el sitio"></form>
<div style="height:3000px"></div><p id="final">Final de la página</p>
</main>
<script>
document.getElementById('nombre').addEventListener('input', function (e) { document.getElementById('eco').textContent = 'eco:' + e.target.value })
</script>
<script src="/react.js"></script>
</body></html>`

function servidor(): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    agentes.push(String(req.headers['user-agent'] ?? ''))
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(PAGINA)
    }
    if (url.pathname === '/react.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      return res.end(__SCRIPT_REACT__)
    }
    if (url.pathname === '/pagina2') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end('<!doctype html><title>Página dos</title><h1>Segunda página</h1><p>Contenido de la segunda página.</p>')
    }
    if (url.pathname === '/resultado') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(`<!doctype html><title>Resultado</title><p>Buscaste: ${(url.searchParams.get('q') ?? '').replace(/[<>&]/g, '')}</p>`)
    }
    if (url.pathname === '/archivo.txt') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="../informe.txt"' })
      return res.end('contenido de la descarga')
    }
    res.writeHead(404)
    res.end('no')
  })
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` })))
}

const resultados: { prueba: string; ok: boolean; detalle?: string }[] = []
async function prueba(nombre: string, fn: () => Promise<void | string>): Promise<void> {
  try {
    const d = await fn()
    resultados.push({ prueba: nombre, ok: true, ...(d ? { detalle: d } : {}) })
  } catch (e) {
    resultados.push({ prueba: nombre, ok: false, detalle: (e as Error)?.stack ?? String(e) })
  }
}
function afirmar(c: unknown, msg: string): asserts c {
  if (!c) throw new Error(msg)
}
async function lanza(fn: () => Promise<unknown>, codigo: string): Promise<string> {
  try {
    await fn()
  } catch (e) {
    afirmar(e instanceof ErrorNavegador && e.codigo === codigo, `se esperaba ErrorNavegador ${codigo} y llegó ${String(e)}`)
    return e.message
  }
  throw new Error(`se esperaba un error ${codigo}`)
}
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const pagina = (): Electron.WebContents => BrowserWindow.getAllWindows()[0]!.webContents
const enPagina = <T>(codigo: string): Promise<T> => pagina().executeJavaScript(codigo) as Promise<T>

async function main(): Promise<void> {
  await app.whenReady()
  const { server, base } = await servidor()
  const nav: Navegador = crearNavegador({
    dataDir: join(tmp, 'datos'),
    describirImagen: async (png, pregunta) => `imagen de ${png.length} bytes; pregunta: ${pregunta}`
  })

  await prueba('estado inicial cerrado', async () => {
    afirmar(!nav.status().open, 'debería estar cerrado')
    await lanza(() => nav.leer(), 'cerrado')
  })
  await prueba('bloquea esquemas peligrosos', async () => {
    await lanza(() => nav.abrir('javascript:alert(1)'), 'url')
    await lanza(() => nav.abrir('file:///etc/passwd'), 'url')
    await lanza(() => nav.abrir('data:text/html,<h1>x</h1>'), 'url')
    afirmar(!nav.status().open, 'no debe abrir la ventana con una URL bloqueada')
  })
  await prueba('abrir página local', async () => {
    const r = await nav.abrir(`${base}/`)
    afirmar(r.titulo === 'Prueba Zenpas', `título: ${r.titulo}`)
    const s = nav.status()
    afirmar(s.open && s.url === `${base}/`, JSON.stringify(s))
    afirmar(BrowserWindow.getAllWindows()[0]!.isVisible(), 'la ventana debe ser visible')
  })
  await prueba('user agent sin Electron', async () => {
    const ua = agentes[agentes.length - 1] ?? ''
    afirmar(/Chrome\/\d+\.0\.0\.0/.test(ua) && !/Electron|zenpas/i.test(ua), ua)
    return ua
  })

  let ids: Record<string, number> = {}
  await prueba('leer: texto principal y elementos', async () => {
    await espera(300) // React monta su componente
    const r = await nav.leer()
    afirmar(r.texto.includes('# Página de prueba'), 'falta el encabezado')
    afirmar(r.texto.includes('primer párrafo con texto importante'), 'falta el párrafo')
    afirmar(r.texto.includes('- Elemento uno'), 'falta la lista')
    afirmar(r.texto.includes('| Bogotá | 8 millones |'), 'falta la tabla')
    afirmar(!r.texto.includes('Menú que no debe salir'), 'el menú nav no debería salir')
    const por = (t: string): number => r.elementos.find((e) => e.etiqueta.includes(t))?.id ?? -1
    ids = { enlace2: por('Ir a la página dos'), nombre: por('Nombre'), clave: por('Contraseña'), enviar: por('Enviar datos'), react: por('Buscar React') }
    afirmar(Object.values(ids).every((n) => n > 0), `ids: ${JSON.stringify(ids)}`)
    afirmar(r.elementos.find((e) => e.id === ids['clave'])?.sensible === true, 'la contraseña debe marcarse sensible')
    afirmar(r.elementos.some((e) => e.sensible && e.etiqueta.includes('1234')), 'la tarjeta (cc-number) debe marcarse sensible')
    // índices estables al volver a leer
    const r2 = await nav.leer()
    afirmar(r2.elementos.find((e) => e.etiqueta.includes('Nombre'))?.id === ids['nombre'], 'índices no estables')
    if (process.env['ZENPAS_E2E_VERBOSO']) console.log(formatearLectura(r))
    return `${r.elementos.length} elementos, ${r.texto.length} caracteres`
  })
  await prueba('escribir por índice (eventos input)', async () => {
    const m = await nav.escribir(ids['nombre']!, 'Hola "Zenpas"\'); alert(1); //')
    afirmar(m.startsWith('Escribí'), m)
    const eco = await enPagina<string>("document.getElementById('eco').textContent")
    afirmar(eco === 'eco:Hola "Zenpas"\'); alert(1); //', `eco: ${eco}`)
    // reemplaza el contenido anterior
    await nav.escribir('Nombre', 'Segundo')
    const v = await enPagina<string>("document.getElementById('nombre').value")
    afirmar(v === 'Segundo', `valor: ${v}`)
  })
  await prueba('escribir en input controlado de React', async () => {
    await nav.escribir(ids['react']!, 'reactivo')
    const eco = await enPagina<string>("document.getElementById('react-eco').textContent")
    afirmar(eco === 'Eco: reactivo', `eco React: ${eco}`)
  })
  await prueba('nunca escribe contraseñas ni tarjetas', async () => {
    await lanza(() => nav.escribir(ids['clave']!, 'secreto'), 'campo_sensible')
    await lanza(() => nav.escribir('css:#tarjeta', '4111111111111111'), 'campo_sensible')
    await enPagina("document.getElementById('clave').focus(); 1")
    await lanza(() => nav.teclas('a'), 'campo_sensible')
    await lanza(() => nav.teclas('Ctrl+V'), 'campo_sensible')
    const v = await enPagina<string>("document.getElementById('clave').value + '|' + document.getElementById('tarjeta').value")
    afirmar(v === '|', `los campos sensibles deben seguir vacíos: ${v}`)
  })
  await prueba('elegir opción de lista', async () => {
    const m = await nav.escribir('País', 'colombia')
    const v = await enPagina<string>("document.getElementById('pais').value")
    afirmar(v === 'co', `select: ${v} (${m})`)
  })
  await prueba('clic por texto visible', async () => {
    await nav.clic('Enviar datos')
    const v = await enPagina<string>("document.getElementById('estado').textContent")
    afirmar(v === '¡Enviado!', `estado: ${v}`)
  })
  await prueba('clic por índice navega y atrás vuelve', async () => {
    const m = await nav.clic(ids['enlace2']!)
    afirmar(nav.status().url === `${base}/pagina2`, `url: ${nav.status().url} (${m})`)
    const r = await nav.leer()
    afirmar(r.texto.includes('Contenido de la segunda página'), 'texto de la página 2')
    await nav.atras()
    afirmar(nav.status().url === `${base}/`, `tras atrás: ${nav.status().url}`)
    await nav.adelante()
    afirmar(nav.status().url === `${base}/pagina2`, `tras adelante: ${nav.status().url}`)
    await nav.atras()
  })
  await prueba('target=_blank y window.open se abren en la misma ventana', async () => {
    await nav.clic('Abrir en ventana nueva')
    await espera(500)
    await nav.esperarCarga(5000)
    afirmar(BrowserWindow.getAllWindows().length === 1, 'no debe haber ventanas nuevas')
    afirmar(nav.status().url === `${base}/pagina2?nueva=1`, `url: ${nav.status().url}`)
    await enPagina(`window.open(${JSON.stringify(`${base}/pagina2?abierta=1`)}); 1`)
    await espera(500)
    await nav.esperarCarga(5000)
    afirmar(BrowserWindow.getAllWindows().length === 1, 'window.open no debe crear ventanas')
    afirmar(nav.status().url === `${base}/pagina2?abierta=1`, `url: ${nav.status().url}`)
    await nav.abrir(`${base}/`)
  })
  await prueba('navegación a file: bloqueada', async () => {
    await nav.clic('Enlace a archivo local')
    await espera(300)
    afirmar(nav.status().url === `${base}/`, `url: ${nav.status().url}`)
    await enPagina("location.href = 'file:///etc/passwd'; 1")
    await espera(400)
    afirmar(nav.status().url === `${base}/`, `url: ${nav.status().url}`)
  })
  await prueba('escribir y enviar con Intro', async () => {
    await nav.escribir('Buscar en el sitio', 'zenpas navegador', true)
    afirmar(nav.status().url === `${base}/resultado?q=zenpas+navegador`, `url: ${nav.status().url}`)
    const r = await nav.leer()
    afirmar(r.texto.includes('Buscaste: zenpas navegador'), r.texto)
    await nav.atras()
  })
  await prueba('teclas y desplazar', async () => {
    afirmar((await nav.teclas('Tab')) === 'Pulsé Tabulador.', 'tab')
    await lanza(() => nav.teclas('tecla rarísima'), 'tecla')
    const m = await nav.desplazar('fin')
    const y = await enPagina<number>('scrollY')
    afirmar(y > 1000, `scrollY ${y} (${m})`)
    await nav.desplazar('inicio')
    afirmar((await enPagina<number>('scrollY')) === 0, 'vuelve al inicio')
  })
  await prueba('captura y ver', async () => {
    const png = await nav.captura()
    afirmar(png.subarray(1, 4).toString() === 'PNG' && png.length > 1000, `png de ${png.length} bytes`)
    const d = await nav.ver('¿Qué hay?')
    afirmar(d.includes('pregunta: ¿Qué hay?'), d)
    afirmar(existsSync(join(tmp, 'datos', 'navegador', 'ultima-captura.png')), 'captura guardada')
    return `${png.length} bytes`
  })
  await prueba('descargas a la carpeta Descargas con nombre seguro', async () => {
    await nav.clic('Descargar archivo')
    for (let i = 0; i < 30 && nav.descargas()[0]?.estado !== 'completada'; i++) await espera(100)
    const d = nav.descargas()[0]
    afirmar(d && d.estado === 'completada', JSON.stringify(nav.descargas()))
    afirmar(d.ruta.startsWith(join(tmp, 'descargas')), d.ruta)
    afirmar(readFileSync(d.ruta, 'utf8') === 'contenido de la descarga', 'contenido')
    return d.ruta
  })
  await prueba('cerrar y recrear bajo demanda', async () => {
    const estados: boolean[] = []
    const quitar = nav.alCambiar((s) => estados.push(s.open))
    nav.close()
    afirmar(!nav.status().open && BrowserWindow.getAllWindows().length === 0, 'cerrado')
    await nav.abrir(`${base}/pagina2`)
    afirmar(nav.status().open && nav.status().title === 'Página dos', JSON.stringify(nav.status()))
    quitar()
    afirmar(estados.includes(false) && estados.includes(true), JSON.stringify(estados))
  })

  nav.dispose()
  server.close()
  const fallos = resultados.filter((r) => !r.ok)
  console.log('RESULTADO ' + JSON.stringify({ total: resultados.length, fallos: fallos.length, resultados }))
  app.exit(fallos.length ? 1 : 0)
}

app.on('window-all-closed', () => {
  /* la prueba decide cuándo salir */
})
setTimeout(() => {
  console.log('RESULTADO ' + JSON.stringify({ total: resultados.length, fallos: -1, error: 'tiempo agotado', resultados }))
  app.exit(2)
}, 120_000).unref()
main().catch((e) => {
  console.log('RESULTADO ' + JSON.stringify({ total: 0, fallos: -1, error: String((e as Error)?.stack ?? e) }))
  app.exit(3)
})
