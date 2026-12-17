// QA de DISEÑO en la app REAL: recorre todas las vistas (y todas las pestañas de Ajustes) en varios tamaños de
// ventana, con datos sembrados a propósito largos (registro con fechas de días anteriores, nombres de modelo y
// rutas de Windows larguísimos, contactos y rutinas con nombres eternos, conversación con bloques de código…)
// y falla si detecta textos que se SOBREPONEN a otro elemento o que DESBORDAN su caja sin recorte controlado.
//
// Uso (Linux): npm run build && REPO=$PWD xvfb-run -a node tests/e2e-app/desbordes.mjs
//   TAMANOS=800x600,1280x800   solo esos tamaños
//   OUT=/ruta                  carpeta de capturas (por defecto /tmp/e2e/desbordes)
//   FOTOS=0                    sin capturas (más rápido)
// Requiere Playwright en /opt/node-tools. Sale con código 1 si encuentra algún problema.
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
const require = createRequire('/opt/node-tools/node_modules/')
const { _electron } = require('playwright')
const REPO = process.env.REPO || process.cwd()
const OUT = process.env.OUT || '/tmp/e2e/desbordes'
const cfg = process.env.CFG || '/tmp/e2e/cfg-desbordes'
const FOTOS = process.env.FOTOS !== '0'
const TAMANOS = (process.env.TAMANOS || '800x600,1024x700,1152x720,1280x800,1920x1080').split(',').map((t) => t.split('x').map(Number))

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
rmSync(cfg, { recursive: true, force: true })
const dir = cfg + '/Zenpas'
mkdirSync(dir + '/modelos', { recursive: true })
mkdirSync(dir + '/registro', { recursive: true })
mkdirSync(dir + '/conversaciones', { recursive: true })

/* ───────── datos sembrados (largos a propósito) ───────── */
const MODELO_LARGO = 'hf_unsloth_Qwen3-4B-Instruct-2507.Q4_K_M.gguf'
const RUTA_LARGA = 'C:\\Users\\Juan Sebastián Pérez Restrepo\\AppData\\Roaming\\Zenpas\\modelos\\descargas-manuales\\' + MODELO_LARGO
writeFileSync(dir + '/modelos/' + MODELO_LARGO, 'GGUF')
writeFileSync(
  dir + '/ajustes.json',
  JSON.stringify({ onboardingDone: true, userName: 'Juan Sebastián Pérez Restrepo de la Montaña', activeProviderId: 'local', widget: { enabled: false, size: 96, corner: 'abajo-derecha' } })
)

const ahora = Date.now()
const DIA = 86_400_000
const ORIGENES = ['cerebro/local/llama-server', 'herramientas/abrir_aplicacion', 'voz/transcripcion/whisper-onnx', 'interfaz', 'mensajeria/whatsapp/desktop', 'sistema']
const NIVELES = ['error', 'aviso', 'info', 'debug']
const log = []
let k = 0
for (const [desfase, cuantos] of [
  [-0.01, 6], // hoy
  [-1, 10], // ayer
  [-2, 6],
  [-9, 6], // hace más de una semana
  [-400, 3] // año anterior
]) {
  for (let i = 0; i < cuantos; i++) {
    const ts = ahora + desfase * DIA - i * 61_789
    const level = NIVELES[k % 4]
    const message =
      k % 3 === 0
        ? `No se pudo cargar el modelo «${MODELO_LARGO}» desde ${RUTA_LARGA}: llama-server terminó con código 3221225477 (STATUS_ACCESS_VIOLATION) antes de responder a /health tras 45 s`
        : k % 3 === 1
          ? 'ElSuperArchivoDeConfiguracionSinEspaciosQueNoSePuedePartirPorNingunLado_' + 'x'.repeat(80)
          : 'Proveedor caído'
    log.push(
      JSON.stringify({
        id: `sem-${k}`,
        ts,
        level,
        source: ORIGENES[k % ORIGENES.length],
        message,
        ...(k % 2 ? { detail: `Error: ${message}\n    at cargarModelo (${RUTA_LARGA}:120:7)\n    at async Promise.all (index 0)` } : {})
      })
    )
    k++
  }
}
writeFileSync(dir + '/registro/zenpas.log', log.reverse().join('\n') + '\n')

