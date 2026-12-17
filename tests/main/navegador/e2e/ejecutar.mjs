#!/usr/bin/env node
/**
 * Ejecuta la prueba de integración real del Navegador de Zenpas:
 *  1. empaqueta con rolldown la página React de prueba y el programa Electron (app.ts)
 *  2. lanza Electron (bajo xvfb-run en Linux sin pantalla) y lee la línea «RESULTADO {json}»
 *
 * Uso: node tests/main/navegador/e2e/ejecutar.mjs
 * Sale con 0 si todo pasa. No usa internet.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const aqui = dirname(fileURLToPath(import.meta.url))
const raiz = resolve(aqui, '../../../..')
const require = createRequire(join(raiz, 'package.json'))
const { build } = await import('rolldown')
const destino = mkdtempSync(join(tmpdir(), 'zenpas-nav-build-'))

try {
  await build({
    input: join(aqui, 'pagina-react.js'),
    platform: 'browser',
    logLevel: 'warn',
    transform: { define: { 'process.env.NODE_ENV': '"production"' } },
    output: { file: join(destino, 'react.js'), format: 'iife', minify: true }
  })
  const scriptReact = readFileSync(join(destino, 'react.js'), 'utf8')

  await build({
    input: join(aqui, 'app.ts'),
    platform: 'node',
    logLevel: 'warn',
    external: ['electron', /^node:/],
    resolve: { alias: { '@shared': join(raiz, 'src/shared') } },
    transform: { define: { __SCRIPT_REACT__: JSON.stringify(scriptReact) } },
    output: { file: join(destino, 'app.cjs'), format: 'cjs' }
  })

  const electron = require('electron') // ruta del binario
  const argumentos = ['--no-sandbox', '--disable-gpu', join(destino, 'app.cjs')]
  const conXvfb = process.platform === 'linux' && !process.env.DISPLAY && spawnSync('which', ['xvfb-run']).status === 0
  const [cmd, args] = conXvfb ? ['xvfb-run', ['-a', electron, ...argumentos]] : [electron, argumentos]
  const env = { ...process.env, NODE_OPTIONS: '', ELECTRON_ENABLE_LOGGING: '' }
  delete env.ELECTRON_RUN_AS_NODE

  const codigo = await new Promise((res) => {
    const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let salida = ''
    p.stdout.on('data', (d) => (salida += d))
    p.stderr.on('data', (d) => {
      const t = String(d)
      if (process.env.ZENPAS_E2E_VERBOSO) return process.stderr.write(t)
      // Chromium bajo xvfb es muy ruidoso (dbus, gpu…): solo mostramos errores de JS
      if (/Error|error TS|Uncaught/.test(t) && !/dbus|gpu|viz|GLES|ozone|bus\.cc|object_proxy/i.test(t)) process.stderr.write(t)
    })
    p.on('close', (c) => {
      if (process.env.ZENPAS_E2E_VERBOSO) console.log(salida.split('\n').filter((l) => !l.startsWith('RESULTADO ')).join('\n'))
      const linea = salida.split('\n').find((l) => l.startsWith('RESULTADO '))
      if (!linea) {
        console.error('La prueba no produjo resultado. Salida:\n' + salida)
        return res(c || 1)
      }
      const r = JSON.parse(linea.slice('RESULTADO '.length))
      for (const x of r.resultados ?? []) console.log(`${x.ok ? '✓' : '✗'} ${x.prueba}${x.detalle ? `  — ${x.ok ? x.detalle : '\n' + x.detalle}` : ''}`)
      if (r.error) console.error(r.error)
      console.log(`\n${r.total - Math.max(0, r.fallos)}/${r.total} pruebas de integración correctas`)
      res(c ?? 1)
    })
  })
  process.exitCode = codigo
} finally {
  rmSync(destino, { recursive: true, force: true })
}
