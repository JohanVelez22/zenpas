// QA de INTERFAZ (2): indicador de error de la barra de título, avisos, orbe flotante sincronizado
// con la apariencia y colores por estado. Uso: npm run build && GGUF=<modelo> xvfb-run -a node tests/e2e-app/interfaz-estados.mjs
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
const require = createRequire('/opt/node-tools/node_modules/')
const { _electron } = require('playwright')
const REPO = process.env.REPO || process.cwd()
const OUT = process.env.OUT || '/tmp/e2e-ui/capturas-estados'
const cfg = process.env.CFG || '/tmp/e2e-ui/cfg-estados'
const GGUF = process.env.GGUF
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
rmSync(cfg, { recursive: true, force: true })
const dir = cfg + '/Zenpas'
mkdirSync(dir + '/modelos', { recursive: true })
if (GGUF) symlinkSync(GGUF, dir + '/modelos/Qwen3-1.7B-Q4_K_M.gguf')
// OpenAI como principal SIN clave: el primer mensaje debe fallar
writeFileSync(dir + '/ajustes.json', JSON.stringify({ migracion: 1, onboardingDone: true, userName: 'Johan', activeProviderId: 'openai', voice: { speakResponses: false }, widget: { enabled: true, size: 140, corner: 'abajo-derecha' } }))
const ajustes = () => JSON.parse(readFileSync(dir + '/ajustes.json', 'utf8'))
const fallos = []
const ok = (c, t) => { console.log(`${c ? 'OK   ' : 'FALLO'} ${t}`); if (!c) fallos.push(t) }
const app = await _electron.launch({
  executablePath: process.env.EXE || (REPO + '/node_modules/electron/dist/electron'),
  args: [...(process.env.EXE ? [] : [REPO]), '--no-sandbox', '--disable-gpu', '--use-fake-ui-for-media-stream'],
  env: { ...process.env, XDG_CONFIG_HOME: cfg, NODE_OPTIONS: '' }, timeout: 60000
})
await app.firstWindow()
let win = null; let widget = null
for (let k = 0; k < 40 && !(win && widget); k++) {
  for (const w of app.windows()) {
    if (await w.locator('nav[aria-label="Navegación principal"]').count().catch(() => 0)) win = w
    else widget = w
  }
  if (!(win && widget)) await new Promise((r) => setTimeout(r, 500))
}
ok(!!win && !!widget, `ventana principal y orbe flotante abiertos (${app.windows().length} ventanas)`)
const errores = []
win.on('pageerror', (e) => errores.push(e.message)); widget?.on('pageerror', (e) => errores.push('[widget] ' + e.message))
await win.waitForTimeout(3000)
const barra = () => win.locator('.barra-estado').innerText()
const nav = win.getByRole('navigation', { name: 'Navegación principal' })
const ir = async (n) => { await nav.getByRole('button', { name: n }).click(); await win.waitForTimeout(600) }
const pestana = async (n) => { await ir('Ajustes'); await win.getByRole('navigation', { name: 'Secciones de ajustes' }).getByRole('button', { name: n, exact: true }).click(); await win.waitForTimeout(600) }
const esperarFin = async (max = 240) => { const t0 = Date.now(); for (let k = 0; k < max * 2; k++) { await win.waitForTimeout(500); const b = await barra(); if (Date.now() - t0 > 2500 && /En espera|Error/.test(b)) return b } return barra() }
const escribir = async (t) => { await ir('Inicio'); const e = win.getByRole('textbox', { name: 'Mensaje' }); await e.fill(t); await e.press('Enter') }

// 1) error → barra «Error» y aviso
await escribir('hola')
const b1 = await esperarFin(60)
const avisos = await win.locator('.aviso').allInnerTexts().catch(() => [])
ok(b1 === 'Error', `la barra de título muestra «Error» tras fallar el cerebro (${b1})`)
ok(avisos.some((a) => /error/i.test(a)), `aparece un aviso de error: ${JSON.stringify(avisos).slice(0, 200)}`)
await win.screenshot({ path: OUT + '/01-error.png' })
await win.waitForTimeout(5000)
const b1b = await barra()
ok(b1b === 'En espera', `el «Error» de la barra es pasajero: 5 s después dice «${b1b}»`)
const wEstado = widget ? await widget.evaluate(() => document.body.innerText).catch(() => '') : ''
// 2) cambiar a local y escribir → la barra debe limpiarse
if (GGUF) {
  await pestana('Cerebro (IA)')
  await win.getByText('Zenpas Local (incluido)', { exact: true }).first().click()
  await win.getByRole('button', { name: 'Usar como principal' }).click(); await win.waitForTimeout(600)
  ok(ajustes().activeProviderId === 'local', 'Zenpas Local queda como principal')
  const hud = await (async () => { await ir('Inicio'); return win.locator('.hud-cerebro .hud-valor').innerText() })()
  ok(/Zenpas Local/.test(hud), `el HUD de Inicio muestra el cerebro activo al momento (${hud})`)
  await escribir('di solo: hola')
  const b2 = await esperarFin()
  ok(b2 === 'En espera', `la barra se limpia tras una respuesta correcta (${b2})`)
  await win.screenshot({ path: OUT + '/02-tras-respuesta.png' })
}
// 3) apariencia → orbe flotante al momento
if (widget) {
  const antes = await widget.screenshot()
  await pestana('Apariencia')
  await win.getByRole('radiogroup', { name: 'Estilo del orbe' }).getByRole('radio', { name: /Anillos/ }).click()
  await win.getByRole('button', { name: 'Color #ff5cc8' }).click().catch(() => win.getByRole('button', { name: /^Color #/ }).nth(3).click())
  await win.waitForTimeout(2500)
  const despues = await widget.screenshot({ path: OUT + '/03-widget-anillos.png' })
  ok(!antes.equals(despues), 'el orbe flotante cambia al cambiar estilo/acento')
  const estiloWidget = await widget.evaluate(() => [...document.querySelectorAll('[data-estilo], .orbe')].map((e) => e.getAttribute('data-estilo') || e.className).join(','))
  console.log('  widget:', estiloWidget)
}
// 4) colores por estado
await pestana('Apariencia')
const chip = win.getByRole('radiogroup', { name: 'Estado a previsualizar' }).getByRole('radio').nth(1)
await chip.click(); await win.waitForTimeout(300)
const muestraEstado = win.getByRole('button', { name: 'Escuchando: #ff4d5e' }).first()
const nMuestras = await muestraEstado.count()
if (nMuestras) { await muestraEstado.click(); await win.waitForTimeout(500) }
ok(!!ajustes().theme?.stateColors?.escuchando, `color del estado «Escuchando» guardado (${JSON.stringify(ajustes().theme?.stateColors)})`)
await win.screenshot({ path: OUT + '/04-colores-estado.png' })
// 5) ocultar orbe flotante
await win.getByRole('switch', { name: 'Mostrar el orbe flotante' }).click(); await win.waitForTimeout(1500)
ok(app.windows().length === 1 && ajustes().widget?.enabled === false, `ocultar el orbe flotante cierra su ventana (${app.windows().length})`)
ok(errores.length === 0, `sin errores de página ${JSON.stringify(errores).slice(0, 300)}`)
await app.close()
console.log(fallos.length ? `\n${fallos.length} FALLO(S)` : '\nTODO OK')
process.exit(fallos.length ? 1 : 0)