const conv = {
  id: 'conv-larga',
  title: 'Cómo configurar el modelo ' + MODELO_LARGO + ' en una ruta de Windows muy larga y que no falle al arrancar',
  createdAt: ahora - 3600_000,
  updatedAt: ahora - 60_000,
  messages: [
    { id: 'm1', role: 'user', content: '¿Por qué no carga ' + RUTA_LARGA + '?', createdAt: ahora - 3600_000 },
    {
      id: 'm2',
      role: 'assistant',
      createdAt: ahora - 3500_000,
      content:
        'Prueba esto en PowerShell:\n\n```powershell\nGet-ChildItem -Path "' +
        RUTA_LARGA +
        '" | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize -Wrap\n```\n\nY revisa la URL https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf?download=true sin espacios. ' +
        'PalabraLarguisimaSinEspacios'.repeat(6) +
        '\n\n| Columna | Valor muy largo |\n|---|---|\n| ruta | ' +
        RUTA_LARGA +
        ' |\n\nY `' +
        MODELO_LARGO +
        '` en línea.'
    }
  ]
}
writeFileSync(dir + '/conversaciones/conv-larga.json', JSON.stringify(conv))
writeFileSync(dir + '/conversaciones/indice.json', JSON.stringify({ version: 1, items: [{ id: conv.id, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt }] }))
writeFileSync(
  dir + '/contactos.json',
  JSON.stringify({
    version: 1,
    contactos: [
      { id: 'c1', name: 'María Fernanda de los Ángeles Restrepo Villegas (trabajo, oficina de Medellín)', aliases: ['mamá', 'la jefa del departamento de compras internacionales', 'mafe'], phone: '+573001234567', telegramUser: 'maria_fernanda_restrepo_villegas_oficial', preferredApp: 'whatsapp' },
      { id: 'c2', name: 'Pedro', aliases: [], phone: '+573001112233', preferredApp: 'telegram' }
    ]
  })
)

