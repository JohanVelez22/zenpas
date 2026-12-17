/**
 * Ejecución segura de PowerShell y procesos.
 *
 * Reglas de seguridad:
 * - Nunca se usa una shell (`shell: false` siempre): los argumentos viajan como array a execFile.
 * - El texto que procede del modelo jamás se concatena tal cual en un script: se inserta como literal
 *   entre comillas simples con `literalPs()`, que duplica todas las variantes de comilla simple que
 *   PowerShell reconoce (' ‘ ’ ‚ ‛). Dentro de un literal de comillas simples PowerShell no interpreta
 *   $variables, subexpresiones $() ni secuencias de escape, así que el valor es solo texto.
 * - El script se pasa con -EncodedCommand (UTF‑16LE en base64), lo que evita cualquier problema de
 *   comillas en la línea de órdenes de Windows. Si el script es enorme se usa un .ps1 temporal.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface ResultadoProceso {
  stdout: string
  stderr: string
  code: number
}

export interface OpcionesProceso {
  timeoutMs?: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  cwd?: string
}

/** Ejecuta un binario con argumentos ya separados (sin shell). Inyectable en pruebas. */
export type Ejecutor = (archivo: string, args: string[], opciones?: OpcionesProceso) => Promise<ResultadoProceso>

export const ejecutorReal: Ejecutor = (archivo, args, opciones = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      archivo,
      args,
      {
        windowsHide: true,
        shell: false,
        timeout: opciones.timeoutMs ?? 30_000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
        signal: opciones.signal,
        env: opciones.env,
        cwd: opciones.cwd
      },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(new Error(`No se encontró el programa "${archivo}".`))
          return
        }
        if (error && (error.killed || error.name === 'AbortError')) {
          reject(new Error('El proceso tardó demasiado y se canceló.'))
          return
        }
        const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : 1) : 0
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code })
      }
    )
  })

/** Comillas simples que PowerShell trata como delimitador de literal */
const COMILLAS_SIMPLES = /['‘’‚‛]/g

/** Convierte cualquier valor en un literal de cadena PowerShell seguro: 'texto' */
export function literalPs(valor: unknown): string {
  const s = String(valor ?? '')
    .replace(/\0/g, '') // los NUL cortan la cadena en algunas APIs nativas
    .replace(COMILLAS_SIMPLES, (c) => c + c)
  return `'${s}'`
}

/** Literal numérico seguro (solo dígitos); lanza si no es un número finito */
export function numeroPs(valor: unknown): string {
  const n = Number(valor)
  if (!Number.isFinite(n)) throw new Error('Número no válido.')
  return String(n)
}

/** Nombre de parámetro PowerShell válido (-Nombre) */
export function nombreParametroValido(nombre: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(nombre)
}

/** Codifica un script para -EncodedCommand */
export function codificarComando(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

const PREAMBULO =
  "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';" +
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[System.Text.Encoding]::UTF8;'

/** Límite práctico de la línea de órdenes de Windows (32 767) con margen */
const MAX_ENCODED = 30_000

export function argumentosPowerShell(script: string): string[] {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', codificarComando(PREAMBULO + script)]
}

/**
 * Ejecuta un script de PowerShell. Los valores variables deben insertarse con `literalPs()` o `numeroPs()`.
 * Lanza un Error con el mensaje de PowerShell si el script falla.
 */
export async function ejecutarPowerShell(ejecutor: Ejecutor, script: string, opciones: OpcionesProceso = {}): Promise<string> {
  let args = argumentosPowerShell(script)
  let temporal: string | null = null
  if (args[args.length - 1]!.length > MAX_ENCODED) {
    temporal = join(tmpdir(), `zenpas-${randomUUID()}.ps1`)
    // BOM UTF‑8 para que Windows PowerShell 5.1 lea bien los acentos
    writeFileSync(temporal, '﻿' + PREAMBULO + script, 'utf8')
    args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', temporal]
  }
  try {
    const r = await ejecutor('powershell.exe', args, { timeoutMs: 30_000, ...opciones })
    if (r.code !== 0) throw new Error(limpiarErrorPs(r.stderr || r.stdout) || `PowerShell terminó con código ${r.code}.`)
    return r.stdout.trim()
  } finally {
    if (temporal) rmSync(temporal, { force: true })
  }
}

/** Quita el ruido de los errores de PowerShell (CategoryInfo, FullyQualifiedErrorId…) */
export function limpiarErrorPs(texto: string): string {
  return texto
    .replace(/#< CLIXML[\s\S]*$/m, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(\+|At line|En línea|CategoryInfo|FullyQualifiedErrorId|\+ ~)/i.test(l))
    .slice(0, 4)
    .join(' ')
    .slice(0, 400)
}

/**
 * Escapa texto para SendKeys: + ^ % ~ ( ) { } [ ] tienen significado especial y se encierran entre llaves.
 * Los saltos de línea se convierten en {ENTER}.
 */
export function escaparSendKeys(texto: string): string {
  return texto.replace(/\r\n/g, '\n').replace(/[+^%~(){}[\]]|\n|\t/g, (c) => (c === '\n' ? '{ENTER}' : c === '\t' ? '{TAB}' : `{${c}}`))
}
