#!/usr/bin/env node
/**
 * Capturas de la interfaz de Zenpas sin Electron.
 *  1. Construye solo el renderer con Vite (mock de window.zenpas + voz simulada) en un dir temporal.
 *  2. Lo sirve con un servidor estático mínimo de Node.
 *  3. Abre Chrome headless con Playwright (si existe) y guarda PNG en el directorio de salida.
 *
 * Uso: node scripts/capturas.mjs [directorio-salida]   (por defecto /mnt/project-files/capturas/)
 *      SOLO=orbe-reposo,chat node scripts/capturas.mjs  → solo esas capturas
 */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const salida = (process.argv[2] ?? '/mnt/project-files/capturas/').replace(/\/?$/, '/')
const solo = process.env.SOLO ? new Set(process.env.SOLO.split(',')) : null

/* ───── 1. build del renderer ───── */
const { build } = await import(join(raiz, 'node_modules/vite/dist/node/index.js')).catch(() => import('vite'))
const react = (await import('@vitejs/plugin-react')).default
const destino = mkdtempSync(join(tmpdir(), 'zenpas-capturas-'))
const stubVoz = join(raiz, 'scripts/vozStub.ts')

console.log('› Construyendo el renderer en', destino)
await build({
  configFile: false,
  logLevel: 'warn',
  root: join(raiz, 'src/renderer'),
  base: './',
  resolve: {
    alias: {
      '@renderer': join(raiz, 'src/renderer/src'),
      '@shared': join(raiz, 'src/shared')
    }
  },
  plugins: [
    {
      name: 'zenpas-voz-falsa',
      enforce: 'pre',
      resolveId(fuente, importador) {
        // el hook de voz real carga Whisper y el micrófono: en capturas usamos el simulado
        if (importador && /[\\/]estado[\\/]/.test(importador) && (fuente === '../voz' || fuente === '@renderer/voz')) return stubVoz
        return null
      }
    },
    react()
  ],
  worker: { format: 'es' },
  build: { outDir: destino, emptyOutDir: true, sourcemap: false, reportCompressedSize: false, chunkSizeWarningLimit: 4000 }
})