/* ───────── detector (se ejecuta dentro de la página) ───────── */
function detectar() {
  const problemas = []
  const visible = (el) => {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }
  const nombre = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += '#' + el.id
    if (typeof el.className === 'string' && el.className.trim()) s += '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
    return s
  }
  const ruta = (el) => {
    const partes = []
    for (let e = el; e && e !== document.body && partes.length < 4; e = e.parentElement) partes.unshift(nombre(e))
    return partes.join(' > ')
  }
  const recorta = (cs) => cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.contain.includes('paint')
  /** rectángulos del texto que pinta `el` en flujo (sin tooltips ocultos ni adornos posicionados), recortados por
   *  los elementos que recortan DENTRO de `el` */
  const rectsTexto = (el) => {
    const out = []
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let t = tw.nextNode(); t; t = tw.nextNode()) {
      if (!t.textContent.trim()) continue
      let ok = true
      let clip = null
      for (let a = t.parentElement; a && ok; a = a === el ? null : a.parentElement) {
        const cs = getComputedStyle(a)
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) ok = false
        else if (a !== el && (cs.position === 'absolute' || cs.position === 'fixed')) ok = false
        else if (a !== el && recorta(cs)) {
          const r = a.getBoundingClientRect()
          clip = clip ? { x1: Math.max(clip.x1, r.left), y1: Math.max(clip.y1, r.top), x2: Math.min(clip.x2, r.right), y2: Math.min(clip.y2, r.bottom) } : { x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }
        }
      }
      if (!ok) continue
      const rg = document.createRange()
      rg.selectNodeContents(t)
      for (const r of rg.getClientRects()) {
        if (!r.width || !r.height) continue
        let x = { x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }
        if (clip) x = { x1: Math.max(x.x1, clip.x1), y1: Math.max(x.y1, clip.y1), x2: Math.min(x.x2, clip.x2), y2: Math.min(x.y2, clip.y2) }
        if (x.x2 > x.x1 && x.y2 > x.y1) out.push(x)
      }
    }
    return out
  }
  /** rectángulo visible de verdad: caja + texto desbordado, recortado por los ancestros que recortan */
  const extension = (el) => {
    const r = el.getBoundingClientRect()
    let x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom
    if (!recorta(getComputedStyle(el)))
      for (const t of rectsTexto(el)) {
        x1 = Math.min(x1, t.x1); y1 = Math.min(y1, t.y1); x2 = Math.max(x2, t.x2); y2 = Math.max(y2, t.y2)
      }
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.position === 'fixed') break
      if (recorta(cs)) {
        const ra = a.getBoundingClientRect()
        x1 = Math.max(x1, ra.left); y1 = Math.max(y1, ra.top); x2 = Math.min(x2, ra.right); y2 = Math.min(y2, ra.bottom)
      }
    }
    return { x1, y1, x2, y2 }
  }
  const fueraDeFlujo = (el) => {
    const cs = getComputedStyle(el)
    return cs.position === 'absolute' || cs.position === 'fixed' || cs.float !== 'none' || el.matches('[aria-hidden="true"], svg, canvas, video, option, br, script, style')
  }
  const raiz = document.querySelector('.app, #root') || document.body
  const todos = [...raiz.querySelectorAll('*')].filter((el) => !(el instanceof SVGElement) && visible(el))

  // 1) cajas con texto que se sale y nadie lo recorta (el caso del Registro: «8 dic · 23:26:21.668» en 96 px)
  for (const el of todos) {
    const cs = getComputedStyle(el)
    if (recorta(cs) || cs.display === 'inline' || cs.display === 'contents') continue
    const sobra = el.scrollWidth - el.clientWidth
    if (sobra <= 1) continue
    // solo cuenta si el desborde lo produce texto visible en flujo (no tooltips ocultos ni adornos posicionados)
    const r = el.getBoundingClientRect()
    let fuera = 0
    for (const t of rectsTexto(el)) fuera = Math.max(fuera, t.x2 - r.right, r.left - t.x1)
    if (fuera > 1.5) {
      const ext = extension(el)
      if (ext.x2 - r.right > 1.5 || r.left - ext.x1 > 1.5)
        problemas.push({ tipo: 'desborde', donde: ruta(el), texto: (el.innerText || '').trim().slice(0, 80), px: Math.round(fuera) })
    }
  }

  // 2) hermanos que se pisan (texto o caja de uno encima del otro)
  const padres = new Set(todos.map((e) => e.parentElement).filter(Boolean))
  for (const p of padres) {
    const hijos = [...p.children].filter((c) => !(c instanceof SVGElement) && visible(c) && !fueraDeFlujo(c))
    if (hijos.length < 2 || hijos.length > 200) continue
    const ext = hijos.map(extension)
    for (let i = 0; i < hijos.length; i++)
      for (let j = i + 1; j < hijos.length; j++) {
        const a = ext[i], b = ext[j]
        const ix = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
        const iy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
        if (ix > 1.5 && iy > 1.5) {
          const inl = (e) => getComputedStyle(e).display === 'inline'
          if (inl(hijos[i]) && inl(hijos[j])) continue
          // una caja decorativa vacía (el lienzo del orbe) que roza un texto no es un solape de texto
          const vacia = (e) => !e.innerText.trim() && !e.matches('button, input, select, textarea, label, img, [role="switch"]') && !e.querySelector('button, input, select, textarea, img')
          if (vacia(hijos[i]) || vacia(hijos[j])) continue
          // márgenes negativos intencionados (avatares apilados, etc.) se marcan con data-solape
          if (hijos[i].closest('[data-solape]') || hijos[j].closest('[data-solape]')) continue
          problemas.push({ tipo: 'solape', donde: ruta(p), a: nombre(hijos[i]) + ' «' + (hijos[i].innerText || '').trim().slice(0, 40) + '»', b: nombre(hijos[j]) + ' «' + (hijos[j].innerText || '').trim().slice(0, 40) + '»', px: [Math.round(ix), Math.round(iy)] })
        }
      }
  }

  // 3) la ventana no debe tener scroll horizontal
  const se = document.scrollingElement
  if (se.scrollWidth > se.clientWidth + 1) problemas.push({ tipo: 'scroll-horizontal', donde: 'documento', px: se.scrollWidth - se.clientWidth })
  for (const el of todos) {
    const cs = getComputedStyle(el)
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && !el.matches('pre, pre *, code, table, .tabla-envoltura, [data-scroll-x]'))
      problemas.push({ tipo: 'scroll-horizontal', donde: ruta(el), px: el.scrollWidth - el.clientWidth })
  }
  return problemas
}

