// Lanza la app REAL (out/) con micrófono simulado y pulsa "Hablar". Registra consola y estado.
// Uso (Linux): npm run build && xvfb-run -a node tests/e2e-app/<script>.mjs  — requiere Playwright global (/opt/node-tools),
// /tmp/e2e/frase.wav (audio de prueba) y, opcionalmente, /tmp/whisper-prueba/servir (Whisper de prueba) y GGUF=<modelo>.
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
const require = createRequire('/opt/node-tools/node_modules/')
const { _electron } = require('playwright')
const REPO = process.env.REPO || process.cwd()
const cfg = '/tmp/e2e/cfg'
rmSync(cfg, { recursive: true, force: true })
mkdirSync(cfg + '/Zenpas', { recursive: true })
writeFileSync(cfg + '/Zenpas/ajustes.json', JSON.stringify({ onboardingDone: true, ...(JSON.parse(process.env.AJUSTES || '{}')) }))
const app = await _electron.launch({
  executablePath: process.env.EXE || (REPO + '/node_modules/electron/dist/electron'),
  args: [...(process.env.EXE ? [] : [REPO]), '--no-sandbox', '--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + (process.env.WAV || '/tmp/e2e/frase.wav')],
  env: { ...process.env, XDG_CONFIG_HOME: cfg, NODE_OPTIONS: '' },
  timeout: 60000
})
const logs = []
app.process().stdout.on('data', (d) => logs.push('[main] ' + d.toString().trim()))
app.process().stderr.on('data', (d) => logs.push('[main-err] ' + d.toString().trim().slice(0, 400)))
// Hugging Face simulado: sirve el Whisper de prueba (pesos aleatorios, misma estructura que el real)
const { existsSync, readFileSync } = await import('node:fs')
const servidos = []
await app.context().route(/^https:\/\/huggingface\.co\//, async (route) => {
  const u = new URL(route.request().url())
  const f = '/tmp/whisper-prueba/servir' + decodeURIComponent(u.pathname)
  servidos.push(u.pathname.split('/').slice(-2).join('/'))
  if (existsSync(f)) return route.fulfill({ status: 200, body: readFileSync(f), headers: { 'content-type': f.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'access-control-allow-origin': '*' } })
  return route.fulfill({ status: 404, body: 'no existe' })
})
const win = await app.firstWindow()
win.on('console', (m) => logs.push(`[${m.type()}] ${m.text().slice(0, 400)}`))
win.on('pageerror', (e) => logs.push('[pageerror] ' + e.message))
await win.waitForLoadState('domcontentloaded')
await win.waitForTimeout(4000)
await win.screenshot({ path: '/tmp/e2e/antes.png' })
await win.getByRole('button', { name: 'Hablar' }).first().click()
for (let i = 0; i < Number(process.env.VUELTAS || 6); i++) {
  await win.waitForTimeout(2500)
  const hud = await win.locator('.hud-valor').allInnerTexts().catch(() => [])
  logs.push(`[t+${(i + 1) * 2.5}s] HUD: ${JSON.stringify(hud)}`)
}
await win.screenshot({ path: '/tmp/e2e/despues.png' })
const chat = await win.locator('.mensaje, [class*="mensaje"]').allInnerTexts().catch(() => [])
logs.push('CHAT: ' + JSON.stringify(chat.slice(0, 6)))
logs.push('SERVIDOS: ' + JSON.stringify([...new Set(servidos)]))
console.log(logs.join('\n'))
await app.close()