/* ───── 2. servidor estático ───── */
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json' }
const servidor = createServer((req, res) => {
  const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  let archivo = join(destino, ruta === '/' ? 'index.html' : ruta)
  if (!archivo.startsWith(destino) || !existsSync(archivo) || statSync(archivo).isDirectory()) archivo = join(destino, 'index.html')
  res.writeHead(200, { 'content-type': TIPOS[extname(archivo)] ?? 'application/octet-stream' })
  res.end(readFileSync(archivo))
})
await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${servidor.address().port}/`
console.log('› Sirviendo en', base)

/* ───── 3. navegador ───── */
function buscarPlaywright() {
  const candidatos = [join(raiz, 'node_modules')]
  try {
    candidatos.push(execSync('npm root -g', { encoding: 'utf8' }).trim())
  } catch {
    /* sin npm global */
  }
  for (const c of candidatos) {
    try {
      return createRequire(join(c, 'x.js'))('playwright')
    } catch {
      /* siguiente */
    }
  }
  return null
}
function buscarChrome() {
  for (const n of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try {
      const p = execSync(`command -v ${n}`, { encoding: 'utf8' }).trim()
      if (p) return p
    } catch {
      /* siguiente */
    }
  }
  return undefined
}

const pw = buscarPlaywright()
if (!pw) {
  console.error('✗ Playwright no está disponible; no se pueden tomar capturas. El build quedó en', destino)
  servidor.close()
  process.exit(2)
}
const navegador = await pw.chromium.launch({
  executablePath: buscarChrome(),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--force-color-profile=srgb', '--font-render-hinting=none']
})

const ANCHO = 1280
const ALTO = 800
const capturas = [
  ['orbe-reposo', '?estado=reposo'],
  ['orbe-escuchando', '?estado=escuchando'],
  ['orbe-pensando', '?estado=pensando'],
  ['orbe-hablando', '?estado=hablando&chat=0'],
  ['orbe-ejecutando', '?estado=ejecutando'],
  ['orbe-error', '?estado=error'],
  ['orbe-estilo-anillos', '?estado=escuchando&estilo=anillos'],
  ['orbe-estilo-plasma', '?estado=hablando&estilo=plasma'],
  ['orbe-estilo-ecualizador', '?estado=hablando&estilo=ecualizador&tema=ironman'],
  ['orbe-estilo-radar', '?estado=pensando&estilo=radar&tema=matrix'],
  ['orbe-estilo-minimo', '?estado=reposo&estilo=minimo&tema=oceano'],
  ['orbe-acento-violeta', '?estado=reposo&acento=ff5cc8&estilo=plasma'],
  ['chat', '?chat=1&estado=reposo'],
  ['chat-estrecho', '?chat=1&estado=hablando', { ancho: 860, alto: 640 }],
  ['ajustes-general', '?vista=ajustes&tab=general'],
  ['ajustes-cerebro', '?vista=ajustes&tab=cerebro'],
  ['ajustes-cerebro-modelos', '?vista=ajustes&tab=cerebro', { accion: 'cerebro' }],
  ['ajustes-cerebro-ollama', '?vista=ajustes&tab=cerebro', { accion: 'cerebro-ollama', alto: 1100 }],
  ['ajustes-motor-local', '?vista=ajustes&tab=local'],
  ['ajustes-voz', '?vista=ajustes&tab=voz&estado=escuchando'],
  ['voz-calibrar', '?vista=ajustes&tab=voz', { accion: 'voz-calibrar' }],
  ['ajustes-seguridad', '?vista=ajustes&tab=seguridad'],
  ['ajustes-apariencia', '?vista=ajustes&tab=apariencia'],
  ['ajustes-mcp', '?vista=ajustes&tab=mcp', { desplazar: '.plantillas-mcp' }],
  ['ajustes-mcp-plantilla', '?vista=ajustes&tab=mcp', { accion: 'mcp-plantilla' }],
  ['ajustes-plugins', '?vista=ajustes&tab=plugins'],
  ['ajustes-plugins-explorar', '?vista=ajustes&tab=plugins&plugins=explorar'],
  ['herramientas', '?vista=herramientas'],
  ['memoria', '?vista=memoria'],
  ['conversaciones', '?vista=conversaciones'],
  ['confirmacion', '?confirmar=1&estado=ejecutando'],
  ['confirmacion-moderada', '?confirmar=moderado&estado=ejecutando'],
  ['onboarding', '?onboarding=1'],
  ['onboarding-cerebro', '?onboarding=1&paso=1&descarga=0', { accion: 'onb-local' }],
  ['onboarding-voz', '?onboarding=1&paso=2'],
  ['onboarding-vision', '?onboarding=1&paso=3'],
  ['onboarding-listo', '?onboarding=1&paso=4'],
  ['compacto', '?compacto=1&estado=hablando', { ancho: 380, alto: 460 }],
  ['error-toast', '?estado=error', { accion: 'error' }],
  // fase 2: contactos, visión, voz neural, mensajería y navegador
  ['contactos', '?vista=contactos'],
  ['contactos-editar', '?vista=contactos', { accion: 'editar-contacto' }],
  ['contactos-nuevo', '?vista=contactos&editar=nuevo'],
  ['ajustes-vision', '?vista=ajustes&tab=vision'],
  ['ajustes-vision-modelos', '?vista=ajustes&tab=vision', { accion: 'vision-modelos' }],
  ['ajustes-vision-ollama', '?vista=ajustes&tab=vision&vision=ollama'],
  ['ajustes-voz-elevenlabs', '?vista=ajustes&tab=voz&tts=elevenlabs', { accion: 'voz-eleven' }],
  ['ajustes-voz-propio', '?vista=ajustes&tab=voz&tts=propio', { desplazar: '.campo-linea' }],
  ['ajustes-voz-neural', '?vista=ajustes&tab=voz&tts=neural', { accion: 'voz-neural' }],
  ['ajustes-general-pais', '?vista=ajustes&tab=general'],
  ['chat-fase2', '?chat=fase2&estado=reposo'],
  ['confirmacion-whatsapp', '?confirmar=whatsapp&estado=ejecutando'],
  ['confirmacion-telegram', '?confirmar=telegram&estado=ejecutando'],
  ['navegador-chip', '?navegador=1&estado=reposo'],
  ['navegador-chip-estrecho', '?navegador=1&estado=hablando', { ancho: 860, alto: 640 }],
  ['onboarding-voz-neural', '?onboarding=1&paso=2&tts=neural'],
  // rutinas
  ['rutinas', '?vista=rutinas'],
  ['rutinas-editar', '?vista=rutinas&editar=rutina-buenos-dias'],
  ['rutinas-editar-pasos', '?vista=rutinas&editar=rutina-modo-cine', { alto: 1500 }],
  // colores por estado, temas y orbe flotante
  ['apariencia-colores', '?vista=ajustes&tab=apariencia&tema=jarvis', { desplazar: '.colores-estado' }],
  ['apariencia-temas', '?vista=ajustes&tab=apariencia&tema=ironman', { desplazar: '.temas-orbe' }],
  ['apariencia-flotante', '?vista=ajustes&tab=apariencia&flotante=1', { desplazar: '.selector-esquina' }],
  ['widget', '?widget=1&escritorio=1&estado=hablando&tema=jarvis&subtitulo=1&tamflotante=200'],
  ['orbe-tema-ultron', '?estado=hablando&tema=ultron'],
  ['inicio-artico', '?tema=artico'],
  ['ajustes-general-solar', '?vista=ajustes&tema=solar'],
  // registro de eventos
  ['registro', '?vista=registro&registro=estatico'],
  ['registro-detalle', '?vista=registro&registro=estatico&expandir=log-4'],
  // reconocimiento del hablante («solo obedece a mi voz»)
  ['ajustes-voz-huella', '?vista=ajustes&tab=voz', { desplazar: '.huella-resumen' }],
  ['ajustes-voz-huella-registro', '?vista=ajustes&tab=voz', { accion: 'huella-registro' }],
  // control desde el celular
  ['ajustes-celular', '?vista=ajustes&tab=celular'],
  ['ajustes-celular-qr', '?vista=ajustes&tab=celular', { accion: 'celular-qr' }],
  ['ajustes-celular-telegram', '?vista=ajustes&tab=celular', { desplazar: '.guia-telegram' }],
  // correo y calendario
  ['ajustes-cuentas', '?vista=ajustes&tab=cuentas', { accion: 'cuentas-imap', alto: 1000 }],
  ['ajustes-cuentas-guia', '?vista=ajustes&tab=cuentas', { accion: 'cuentas-guia', alto: 1100 }],
  // huevo de pascua: autodestrucción en distintos momentos (ms desde que empieza)
  ['autodestruccion-cuenta', '?estado=reposo', { accion: 'autodestruccion', ms: 2900 }],
  ['autodestruccion-calor-1', '?estado=reposo', { accion: 'autodestruccion', ms: 1100 }],
  ['autodestruccion-calor-2', '?estado=reposo', { accion: 'autodestruccion', ms: 2200 }],
  ['autodestruccion-calor-3', '?estado=reposo', { accion: 'autodestruccion', ms: 3900 }],
  ['autodestruccion-calor-4', '?estado=reposo', { accion: 'autodestruccion', ms: 4900 }],
  ['autodestruccion-reconstruccion', '?estado=reposo', { accion: 'autodestruccion', ms: 9000 }],
  ['autodestruccion-explosion', '?estado=reposo', { accion: 'autodestruccion', ms: 5500 }],
  ['autodestruccion-glitch', '?estado=reposo', { accion: 'autodestruccion', ms: 6600 }],
  ['autodestruccion-impacto', '?estado=reposo', { accion: 'autodestruccion', ms: 5300 }],
  ['autodestruccion-onda', '?estado=reposo', { accion: 'autodestruccion', ms: 5900 }],
  ['cerebro-anadir-proveedor', '?vista=ajustes&tab=cerebro', { accion: 'anadir-proveedor' }],
  ['voz-susurro', '?vista=ajustes&tab=voz', { desplazar: '.motores-voz' }],
  ['inicio-con-chat', '?chat=1&estado=reposo', { ancho: 1100, alto: 700 }],
  ['inicio-ventana-normal', '?estado=hablando&chat=0', { ancho: 1024, alto: 700 }],
  // desplegables con el estilo del tema
  ['desplegable-general', '?vista=ajustes&tab=general', { accion: 'desplegable', nombre: 'Idioma' }],
  ['desplegable-musica', '?vista=ajustes&tab=general', { accion: 'desplegable', nombre: 'Servicio de música' }],
  ['desplegable-voz', '?vista=ajustes&tab=voz', { accion: 'desplegable', nombre: 'Modelo Whisper' }],
  ['desplegable-registro', '?vista=registro&registro=estatico', { accion: 'desplegable', nombre: 'Filtrar por módulo' }],
  ['desplegable-rutinas', '?vista=rutinas&editar=rutina-modo-cine', { accion: 'desplegable', nombre: 'Acción', alto: 900 }],
  ['autodestruccion-rearmado', '?estado=reposo', { accion: 'autodestruccion', ms: 9900 }]
]

mkdirSync(salida, { recursive: true })
const errores = []
for (const [nombre, consulta, opc = {}] of capturas) {
  if (solo && !solo.has(nombre)) continue
  const pagina = await navegador.newPage({ viewport: { width: opc.ancho ?? ANCHO, height: opc.alto ?? ALTO }, deviceScaleFactor: 1 })
  pagina.on('pageerror', (e) => errores.push(`${nombre}: ${e.message}`))
  pagina.on('console', (m) => m.type() === 'error' && errores.push(`${nombre} (consola): ${m.text()}`))
  await pagina.goto(base + consulta, { waitUntil: 'load' })
  await pagina.waitForSelector('.app, .compacto, .onboarding, .widget', { timeout: 15000 })
  if (opc.accion === 'autodestruccion') {
    await pagina.evaluate(() => window.dispatchEvent(new CustomEvent('zenpas:efecto', { detail: 'autodestruccion' })))
    await pagina.waitForTimeout(opc.ms)
  }
  if (opc.accion === 'anadir-proveedor') {
    await pagina.getByRole('button', { name: 'Añadir proveedor' }).click()
    await pagina.getByRole('button', { name: 'DeepSeek' }).click()
    await pagina.waitForTimeout(300)
  }
  if (opc.accion === 'cerebro') {
    await pagina.getByRole('button', { name: 'Ver modelos' }).click()
    await pagina.waitForSelector('.lista-modelos li')
    await pagina.getByRole('button', { name: 'Probar conexión' }).click()
    await pagina.waitForSelector('.prueba-resultado')
  }
  if (opc.accion === 'cerebro-ollama') {
    await pagina.getByText('Ollama', { exact: true }).first().click()
    await pagina.waitForSelector('.lista-modelos li .modelo-etiquetas')
    await pagina.getByRole('option', { name: /qwen3\.5:4b/ }).click()
    await pagina.waitForTimeout(300)
    await pagina.locator('.lista-modelos').scrollIntoViewIfNeeded()
  }
  if (opc.accion === 'mcp-plantilla') {
    await pagina.locator('.plantilla-mcp', { hasText: 'Notion' }).getByRole('button', { name: /Añadir/ }).click()
    await pagina.waitForSelector('.formulario-mcp')
    await pagina.waitForTimeout(500)
  }
  if (opc.accion === 'onb-local') {
    await pagina.locator('.onb-opcion').first().click()
    await pagina.waitForTimeout(1300)
  }
  if (opc.accion === 'editar-contacto') {
    await pagina.getByRole('button', { name: 'Editar Carlos Trabajo' }).click()
    await pagina.waitForSelector('.formulario-contacto')
  }
  if (opc.accion === 'vision-modelos') {
    await pagina.getByRole('button', { name: 'Ver modelos del proveedor' }).click()
    await pagina.waitForSelector('.lista-modelos li')
    await pagina.evaluate(() => document.querySelector('.pagina-contenido')?.scrollTo(0, 0))
  }
  if (opc.accion === 'desplegable') {
    const d = pagina.getByRole('combobox', { name: opc.nombre }).first()
    await d.scrollIntoViewIfNeeded()
    await d.click()
    await pagina.waitForSelector('.desplegable-panel')
    await pagina.keyboard.press('ArrowDown')
    await pagina.waitForTimeout(250)
  }
  if (opc.accion === 'voz-calibrar') {
    await pagina.getByRole('button', { name: 'Calibrar micrófono' }).click()
    await pagina.getByText('Sensibilidad ajustada').waitFor({ timeout: 8000 })
    await pagina.evaluate(() => {
      const c = document.querySelector('.pagina-contenido')
      const m = document.querySelector('.calibrar-micro')?.closest('.seccion')
      if (c && m) c.scrollTop += m.getBoundingClientRect().top - c.getBoundingClientRect().top - 12
    })
  }
  if (opc.accion === 'voz-eleven') {
    await pagina.getByRole('button', { name: 'Buscar', exact: true }).click()
    await pagina.waitForTimeout(400)
    await pagina.locator('.buscador-voces').scrollIntoViewIfNeeded()
  }
  if (opc.accion === 'voz-neural') {
    await pagina.locator('.voz-neural').filter({ hasText: 'Daniela' }).getByRole('button', { name: 'Descargar' }).click()
    await pagina.waitForTimeout(300)
    // encuadra la elección de motor y la lista de voces
    await pagina.evaluate(() => {
      const c = document.querySelector('.pagina-contenido')
      const m = document.querySelector('.motores-voz')
      if (c && m) c.scrollTop += m.getBoundingClientRect().top - c.getBoundingClientRect().top - 70
    })
  }
  if (opc.accion === 'huella-registro') {
    // asistente de registro en la frase 3/5 (la voz simulada «lee» cada frase en ~2,6 s)
    await pagina.getByRole('button', { name: 'Volver a registrar' }).click()
    await pagina.getByRole('button', { name: 'Empezar' }).click()
    await pagina.getByText('Frase 3 de 5').waitFor({ timeout: 15000 })
    await pagina.evaluate(() => {
      const c = document.querySelector('.pagina-contenido')
      const m = document.querySelector('.huella-asistente')?.closest('.seccion')
      if (c && m) c.scrollTop += m.getBoundingClientRect().top - c.getBoundingClientRect().top - 12
    })
  }
  if (opc.accion === 'celular-qr') {
    await pagina.getByRole('button', { name: 'Emparejar celular' }).click()
    await pagina.waitForSelector('.emparejar-panel img')
    await pagina.evaluate(() => {
      const c = document.querySelector('.pagina-contenido')
      const m = document.querySelector('.emparejar-panel')
      if (c && m) c.scrollTop += m.getBoundingClientRect().top - c.getBoundingClientRect().top - 150
    })
  }
  if (opc.accion === 'cuentas-imap' || opc.accion === 'cuentas-guia') {
    await pagina.waitForSelector('.cuentas-lista, .cuentas-vacio')
    await pagina.getByRole('tab', { name: opc.accion === 'cuentas-guia' ? /Google/ : /IMAP/ }).click()
    if (opc.accion === 'cuentas-imap') await pagina.getByRole('button', { name: 'Gmail (contraseña de aplicación)' }).click()
    await pagina.waitForSelector('.cuentas-panel')
    if (opc.accion === 'cuentas-guia') {
      await pagina.evaluate(() => {
        const c = document.querySelector('.pagina-contenido')
        const m = document.querySelector('.cuentas-opciones')
        if (c && m) c.scrollTop += m.getBoundingClientRect().top - c.getBoundingClientRect().top - 12
      })
    }
  }
  if (opc.accion === 'error') {
    await pagina.evaluate(() => {
      // provoca un error del cerebro a través de la API falsa
      window.__forzarError?.()
    })
  }
  if (opc.desplazar) {
    // encuadra la sección que contiene el selector arriba de la página de ajustes
    await pagina.evaluate((sel) => {
      const c = document.querySelector('.pagina-contenido')
      const el = document.querySelector(sel)
      const m = el?.closest('.seccion') ?? el
      if (c && m) c.scrollTop += m.getBoundingClientRect().top - c.getBoundingClientRect().top - 12
    }, opc.desplazar)
  }
  await pagina.waitForTimeout(1800)
  await pagina.screenshot({ path: join(salida, `${nombre}.png`) })
  console.log('  ✓', nombre)
  await pagina.close()
}

await navegador.close()
servidor.close()
if (errores.length) {
  console.log('\nErrores en la página:')
  for (const e of errores) console.log('  ·', e)
}
console.log(`\n› Capturas guardadas en ${salida}`)
