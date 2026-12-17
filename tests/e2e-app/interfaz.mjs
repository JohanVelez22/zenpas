// QA de INTERFAZ en la app REAL: migración de ajustes, versión, todas las vistas, apariencia del orbe,
// selección de modelo en Motor local, chat escrito varias veces, cambio de modelo y reinicio.
// Uso (Linux): npm run build && GGUF=/ruta/modelo.gguf xvfb-run -a node tests/e2e-app/interfaz.mjs
// (EXE=release/linux-unpacked/zenpas para probar la app empaquetada). Requiere Playwright en /opt/node-tools.
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
const require = createRequire('/opt/node-tools/node_modules/')
const { _electron } = require('playwright')
const REPO = process.env.REPO || process.cwd()
const OUT = process.env.OUT || '/tmp/e2e-ui/capturas'
const cfg = process.env.CFG || '/tmp/e2e-ui/cfg'
const GGUF = process.env.GGUF
const ESPERA = Number(process.env.ESPERA || 150)
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
rmSync(cfg, { recursive: true, force: true })
const dir = cfg + '/Zenpas'
mkdirSync(dir + '/modelos', { recursive: true })
if (GGUF) {
  // uno "descargado del catálogo" (registrado en indice.json) y otro puesto a mano (fuera del catálogo)
  symlinkSync(GGUF, dir + '/modelos/Qwen3-1.7B-Q4_K_M.gguf')
  symlinkSync(GGUF, dir + '/modelos/mi-modelo-propio.gguf')
  writeFileSync(dir + '/modelos/indice.json', JSON.stringify({ 'qwen3-1.7b': 'Qwen3-1.7B-Q4_K_M.gguf' }))
}
// ajustes de una versión antigua: whisper-tiny, ElevenLabs sin clave, sin «migracion»
writeFileSync(dir + '/ajustes.json', JSON.stringify({
  onboardingDone: true, userName: 'Johan', activeProviderId: 'local',
  voice: { whisperModel: 'onnx-community/whisper-tiny', ttsEngine: 'elevenlabs', speakResponses: false },
  theme: { accent: '#38e1ff', orbStyle: 'nucleo' }
}))
const ajustes = () => JSON.parse(readFileSync(dir + '/ajustes.json', 'utf8'))
const res = []
const fallos = []
const ok = (cond, texto) => { const l = `${cond ? 'OK   ' : 'FALLO'} ${texto}`; res.push(l); console.log(l); if (!cond) fallos.push(texto) }
let n = 0

