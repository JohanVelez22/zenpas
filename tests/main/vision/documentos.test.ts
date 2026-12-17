import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { beforeAll, describe, expect, it } from 'vitest'
import { describirRangos, leerDocumento, parsearPaginas, resolverRutaUsuario } from '../../../src/main/vision/documentos'
import { carpetaTemporal, entornoFalso } from '../herramientas/ayudas'

/** PDF mínimo válido con una línea de texto por página */
function pdfMinimo(paginas: string[]): Buffer {
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>']
  objs.push(`<< /Type /Pages /Kids [${paginas.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${paginas.length} >>`)
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  paginas.forEach((t, i) => {
    const s = `BT /F1 18 Tf 50 700 Td (${t}) Tj ET`
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`)
    objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`)
  })
  let out = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => {
    offs.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const x = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function docxMinimo(parrafos: string[]): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  )
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  )
  const cuerpo = parrafos.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${cuerpo}</w:body></w:document>`
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

let dir: string
let rutas: ReturnType<typeof entornoFalso>['rutas']

beforeAll(async () => {
  dir = carpetaTemporal('zenpas-docs-')
  rutas = entornoFalso(dir).rutas
  for (const c of [rutas.documentos, rutas.escritorio, rutas.descargas]) mkdirSync(c, { recursive: true })
  writeFileSync(join(rutas.documentos, 'notas.txt'), 'Comprar pan\nLlamar a mamá')
  writeFileSync(join(rutas.escritorio, 'informe.pdf'), pdfMinimo(['Hola mundo', 'Segunda pagina', 'Tercera pagina']))
  writeFileSync(join(rutas.descargas, 'carta.docx'), await docxMinimo(['Estimado cliente:', 'Gracias por su compra.']))
  writeFileSync(join(rutas.documentos, 'latin1.csv'), Buffer.from('nombre;ciudad\nJosé;Bogotá\n', 'latin1'))
  writeFileSync(join(rutas.documentos, 'largo.txt'), 'palabra '.repeat(5000))
  writeFileSync(join(rutas.documentos, 'programa.exe'), 'MZ')
  writeFileSync(join(rutas.documentos, 'viejo.xls'), 'x')
  const libro = new ExcelJS.Workbook()
  const h1 = libro.addWorksheet('Ventas')
  h1.addRow(['Mes', 'Importe'])
  h1.addRow(['Enero', 1200])
  h1.addRow(['Febrero; "especial"', 980.5])
  const h2 = libro.addWorksheet('Gastos')
  h2.addRow(['Luz', 80])
  writeFileSync(join(rutas.documentos, 'cuentas.xlsx'), Buffer.from(await libro.xlsx.writeBuffer()))
})

describe('resolución de rutas', () => {
  it('busca nombres relativos en Documentos, Escritorio y Descargas', async () => {
    expect(await resolverRutaUsuario('notas.txt', rutas)).toBe(join(rutas.documentos, 'notas.txt'))
    expect(await resolverRutaUsuario('informe.pdf', rutas)).toBe(join(rutas.escritorio, 'informe.pdf'))
    expect(await resolverRutaUsuario('"carta.docx"', rutas)).toBe(join(rutas.descargas, 'carta.docx'))
  })
  it('acepta alias de carpeta, ~ y rutas absolutas', async () => {
    expect(await resolverRutaUsuario('Escritorio/informe.pdf', rutas)).toBe(join(rutas.escritorio, 'informe.pdf'))
    expect(await resolverRutaUsuario('~/Documentos/notas.txt', rutas)).toBe(join(rutas.documentos, 'notas.txt'))
    expect(await resolverRutaUsuario(join(rutas.documentos, 'notas.txt'), rutas)).toBe(join(rutas.documentos, 'notas.txt'))
  })
  it('rechaza rutas de red y archivos inexistentes con mensajes claros', async () => {
    await expect(resolverRutaUsuario('\\\\servidor\\recurso\\a.pdf', rutas)).rejects.toThrow(/rutas de red/)
    await expect(resolverRutaUsuario('//servidor/recurso/a.pdf', rutas)).rejects.toThrow(/rutas de red/)
    await expect(resolverRutaUsuario('no-existe.pdf', rutas)).rejects.toThrow(/No encuentro "no-existe.pdf"/)
    await expect(resolverRutaUsuario('', rutas)).rejects.toThrow(/Indica la ruta/)
  })
})

describe('páginas', () => {
  it('interpreta rangos', () => {
    expect(parsearPaginas(undefined, 3)).toEqual([1, 2, 3])
    expect(parsearPaginas('2,4-5', 10)).toEqual([2, 4, 5])
    expect(parsearPaginas('8-', 9)).toEqual([8, 9])
    expect(parsearPaginas('1-100', 3)).toEqual([1, 2, 3])
    expect(() => parsearPaginas('uno', 3)).toThrow(/no válido/)
    expect(() => parsearPaginas('7', 3)).toThrow(/solo tiene 3 páginas/)
    expect(describirRangos([1, 2, 3, 5, 7, 8])).toBe('1-3, 5, 7-8')
  })
})

describe('leerDocumento', () => {
  it('lee texto plano', async () => {
    const r = await leerDocumento('notas.txt', { rutas })
    expect(r.texto).toContain('Documento: notas.txt')
    expect(r.texto).toContain('Llamar a mamá')
    expect(r.recortado).toBe(false)
  })
  it('decodifica CSV en Windows-1252', async () => {
    const r = await leerDocumento('latin1.csv', { rutas })
    expect(r.texto).toContain('José;Bogotá')
  })
  it('lee un PDF con páginas y selección', async () => {
    const r = await leerDocumento('informe.pdf', { rutas })
    expect(r.texto).toContain('PDF, 3 páginas')
    expect(r.texto).toContain('--- Página 1 ---\nHola mundo')
    expect(r.texto).toContain('Tercera pagina')
    const s = await leerDocumento('informe.pdf', { rutas, paginas: '2' })
    expect(s.texto).toContain('se muestran páginas 2')
    expect(s.texto).toContain('Segunda pagina')
    expect(s.texto).not.toContain('Hola mundo')
  })
  it('lee un .docx', async () => {
    const r = await leerDocumento('carta.docx', { rutas })
    expect(r.tipo).toBe('Word')
    expect(r.texto).toContain('Estimado cliente:')
    expect(r.texto).toContain('Gracias por su compra.')
  })
  it('lee un .xlsx como texto tipo CSV por hojas', async () => {
    const r = await leerDocumento('cuentas.xlsx', { rutas })
    expect(r.texto).toContain('Excel, 2 hojas (Ventas, Gastos)')
    expect(r.texto).toContain('--- Hoja 1: Ventas ---\nMes;Importe\nEnero;1200')
    expect(r.texto).toContain('"Febrero; ""especial""";980.5')
    expect(r.texto).toContain('--- Hoja 2: Gastos ---\nLuz;80')
    const h = await leerDocumento('cuentas.xlsx', { rutas, paginas: '2' })
    expect(h.texto).not.toContain('Enero')
    expect(h.texto).toContain('se muestran hojas 2')
  })
  it('recorta textos largos e indica cuánto', async () => {
    const r = await leerDocumento('largo.txt', { rutas, maxCaracteres: 1000 })
    expect(r.recortado).toBe(true)
    expect(r.caracteresTotales).toBeGreaterThan(30_000)
    expect(r.texto).toMatch(/\[Texto recortado: se muestran [\d.]+ de [\d.]+ caracteres\.\]/)
    expect(r.texto.length).toBeLessThan(1300)
  })
  it('rechaza formatos no admitidos, .xls antiguo y archivos enormes', async () => {
    await expect(leerDocumento('programa.exe', { rutas })).rejects.toThrow(/No sé leer archivos ".exe"/)
    await expect(leerDocumento('viejo.xls', { rutas })).rejects.toThrow(/\.xlsx/)
    await expect(leerDocumento('largo.txt', { rutas, maxBytes: 100 })).rejects.toThrow(/el máximo para leerlo/)
  })
  it('PDF dañado → mensaje claro', async () => {
    writeFileSync(join(rutas.documentos, 'roto.pdf'), '%PDF-1.4 basura')
    await expect(leerDocumento('roto.pdf', { rutas })).rejects.toThrow(/no es un PDF válido|dañado/)
  })
})
