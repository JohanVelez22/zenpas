import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  destinoEscritura,
  herramientasEscritura,
  olvidarUltimoBloc,
  scriptBloc,
  scriptGuardarBloc,
  scriptGuardarWord,
  scriptWord
} from '../../../src/main/herramientas/integradas/escritura'
import { carpetaTemporal, entornoFalso } from './ayudas'

const ctx = { signal: new AbortController().signal, conversationId: 'c' }
const decodificar = (args: string[]): string => Buffer.from(args[args.length - 1]!, 'base64').toString('utf16le')

describe('escribir_en_aplicacion (dictar al Bloc de notas o a Word)', () => {
  it('reconoce el destino', () => {
    expect(destinoEscritura('bloc de notas')).toBe('bloc')
    expect(destinoEscritura('Notepad')).toBe('bloc')
    expect(destinoEscritura('word')).toBe('word')
    expect(destinoEscritura('Microsoft Word')).toBe('word')
    expect(destinoEscritura('excel')).toBeNull()
  })
  it('Word por COM, línea a línea y con el texto escapado', () => {
    const s = scriptWord("Hola'; Remove-Item x\nSegunda línea", true)
    expect(s).toContain("$texto = 'Hola''; Remove-Item x\nSegunda línea'")
    expect(s).toContain("New-Object -ComObject Word.Application")
    expect(s).toContain('$s.TypeParagraph()')
    expect(s).not.toMatch(/[\u0008]/)
  })
  it('Bloc de notas: pega con el portapapeles y lo restaura; no escribe si no consigue el foco', () => {
    const s = scriptBloc('Lista:\nleche')
    expect(s).toContain('Start-Process notepad.exe')
    expect(s).toContain("'NO_FOCO'")
    expect(s).toContain('"`r`n"')
    expect(s).toContain('Clipboard]::SetText($previo)')
    // con el Bloc de notas ya abierto, pestaña nueva (Ctrl+N) antes de pegar
    expect(s).toContain('[ZenpasTeclas]::Pulsar([byte[]](0x11, 0x4E))')
  })
  it('devuelve el resultado en español', async () => {
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    let script = ''
    entorno.ejecutor = async (_a, args) => {
      script = decodificar(args)
      return { stdout: script.includes('Word.Application') ? 'NO_WORD' : 'OK', stderr: '', code: 0 }
    }
    const h = herramientasEscritura({ entorno } as never)[0]!
    expect((await h.run({ aplicacion: 'bloc de notas', texto: 'hola' }, ctx)).content).toBe('Escribí el texto en el Bloc de notas (4 caracteres).')
    const w = await h.run({ aplicacion: 'word', texto: 'hola' }, ctx)
    expect(w.ok).toBe(false)
    expect(w.content).toMatch(/Word no está instalado/)
  })

  it('guardar: Word con SaveAs2 (.docx o PDF) y Bloc de notas por el cuadro «Guardar como»', () => {
    expect(scriptWord('hola', true, 'C:\\Users\\j\\Documents\\carta.docx')).toContain("$d.SaveAs2('C:\\Users\\j\\Documents\\carta.docx', 16)")
    expect(scriptGuardarWord('C:\\x\\carta.pdf')).toContain(', 17)')
    const b = scriptGuardarBloc(1234, "C:\\Users\\j\\Documents\\compras.txt")
    expect(b).toContain('$h = [IntPtr]1234')
    expect(b).toContain("'1001'")
    expect(b).toContain('Sin t.tulo|Untitled')
    expect(b).toContain('[ZenpasTeclas]::Pulsar([byte[]](0x11, 0x53))')
    expect(b).not.toMatch(/[\u0008]/)
  })
  it('escribir y guardar en el Bloc de notas de una vez: crea el archivo y lo abre', async () => {
    const casa = carpetaTemporal()
    const entorno = entornoFalso(casa, { plataforma: 'win32' })
    const scripts: string[] = []
    entorno.ejecutor = async (_a, args) => {
      scripts.push(decodificar(args))
      return { stdout: 'OK', stderr: '', code: 0 }
    }
    const h = herramientasEscritura({ entorno } as never)[0]!
    const r = await h.run({ aplicacion: 'bloc de notas', texto: 'leche\npan', guardar_como: 'compras', carpeta: 'escritorio' }, ctx)
    const ruta = join(entorno.rutas.escritorio, 'compras.txt')
    expect(r.ok).toBe(true)
    expect(r.content).toContain(ruta)
    expect(readFileSync(ruta, 'utf8')).toBe('leche\r\npan')
    expect(scripts.at(-1)).toContain('Start-Process notepad.exe -ArgumentList')
    // no sobrescribe: el segundo se numera
    const r2 = await h.run({ aplicacion: 'bloc de notas', texto: 'otra', guardar_como: 'compras.txt', carpeta: 'escritorio' }, ctx)
    expect(r2.content).toContain('compras (2).txt')
  })
  it('«guárdalo» después de dictar al Bloc de notas: usa la ventana en la que escribió; si falla, guarda el texto', async () => {
    olvidarUltimoBloc()
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    const [escribir, guardar] = herramientasEscritura({ entorno } as never)
    expect((await guardar!.run({ aplicacion: 'bloc de notas', nombre: 'x' }, ctx)).ok).toBe(false)
    let ultimo = ''
    entorno.ejecutor = async (_a, args) => {
      ultimo = decodificar(args)
      return { stdout: ultimo.includes("'1001'") ? 'NO_DIALOGO' : 'OK|777', stderr: '', code: 0 }
    }
    await escribir!.run({ aplicacion: 'bloc de notas', texto: 'idea uno' }, ctx)
    const r = await guardar!.run({ aplicacion: 'bloc de notas', nombre: 'ideas' }, ctx)
    expect(ultimo).toContain('[IntPtr]777')
    const ruta = join(entorno.rutas.documentos, 'ideas.txt')
    expect(r.ok).toBe(true)
    expect(r.content).toContain(ruta)
    expect(readFileSync(ruta, 'utf8')).toBe('idea uno')
  })
  it('guardar Word: el documento activo, y avisa si no hay', async () => {
    const entorno = entornoFalso(carpetaTemporal(), { plataforma: 'win32' })
    let salida = 'OK'
    entorno.ejecutor = async () => ({ stdout: salida, stderr: '', code: 0 })
    const guardar = herramientasEscritura({ entorno } as never)[1]!
    const r = await guardar.run({ aplicacion: 'word', nombre: 'carta a Ana', carpeta: 'documentos' }, ctx)
    expect(r.content).toBe(`Guardé el documento de Word en ${join(entorno.rutas.documentos, 'carta a Ana.docx')}.`)
    expect(existsSync(entorno.rutas.documentos)).toBe(true)
    salida = 'NO_DOC'
    expect((await guardar.run({ aplicacion: 'word', nombre: 'y' }, ctx)).content).toMatch(/ningún documento/)
  })
})