/* ───────── recorrido ───────── */
const app = await _electron.launch({
  executablePath: process.env.EXE || REPO + '/node_modules/electron/dist/electron',
  args: [...(process.env.EXE ? [] : [REPO]), '--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  env: { ...process.env, XDG_CONFIG_HOME: cfg, NODE_OPTIONS: '' },
  timeout: 60000
})
await app.firstWindow()
let win = null
for (let i = 0; i < 40 && !win; i++) {
  for (const w of app.windows()) if (await w.locator('nav[aria-label="Navegación principal"]').count().catch(() => 0)) win = w
  if (!win) await new Promise((r) => setTimeout(r, 500))
}
if (!win) throw new Error('no apareció la ventana principal')
const erroresPagina = []
win.on('pageerror', (e) => erroresPagina.push(e.message))
await win.waitForTimeout(2500)

// rutina y memoria con textos largos (por la API, así se guardan como lo haría la app)
const errSiembra = await win.evaluate(async () => {
  const errs = []
  for (const c of [
    { name: 'María Fernanda de los Ángeles Restrepo Villegas (trabajo, oficina de Medellín)', aliases: ['mamá', 'la jefa del departamento de compras internacionales', 'mafe'], phone: '+573001234567', telegramUser: 'maria_fernanda_restrepo_villegas', preferredApp: 'whatsapp' },
    { name: 'SinEspaciosNombreDeContactoLarguisimoQueNoSePuedePartirDeNingunaManera', aliases: [], phone: '+573009998877', preferredApp: 'telegram' }
  ])
    await window.zenpas.contacts.save(c).catch((e) => errs.push('contacto: ' + e.message))
  await window.zenpas.routines.save({
    name: 'Rutina de mañana para el trabajo remoto desde la finca de los abuelos en Santa Fe de Antioquia',
    description: 'Abre el correo, el calendario, la música relajante y lee en voz alta los titulares de las noticias más importantes del día mientras preparo el café',
    phrases: ['buenos días zenpas, empecemos el día con toda la energía', 'modo trabajo'],
    steps: [{ kind: 'decir', text: 'Hola, buenos días' }, { kind: 'herramienta', tool: 'abrir_aplicacion', args: { nombre: 'Microsoft Outlook (nueva versión) con el perfil del trabajo' } }],
    enabled: true
  }).catch((e) => errs.push('rutina: ' + e.message))
  await window.zenpas.memory.add('Prefiere que los modelos locales se guarden en C:\\Users\\Juan Sebastián Pérez Restrepo\\AppData\\Roaming\\Zenpas\\modelos\\descargas-manuales y no en la carpeta por defecto', ['preferencia', 'modelos-locales-y-rutas']).catch((e) => errs.push('memoria: ' + e.message))
  return errs
})
if (errSiembra.length) console.log('AVISO siembra:', errSiembra.join(' | '))

const nav = win.getByRole('navigation', { name: 'Navegación principal' })
const vistas = []
for (const b of await nav.getByRole('button').all()) vistas.push(((await b.getAttribute('aria-label')) || (await b.innerText())).trim())

const hallazgos = []
let n = 0
const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\W+/g, '_').replace(/^_|_$/g, '').toLowerCase()
async function revisar(tam, vista) {
  await win.waitForTimeout(450)
  const p = await win.evaluate(detectar)
  for (const x of p) hallazgos.push({ tam, vista, ...x })
  if (FOTOS) await win.screenshot({ path: `${OUT}/${String(++n).padStart(3, '0')}-${tam}-${slug(vista)}${p.length ? '-PROBLEMA' : ''}.png` })
}
async function desplazarYRevisar(tam, vista) {
  await revisar(tam, vista)
  // las páginas largas: también la parte de abajo
  const masAbajo = await win.evaluate(() => {
    const s = [...document.querySelectorAll('.pagina, .ajustes-contenido, main, [class*="contenido"]')].find((e) => e.scrollHeight > e.clientHeight + 40)
    if (!s) return false
    s.scrollTop = s.scrollHeight
    return true
  })
  if (masAbajo) await revisar(tam, vista + ' (abajo)')
}