async function lanzar() {
  const app = await _electron.launch({
    executablePath: process.env.EXE || (REPO + '/node_modules/electron/dist/electron'),
    args: [...(process.env.EXE ? [] : [REPO]), '--no-sandbox', ...(process.env.GL === '1' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--disable-gpu']), '--use-fake-ui-for-media-stream', ...(process.env.MIC === '0' ? [] : ['--use-fake-device-for-media-stream'])],
    env: { ...process.env, XDG_CONFIG_HOME: cfg, NODE_OPTIONS: '' }, timeout: 60000
  })
  // con el orbe flotante activo hay dos ventanas: se busca la principal (la que tiene la navegación)
  await app.firstWindow()
  let win = null
  for (let k = 0; k < 40 && !win; k++) {
    for (const w of app.windows()) if (await w.locator('nav[aria-label="Navegación principal"]').count().catch(() => 0)) win = w
    if (!win) await new Promise((r) => setTimeout(r, 500))
  }
  if (!win) throw new Error('no apareció la ventana principal')
  const errores = []
  win.on('pageerror', (e) => errores.push(e.message))
  await win.waitForLoadState('domcontentloaded'); await win.waitForTimeout(3000)
  const nav = win.getByRole('navigation', { name: 'Navegación principal' })
  const h = {
    app, win, errores,
    foto: async (nombre, opts) => { await win.waitForTimeout(700); return win.screenshot({ path: `${OUT}/${String(++n).padStart(2, '0')}-${nombre}.png`, ...opts }) },
    ir: async (nombre) => { await nav.getByRole('button', { name: nombre }).click(); await win.waitForTimeout(700) },
    pestana: async (nombre) => { await h.ir('Ajustes'); await win.getByRole('navigation', { name: 'Secciones de ajustes' }).getByRole('button', { name: nombre, exact: true }).click(); await win.waitForTimeout(700) },
    estadoBarra: () => win.locator('.barra-estado').innerText(),
    async escribir(frase) {
      await h.ir('Inicio')
      let entrada = win.getByRole('textbox', { name: 'Mensaje' })
      if (!(await entrada.count())) { await win.getByRole('button', { name: /chat|escribir|conversación/i }).first().click().catch(() => {}); entrada = win.getByRole('textbox', { name: 'Mensaje' }) }
      await entrada.fill(frase); await entrada.press('Enter')
      const t0 = Date.now()
      let primerToken = null
      let ultimo = ''
      const vistos = new Set()
      let crudoVisible = ''
      for (let k = 0; k < ESPERA * 4; k++) {
        await win.waitForTimeout(250)
        const t = await win.locator('.subtitulo-respuesta').innerText().catch(() => '')
        if (t && t !== ultimo) { if (primerToken === null) primerToken = Date.now() - t0; vistos.add(t) }
        if (/<think>|<\/think>|<tool_call>|"arguments"\s*:/.test(t)) crudoVisible = t
        ultimo = t
        const estado = await h.estadoBarra().catch(() => '')
        if (Date.now() - t0 > 3000 && /En espera|Error/.test(estado)) break
      }
      const conv = await win.evaluate(async () => { const l = await window.zenpas.conversations.list(); const c = l[0] ? await window.zenpas.conversations.get(l[0].id) : null; return (c?.messages ?? []).filter((m) => m.role === 'assistant').map((m) => m.content) })
      return { ms: Date.now() - t0, primerToken, parciales: vistos.size, crudoVisible, respuesta: conv.at(-1) ?? '', barra: await h.estadoBarra() }
    }
  }
  return h
}

// ───────── 1ª sesión
let h = await lanzar()
let a = ajustes()
ok(a.voice?.whisperModel === 'onnx-community/whisper-base', `migración whisper-tiny→base (guardado: ${a.voice?.whisperModel})`)
ok(a.voice?.ttsEngine === 'neural-local', `migración ElevenLabs sin clave→neural-local (guardado: ${a.voice?.ttsEngine})`)
ok(a.migracion >= 1, `marca de migración guardada (${a.migracion})`)
const version = await h.win.evaluate(async () => (await window.zenpas.system.info()).appVersion).catch((e) => 'ERR ' + e.message)
await h.pestana('Acerca de'); await h.foto('acerca')
const textoVersion = await h.win.locator('text=/Versión /').first().innerText().catch(() => '')
ok(textoVersion.includes(JSON.parse(readFileSync(REPO + '/package.json', 'utf8')).version) && textoVersion.includes(version), `versión mostrada en Acerca de: «${textoVersion}» (info: ${version})`)

// todas las vistas y pestañas
const nav = h.win.getByRole('navigation', { name: 'Navegación principal' })
const botones = await nav.getByRole('button').all()
for (const b of botones) {
  const nombre = (await b.getAttribute('aria-label')) || (await b.innerText())
  await b.click(); await h.foto('vista-' + nombre.replace(/\W+/g, '_'))
  const vacio = await h.win.evaluate(() => (document.querySelector('main, .contenido')?.textContent ?? document.body.textContent ?? '').trim().length)
  ok(vacio > 20, `vista ${nombre} con contenido (${vacio} car.)`)
  const pest = h.win.getByRole('navigation', { name: 'Secciones de ajustes' })
  if (await pest.count()) {
    for (const t of await pest.getByRole('button').all()) {
      const tn = (await t.innerText()).trim()
      await t.click(); await h.foto('ajustes-' + tn.replace(/\W+/g, '_'))
      const err = await h.win.locator('.aviso.error, .aviso-error').allInnerTexts().catch(() => [])
      ok(!err.length, `pestaña ${tn} sin avisos de error ${err.length ? JSON.stringify(err).slice(0, 200) : ''}`)
    }
  }
}
ok(h.errores.length === 0, `sin errores de página tras recorrer vistas ${JSON.stringify(h.errores).slice(0, 300)}`)

// apariencia: estilos de orbe (captura del orbe de Inicio)
const fotos = {}
for (const [estilo, texto] of [['anillos', 'Anillos'], ['plasma', 'Plasma'], ['nucleo', 'Núcleo']]) {
  await h.pestana('Apariencia')
  await h.win.getByRole('radiogroup', { name: 'Estilo del orbe' }).getByRole('radio', { name: new RegExp(texto) }).click()
  await h.win.waitForTimeout(600)
  ok(ajustes().theme?.orbStyle === estilo, `orbe ${estilo} guardado (${ajustes().theme?.orbStyle})`)
  await h.ir('Inicio'); await h.win.waitForTimeout(2000)
  const caja = await h.win.locator('.orbe').first().boundingBox()
  fotos[estilo] = await h.foto('orbe-' + estilo, caja ? { clip: caja } : {})
  const pixeles = await h.win.evaluate(() => { const c = document.querySelector('.orbe canvas'); if (!c) return -1; const x = document.createElement('canvas'); x.width = 64; x.height = 64; const g = x.getContext('2d'); g.drawImage(c, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data; let s = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) s++; return s })
  if (process.env.GL !== "1") ok(pixeles > 30, `orbe ${estilo} dibuja algo en el canvas (${pixeles} píxeles encendidos de 4096)`)
}
ok(!fotos.anillos.equals(fotos.plasma) && !fotos.plasma.equals(fotos.nucleo), 'las capturas de los 3 orbes son distintas')
// acento
await h.pestana('Apariencia')
await h.win.getByRole('button', { name: /^Color #/ }).nth(2).click().catch(async () => h.win.getByLabel(/^Color #/).nth(2).click())
await h.win.waitForTimeout(500)
const acentoGuardado = ajustes().theme?.accent
const acentoCss = await h.win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acento').trim())
ok(acentoGuardado && acentoGuardado.toLowerCase() === acentoCss.toLowerCase() && acentoGuardado !== '#38e1ff', `acento aplicado al momento (guardado ${acentoGuardado}, CSS ${acentoCss})`)
// monocromo
await h.win.getByRole('switch', { name: /Monocromo/ }).click().catch(async () => h.win.getByLabel(/Monocromo/).click())
await h.win.waitForTimeout(500)
ok(ajustes().theme?.monochrome === true, `monocromo guardado (${ajustes().theme?.monochrome})`)
await h.foto('apariencia-monocromo')
// tema predefinido
const temas = h.win.getByRole('radiogroup', { name: 'Temas predefinidos' }).getByRole('radio')
const nTemas = await temas.count()
if (nTemas > 1) { await temas.nth(1).click(); await h.win.waitForTimeout(500) }
const tras = ajustes().theme
ok(nTemas > 1 && tras.accent !== acentoGuardado, `tema predefinido aplicado (${nTemas} temas, acento ${tras.accent}, colores ${JSON.stringify(tras.stateColors)})`)
await h.foto('apariencia-tema')
// widget flotante
await h.win.getByRole('switch', { name: 'Mostrar el orbe flotante' }).click().catch(async () => h.win.getByLabel('Mostrar el orbe flotante').click())
await h.win.waitForTimeout(2500)
const ventanas = h.app.windows().length
ok(ajustes().widget?.enabled === true && ventanas >= 2, `orbe flotante activado (ventanas abiertas: ${ventanas})`)
const temaFinal = ajustes().theme

// motor local: «Usar este modelo»
await h.pestana('Motor local'); await h.foto('motor-local')
const tarjetas = await h.win.locator('.modelo-local h4').allInnerTexts()
res.push('tarjetas en Motor local: ' + JSON.stringify(tarjetas))
const usar = h.win.getByRole('button', { name: 'Usar este modelo' })
const nUsar = await usar.count()
ok(nUsar >= 1, `hay botón «Usar este modelo» para los modelos instalados (${nUsar})`)
const propioVisible = await h.win.locator('text=/mi-modelo-propio/').count()
ok(propioVisible > 0, 'un .gguf puesto a mano en la carpeta de modelos aparece en Motor local')
if (nUsar) { await usar.first().click(); await h.win.waitForTimeout(800) }
const modeloLocal = () => (ajustes().providers ?? []).find((p) => p.id === 'local')?.model ?? ''
ok(/Qwen3-1\.7B/.test(modeloLocal()), `modelo local guardado tras «Usar este modelo»: ${modeloLocal()}`)
await h.pestana('Cerebro (IA)'); await h.foto('cerebro')
const mostrado = await h.win.locator('.valor-fijo').first().innerText().catch(() => '')
ok(/Qwen3-1\.7B/.test(mostrado), `Cerebro > Zenpas Local muestra el modelo elegido (${mostrado})`)

// chat escrito varias veces
const frases = (process.env.FRASES || 'hola, ¿quién eres?|¿cuánto es 12 por 7?|dime un color').split('|')
const crudo = (t) => /<think>|<\/think>|<tool_call>|^\s*\{\s*"(name|tool|function)"/.test(t)
if (GGUF) {
  for (const f of frases) {
    const r = await h.escribir(f)
    ok(r.respuesta.trim().length > 0 && !crudo(r.respuesta) && !r.crudoVisible, `chat «${f}» → ${r.ms} ms, 1er texto ${r.primerToken} ms, ${r.parciales} estados parciales, barra «${r.barra}»: ${JSON.stringify(r.respuesta.slice(0, 160))}`)
    ok(r.respuesta.trim().toLowerCase() !== f.trim().toLowerCase(), `la respuesta a «${f}» no es un eco de la pregunta`)
    ok(r.barra !== 'Error', `barra de título sin «Error» tras «${f}» (${r.barra})`)
  }
  await h.foto('chat-1')
  // cambiar de modelo al propio (si aparece) y volver a escribir
  await h.pestana('Motor local')
  const otro = h.win.getByRole('button', { name: 'Usar este modelo' })
  if (await otro.count()) { await otro.first().click(); await h.win.waitForTimeout(800) }
  ok(/mi-modelo-propio/.test(modeloLocal()), 'cambio al modelo puesto a mano: ' + modeloLocal())
  await h.foto('motor-local-cambiado')
  const r2 = await h.escribir('¿qué día es hoy?')
  ok(r2.respuesta.trim().length > 0 && !crudo(r2.respuesta), `chat tras cambiar de modelo → ${r2.ms} ms: ${JSON.stringify(r2.respuesta.slice(0, 160))}`)
}
ok(h.errores.length === 0, `sin errores de página en la 1ª sesión ${JSON.stringify(h.errores).slice(0, 300)}`)
const modeloAntes = modeloLocal()
await h.app.close()

// ───────── 2ª sesión: persistencia y chat tras reiniciar
h = await lanzar()
a = ajustes()
ok(a.theme?.orbStyle === temaFinal.orbStyle && a.theme?.accent === temaFinal.accent && a.theme?.monochrome === temaFinal.monochrome, `apariencia persiste tras reiniciar (${JSON.stringify(a.theme)})`)
ok(a.voice?.whisperModel === 'onnx-community/whisper-base' && a.voice?.ttsEngine === 'neural-local', 'la migración persiste tras reiniciar')
ok(modeloLocal() === modeloAntes, `modelo local persiste (${modeloLocal()})`)
const acentoCss2 = await h.win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acento').trim())
ok(acentoCss2.toLowerCase() === String(a.theme?.accent).toLowerCase(), `acento aplicado al arrancar (${acentoCss2})`)
ok(h.app.windows().length >= 2, `orbe flotante reabierto al arrancar (ventanas ${h.app.windows().length})`)
await h.ir('Inicio'); await h.foto('reinicio-inicio')
if (GGUF) {
  const r3 = await h.escribir('hola de nuevo, ¿cuánto es 3 más 4?')
  ok(r3.respuesta.trim().length > 0 && !crudo(r3.respuesta) && !r3.crudoVisible, `chat tras reiniciar → ${r3.ms} ms, 1er texto ${r3.primerToken} ms: ${JSON.stringify(r3.respuesta.slice(0, 160))}`)
  ok(!/^hola de nuevo, ¿cuánto es 3 más 4\?$/i.test(r3.respuesta.trim()), 'la respuesta tras reiniciar no es un eco de la pregunta')
  await h.foto('chat-reinicio')
}
ok(h.errores.length === 0, `sin errores de página en la 2ª sesión ${JSON.stringify(h.errores).slice(0, 300)}`)
await h.app.close()
const log = existsSync(dir + '/registro/zenpas.log') ? readFileSync(dir + '/registro/zenpas.log', 'utf8').split('\n').filter((x) => /error|ERROR/.test(x)).slice(-8) : []
res.push('errores en registro: ' + JSON.stringify(log).slice(0, 1500))
console.log(res.filter((l) => !/^(OK|FALLO)/.test(l)).join('\n'))
console.log(fallos.length ? `\n${fallos.length} FALLO(S)` : '\nTODO OK')
process.exit(fallos.length ? 1 : 0)
