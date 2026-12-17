/**
 * Prueba REAL de la voz neural en Chrome headless:
 *   node tests/renderer/voz/real/ejecutar.mjs [vozId] [salida.wav]
 * Empaqueta prueba.ts con Vite, la sirve en localhost y la ejecuta con Playwright. Requiere
 * acceso a huggingface.co y cdn.jsdelivr.net para la primera descarga.
 */
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'vite'

const aqui = fileURLToPath(new URL('.', import.meta.url))
const salidaBuild = '/tmp/zenpas-voz-neural-prueba'
const voz = process.argv[2] || 'es_MX-claude-high'
const wav = process.argv[3] || '/mnt/project-files/capturas/voz-neural-muestra.wav'
const frase = 'Hola, soy Zenpas, tu asistente personal. Todos los sistemas funcionan con normalidad.'
// modelo ONNX diminuto para comprobar que el runtime arranca aunque no haya red
const modeloPrueba = process.env.MODELO_PRUEBA || '/usr/local/lib/python3.13/dist-packages/onnxruntime/datasets/mul_1.onnx'

await build({ configFile: join(aqui, 'vite.config.mjs') })

const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' }
const servidor = createServer(async (req, res) => {
  try {
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const archivo = ruta === '/__modelo_prueba.onnx' ? modeloPrueba : join(salidaBuild, ruta === '/' ? 'index.html' : ruta)
    if (!resolve(archivo).startsWith(salidaBuild) && archivo !== modeloPrueba) throw new Error('fuera')
    const datos = await readFile(archivo)
    res.writeHead(200, { 'Content-Type': tipos[extname(archivo)] || 'application/octet-stream' })
    res.end(datos)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
const puerto = servidor.address().port

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright')
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
const navegador = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
  proxy: proxy ? { server: proxy, bypass: '127.0.0.1,localhost' } : undefined
})
try {
  const pagina = await navegador.newPage({ ignoreHTTPSErrors: false })
  const consola = []
  pagina.on('console', (m) => consola.push(`[${m.type()}] ${m.text()}`))
  pagina.on('pageerror', (e) => consola.push(`[pageerror] ${e.message}`))
  await pagina.goto(`http://127.0.0.1:${puerto}/`)
  await pagina.waitForFunction(() => typeof window.probarVozNeural === 'function')
  const r = await pagina.evaluate(
    ([v, f]) => window.probarVozNeural(v, f, '/__modelo_prueba.onnx'),
    [voz, frase]
  )
  const { wavBase64, ...resumen } = r
  resumen.progreso = resumen.progreso.length ? [resumen.progreso[0], '…', resumen.progreso.at(-1)] : []
  console.log(JSON.stringify(resumen, null, 2))
  if (wavBase64) {
    await mkdir(join(wav, '..'), { recursive: true })
    await writeFile(wav, Buffer.from(wavBase64, 'base64'))
    console.log(`WAV escrito en ${wav}`)
  }
  const relevantes = consola.filter((l) => !/\[debug\]/.test(l)).slice(-15)
  if (relevantes.length) console.log('Consola:\n' + relevantes.join('\n'))
  process.exitCode = r.sintesis?.ok ? 0 : 2
} finally {
  await navegador.close()
  servidor.close()
}