for (const [ancho, alto] of TAMANOS) {
  const tam = `${ancho}x${alto}`
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    for (const v of BrowserWindow.getAllWindows()) {
      if (v.isMaximized()) v.unmaximize()
      v.setContentSize(w, h)
    }
  }, [ancho, alto])
  await win.waitForTimeout(600)
  for (const vista of vistas) {
    await nav.getByRole('button', { name: vista, exact: true }).click()
    // aparta el ratón: el tooltip de la barra lateral (hover) no es parte del diseño de la página
    await win.mouse.move(ancho - 4, alto - 4)
    await win.waitForTimeout(500)
    if (/registro/i.test(vista)) {
      // abre un evento con detalle para revisar también el desplegable
      await win.locator('.reg-resumen').nth(1).click().catch(() => {})
    }
    if (/conversaciones/i.test(vista)) {
      await desplazarYRevisar(tam, vista)
      await win.locator('.conversacion').first().click().catch(() => {})
      await win.waitForTimeout(800)
      await revisar(tam, 'conversación abierta')
      continue
    }
    // los editores (formularios con chips de alias/frases largos) también se revisan
    if (/contactos|rutinas/i.test(vista)) {
      await desplazarYRevisar(tam, vista)
      const editar = win.getByRole('button', { name: /^Editar (María|Rutina de mañana)/ }).first()
      if (await editar.count()) {
        await editar.click()
        await win.waitForTimeout(600)
        await desplazarYRevisar(tam, vista + ' · editor')
      }
      continue
    }
    const pest = win.getByRole('navigation', { name: 'Secciones de ajustes' })
    if (await pest.count()) {
      for (const t of await pest.getByRole('button').all()) {
        const tn = (await t.innerText()).trim()
        await t.click()
        await win.waitForTimeout(450)
        await desplazarYRevisar(tam, 'ajustes · ' + tn)
      }
      continue
    }
    await desplazarYRevisar(tam, vista)
  }
}
await app.close()

// agrupa iguales (misma vista/tipo/lugar) para que el informe sea legible
const vistos = new Map()
for (const h of hallazgos) {
  const clave = [h.vista, h.tipo, h.donde, h.a, h.b].join('|')
  const prev = vistos.get(clave)
  if (prev) prev.tams.add(h.tam)
  else vistos.set(clave, { ...h, tams: new Set([h.tam]) })
}
for (const h of vistos.values()) {
  const { tams, tam: _t, ...resto } = h
  console.log('FALLO', [...tams].join(','), JSON.stringify(resto))
}
for (const e of erroresPagina) console.log('FALLO [pageerror]', e)
const total = vistos.size + erroresPagina.length
console.log(total ? `\n${total} problema(s) de diseño. Capturas en ${OUT}` : `\nOK: ${vistas.length} vistas × ${TAMANOS.length} tamaños sin solapes ni desbordes. Capturas en ${OUT}`)
process.exit(total ? 1 : 0)
