// Recorre TODAS las pantallas de la app real y prueba el chat con el motor local (Qwen3 0.6B).
// Uso (Linux): npm run build && xvfb-run -a node tests/e2e-app/<script>.mjs  — requiere Playwright global (/opt/node-tools),
// /tmp/e2e/frase.wav (audio de prueba) y, opcionalmente, /tmp/whisper-prueba/servir (Whisper de prueba) y GGUF=<modelo>.
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
const require = createRequire('/opt/node-tools/node_modules/')
const { _electron } = require('playwright')
const REPO = process.env.REPO || process.cwd()
const OUT = '/tmp/e2e/recorrido'
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
const cfg = '/tmp/e2e/cfg2'
rmSync(cfg, { recursive: true, force: true })
mkdirSync(cfg + '/Zenpas/modelos', { recursive: true })
if (process.env.GGUF) symlinkSync(process.env.GGUF, cfg + '/Zenpas/modelos/qwen3-0.6b.gguf')
writeFileSync(cfg + '/Zenpas/ajustes.json', JSON.stringify({ onboardingDone: true, userName: 'Johan', activeProviderId: 'local' }))
const app = await _electron.launch({
  executablePath: process.env.EXE || (REPO + '/node_modules/electron/dist/electron'),
  args: [...(process.env.EXE ? [] : [REPO]), '--no-sandbox', '--disable-gpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=/tmp/e2e/frase.wav'],
  env: { ...process.env, XDG_CONFIG_HOME: cfg, NODE_OPTIONS: '' }, timeout: 60000
})
const problemas = []
const logs = []
app.process().stderr.on('data', (d) => { const t = d.toString(); if (/error|Error|warn/i.test(t) && !/dbus|Fontconfig|GPU|gpu|VAAPI|libva/.test(t)) logs.push('[main-err] ' + t.trim().slice(0, 300)) })
await app.context().route(/^https:\/\/huggingface\.co\//, async (route) => {
  const u = new URL(route.request().url()); const f = '/tmp/whisper-prueba/servir' + decodeURIComponent(u.pathname)
  if (existsSync(f)) return route.fulfill({ status: 200, body: readFileSync(f), headers: { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' } })
  return route.fulfill({ status: 404, body: 'no existe' })
})
const win = await app.firstWindow()
win.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`) })
win.on('pageerror', (e) => problemas.push('[pageerror] ' + e.message))
await win.waitForLoadState('domcontentloaded'); await win.waitForTimeout(3000)
let n = 0
const foto = async (nombre) => { await win.waitForTimeout(900); await win.screenshot({ path: `${OUT}/${String(++n).padStart(2, '0')}-${nombre}.png` }) }
const errUI = async (donde) => {
  const t = await win.locator('.texto-error, .mensaje-error, .error, [role="alert"]').allInnerTexts().catch(() => [])
  const vis = t.map((x) => x.trim()).filter(Boolean)
  if (vis.length) logs.push(`[ui ${donde}] ${JSON.stringify(vis).slice(0, 400)}`)
}
const nav = win.getByRole('navigation', { name: 'Navegación principal' })
const botones = await nav.getByRole('button').all()
const nombres = []
for (const b of botones) nombres.push((await b.getAttribute('aria-label')) || (await b.innerText()))
logs.push('NAV: ' + JSON.stringify(nombres))
for (let i = 0; i < (process.env.SOLO_CHAT ? 0 : botones.length); i++) {
  await botones[i].click().catch((e) => problemas.push(`click ${nombres[i]}: ${e.message}`))
  await foto(nombres[i].replace(/\W+/g, '_'))
  await errUI(nombres[i])
  const pest = win.getByRole('navigation', { name: 'Secciones de ajustes' })
  if (await pest.count()) {
    const tabs = await pest.getByRole('button').all()
    for (const t of tabs) {
      const tn = (await t.innerText()).trim()
      await t.click().catch((e) => problemas.push(`tab ${tn}: ${e.message}`))
      await foto('ajustes_' + tn.replace(/\W+/g, '_'))
      await errUI('ajustes/' + tn)
      // desplazar para ver el resto de la sección
      await win.mouse.wheel(0, 1500); await foto('ajustes_' + tn.replace(/\W+/g, '_') + '_abajo')
    }
  }
}
// chat real con el motor local
await botones[0].click()
const entrada = win.getByRole('textbox', { name: 'Mensaje' })
for (const frase of (process.env.FRASES || 'hola, ¿me escuchas?|¿qué hora es?|abre la calculadora|¿cuánto es 15 por 23?').split('|')) {
  await entrada.fill(frase); await entrada.press('Enter')
  const t0 = Date.now()
  await win.waitForTimeout(2000)
  for (let k = 0; k < Number(process.env.ESPERA || 90); k++) {
    const pensando = await win.locator('text=/^(Pensando|Ejecutando|Escuchando)/').count()
    if (!pensando && Date.now() - t0 > 3000) break
    await win.waitForTimeout(1000)
  }
  await foto('chat_' + frase.replace(/\W+/g, '_'))
  await errUI('chat')
}
const mensajes = await win.evaluate(async () => { const l = await window.zenpas.conversations.list(); const c = l[0] ? await window.zenpas.conversations.get(l[0].id) : null; return (c?.messages ?? []).map((m) => `${m.role}: ${m.content}${m.toolCalls ? ' ' + JSON.stringify(m.toolCalls.map((x) => [x.name, x.arguments])) : ''}`) })
logs.push('MENSAJES: ' + JSON.stringify(mensajes).slice(0, 1500))
console.log([...problemas, ...logs].join('\n'))
await app.close()
