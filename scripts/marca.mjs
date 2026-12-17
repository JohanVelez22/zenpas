#!/usr/bin/env node
/**
 * Genera la imagen de marca de Zenpas a partir del logo del lobo (build/marca-lobo.png, elegido por
 * el usuario) con Chromium + Playwright:
 *   resources/icon.png, build/icon.png    512×512
 *   build/icon.ico                         16, 20, 24, 32, 40, 48, 64, 96, 128, 256 (PNG dentro del .ico)
 *   build/installerSidebar.bmp, build/uninstallerSidebar.bmp   164×314 (24 bits, para NSIS)
 *   build/installerHeader.bmp              150×57
 * Los tamaños pequeños (< 64 px) usan solo la cabeza del lobo en un círculo: el texto «ZenPas» del
 * logo no se lee a ese tamaño.
 * Requiere ImageMagick (`convert`) para escribir los BMP.
 * Uso: node scripts/marca.mjs [--vista carpeta]  (con --vista guarda también PNG de muestra)
 */
import { createRequire } from 'node:module'
import { execFileSync, execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const iVista = process.argv.indexOf('--vista')
const vista = iVista > 0 ? process.argv[iVista + 1] : null

function playwright() {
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
  throw new Error('No encontré Playwright')
}

/* ───────────── dibujos ───────────── */

const LOGO = `data:image/png;base64,${readFileSync(join(raiz, 'build/marca-lobo.png')).toString('base64')}`
/** recorte de la cabeza con los auriculares, en fracciones del logo (1024 px) */
const CABEZA = { x: 0.14, y: 0.03, lado: 0.72 }

function icono(t) {
  if (t >= 64) return `<img src="${LOGO}" style="width:${t}px;height:${t}px;display:block">`
  const escala = t / CABEZA.lado
  return `<div style="width:${t}px;height:${t}px;border-radius:50%;overflow:hidden;background:radial-gradient(circle,#10204a,#050a1c);position:relative">
    <img src="${LOGO}" style="position:absolute;width:${escala}px;height:${escala}px;left:${-CABEZA.x * escala}px;top:${-CABEZA.y * escala}px">
  </div>`
}

function lateral() {
  return `<div style="width:164px;height:314px;background:linear-gradient(180deg,#0d1a3f,#0a0f2a 60%,#1c0b3d);font-family:'Segoe UI',Inter,Arial,sans-serif;text-align:center;color:#fff">
    <div style="height:34px"></div><img src="${LOGO}" style="width:150px;height:150px;margin:0 auto;display:block">
    <div style="font-size:13px;color:#9fdcff;margin-top:22px">Tu asistente de voz</div>
    <div style="width:60px;height:3px;border-radius:2px;margin:14px auto 0;background:linear-gradient(90deg,#22d3ee,#a855f7)"></div>
  </div>`
}

function cabecera() {
  return `<div style="width:150px;height:57px;background:#fff;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-right:4px;box-sizing:border-box;font-family:'Segoe UI',Inter,Arial,sans-serif">
    <span style="font-size:20px;font-weight:700;color:#0d1a3f">Zenpas</span>
    ${icono(48)}
  </div>`
}

/* ───────────── render ───────────── */

const { chromium } = playwright()
const navegador = await chromium.launch()
const pagina = await navegador.newPage({ deviceScaleFactor: 1 })
async function png(html, ancho, alto, fondoTransparente = true) {
  await pagina.setViewportSize({ width: ancho, height: alto })
  await pagina.setContent(`<html><body style="margin:0;background:transparent">${html}</body></html>`)
  await pagina.evaluate(() => Promise.all([...document.images].map((i) => i.decode())))
  return pagina.screenshot({ clip: { x: 0, y: 0, width: ancho, height: alto }, omitBackground: fondoTransparente })
}

const TAMANOS_ICO = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const pngs = new Map()
for (const t of TAMANOS_ICO) pngs.set(t, await png(icono(t), t, t))
const grande = await png(icono(512), 512, 512)
const tmp = mkdtempSync(join(tmpdir(), 'zenpas-marca-'))
const pngLateral = join(tmp, 'lateral.png')
const pngCabecera = join(tmp, 'cabecera.png')
writeFileSync(pngLateral, await png(lateral(), 164, 314, false))
writeFileSync(pngCabecera, await png(cabecera(), 150, 57, false))
await navegador.close()

/* .ico con entradas PNG */
function ico(entradas) {
  const cab = Buffer.alloc(6)
  cab.writeUInt16LE(0, 0)
  cab.writeUInt16LE(1, 2)
  cab.writeUInt16LE(entradas.length, 4)
  const dir = Buffer.alloc(16 * entradas.length)
  let desplazamiento = 6 + dir.length
  entradas.forEach(([t, datos], i) => {
    const o = i * 16
    dir.writeUInt8(t >= 256 ? 0 : t, o)
    dir.writeUInt8(t >= 256 ? 0 : t, o + 1)
    dir.writeUInt8(0, o + 2)
    dir.writeUInt8(0, o + 3)
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(datos.length, o + 8)
    dir.writeUInt32LE(desplazamiento, o + 12)
    desplazamiento += datos.length
  })
  return Buffer.concat([cab, dir, ...entradas.map(([, d]) => d)])
}

mkdirSync(join(raiz, 'build'), { recursive: true })
writeFileSync(join(raiz, 'build/icon.png'), grande)
writeFileSync(join(raiz, 'resources/icon.png'), grande)
writeFileSync(join(raiz, 'build/icon.ico'), ico([...pngs.entries()]))
// bandeja del sistema: la cabeza del lobo (el logo completo no se distingue a 16 px)
writeFileSync(join(raiz, 'resources/icon-bandeja.png'), pngs.get(32))
for (const [origen, destino] of [
  [pngLateral, 'build/installerSidebar.bmp'],
  [pngLateral, 'build/uninstallerSidebar.bmp'],
  [pngCabecera, 'build/installerHeader.bmp']
])
  execFileSync('convert', [origen, '-alpha', 'off', '-type', 'TrueColor', `BMP3:${join(raiz, destino)}`])

if (vista) {
  mkdirSync(vista, { recursive: true })
  writeFileSync(join(vista, 'icono-512.png'), grande)
  for (const t of [16, 32, 48, 256]) writeFileSync(join(vista, `icono-${t}.png`), pngs.get(t))
  writeFileSync(join(vista, 'instalador-lateral.png'), readFileSync(pngLateral))
  writeFileSync(join(vista, 'instalador-cabecera.png'), readFileSync(pngCabecera))
}
console.log('✓ Iconos e imágenes del instalador generados')
