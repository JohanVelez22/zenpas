// QA en la app REAL: apariencia del orbe (núcleo/anillos/plasma) y cambio de cerebro/modelo.
// Uso (Linux): npm run build && xvfb-run -a node tests/e2e-app/qa.mjs (GGUF=<modelo> opcional)
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
const require = createRequire('/opt/node-tools/node_modules/')
const { _electron } = require('playwright')
const REPO = process.env.REPO || process.cwd()
const OUT = '/tmp/e2e/qa'
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
const cfg = '/tmp/e2e/cfgqa'
rmSync(cfg, { recursive: true, force: true })
mkdirSync(cfg + '/Zenpas/modelos', { recursive: true })
if (process.env.GGUF) symlinkSync(process.env.GGUF, cfg + '/Zenpas/modelos/qwen3-0.6b.gguf')
writeFileSync(cfg + '/Zenpas/ajustes.json', JSON.stringify({ onboardingDone: true, userName: 'Johan', activeProviderId: 'local' }))
const app = await _electron.launch({
  executablePath: process.env.EXE || (REPO + '/node_modules/electron/dist/electron'),
  args: [...(process.env.EXE ? [] : [REPO]), '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  env: { ...process.env, XDG_CONFIG_HOME: cfg, NODE_OPTIONS: '' }, timeout: 60000
})
const res = []
const win = await app.firstWindow()
const errores = []
win.on('pageerror', (e) => errores.push(e.message))
await win.waitForLoadState('domcontentloaded'); await win.waitForTimeout(3000)
const ajustes = () => JSON.parse(readFileSync(cfg + '/Zenpas/ajustes.json', 'utf8'))
const nav = win.getByRole('navigation', { name: 'Navegación principal' })
const ir = async (nombre) => { await nav.getByRole('button', { name: nombre }).click(); await win.waitForTimeout(700) }
const pestana = async (nombre) => { await win.getByRole('navigation', { name: 'Secciones de ajustes' }).getByRole('button', { name: nombre }).click(); await win.waitForTimeout(600) }

// ── apariencia del orbe
const fotosOrbe = {}
for (const [estilo, texto] of [['anillos', 'Anillos'], ['plasma', 'Plasma'], ['nucleo', 'Núcleo']]) {
  await ir('Ajustes'); await pestana('Apariencia')
  await win.getByRole('radio', { name: new RegExp(texto) }).first().click()
  await win.waitForTimeout(800)
  const guardado = ajustes().theme?.orbStyle
  await ir('Inicio'); await win.waitForTimeout(2500)
  const orbe = win.locator('.orbe').first()
  const caja = await orbe.boundingBox()
  const buf = await win.screenshot({ path: `${OUT}/orbe-${estilo}.png`, clip: caja ?? undefined })
  fotosOrbe[estilo] = buf
  const gl = await win.evaluate(() => [...document.querySelectorAll('.orbe canvas')].map((c) => c.getContext('webgl2') ? 'webgl2' : c.getContext('webgl') ? 'webgl' : '2d'))
  res.push(`orbe ${estilo}: guardado=${guardado} canvas=${gl.join(',')} bytes=${buf.length}`)
}
res.push(`fotos distintas: anillos≠plasma ${!fotosOrbe.anillos.equals(fotosOrbe.plasma)}, plasma≠nucleo ${!fotosOrbe.plasma.equals(fotosOrbe.nucleo)}`)

// ── cerebro: cambiar proveedor activo y modelo
await ir('Ajustes'); await pestana('Cerebro (IA)')
const proveedores = ['Ollama', 'OpenRouter', 'Zenpas Local (incluido)']
for (const p of proveedores) {
  await win.getByText(p, { exact: true }).first().click(); await win.waitForTimeout(500)
  const boton = win.getByRole('button', { name: 'Usar como principal' })
  if (await boton.count()) { await boton.click(); await win.waitForTimeout(600) }
  res.push(`principal tras elegir ${p}: ${ajustes().activeProviderId}`)
}
await win.getByText('OpenRouter', { exact: true }).first().click(); await win.waitForTimeout(400)
const campo = win.getByRole('textbox', { name: 'Modelo' }).first()
await campo.fill('meta-llama/llama-3.3-70b-instruct:free'); await campo.press('Enter'); await win.waitForTimeout(700)
const or = (ajustes().providers ?? []).find((x) => x.id === 'openrouter')
res.push(`modelo openrouter guardado: ${or?.model}`)
// Inicio muestra el cerebro activo
await ir('Inicio')
res.push('HUD inicio: ' + JSON.stringify(await win.locator('.hud-valor, .cerebro-activo').allInnerTexts()))
if (process.env.GGUF) {
  const entrada = win.getByRole('textbox').last()
  await entrada.fill('¿qué hora es?'); await entrada.press('Enter')
  for (let k = 0; k < 120; k++) { await win.waitForTimeout(1000); if (!(await win.locator('text=/^(Pensando|Ejecutando)/').count()) && k > 3) break }
  const l = readFileSync(cfg + '/Zenpas/registro/zenpas.log', 'utf8').split('\n').filter((x) => /cerebro|herramientas/.test(x)).slice(-4)
  res.push('registro cerebro: ' + l.join(' | ').slice(0, 600))
}
res.push('errores de página: ' + JSON.stringify(errores))
console.log(res.join('\n'))
await app.close()
