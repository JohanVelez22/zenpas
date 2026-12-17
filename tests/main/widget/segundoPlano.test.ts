import { describe, expect, it } from 'vitest'
import { recogerAlEmpezar } from '../../../src/main/widget/segundoPlano'
import { describirHerramienta } from '../../../src/renderer/src/estado/herramientas'

const s = (alTrabajar?: boolean) => ({ widget: { enabled: false, size: 140, corner: 'abajo-derecha' as const, alTrabajar } })

describe('recogerse en el orbe al trabajar', () => {
  it('crear, editar, borrar o abrir: se recoge; consultas no', () => {
    for (const t of ['crear_archivo', 'editar_archivo', 'eliminar_archivo', 'abrir_aplicacion', 'renombrar_archivo']) expect(recogerAlEmpezar(t, s(), true)).toBe(true)
    for (const t of ['hora_fecha', 'clima', 'buscar_web', 'reproducir_musica']) expect(recogerAlEmpezar(t, s(), true)).toBe(false)
  })
  it('respeta el interruptor y no hace nada si la ventana ya está oculta', () => {
    expect(recogerAlEmpezar('crear_archivo', s(false), true)).toBe(false)
    expect(recogerAlEmpezar('crear_archivo', s(true), false)).toBe(false)
  })
  it('el orbe cuenta la acción con el nombre del archivo', () => {
    expect(describirHerramienta('crear_archivo', { nombre: 'lista.txt' }, 'ejecutando').texto).toBe('Creando «lista.txt»')
    expect(describirHerramienta('eliminar_archivo', { ruta: 'C:\\Users\\J\\Desktop\\borrador.txt' }, 'ejecutando').texto).toBe('Mandando «borrador.txt» a la papelera')
    expect(describirHerramienta('renombrar_archivo', { ruta: 'a.txt', nuevo_nombre: 'b.txt' }, 'ok').texto).toBe('Ahora se llama «b.txt»')
  })
})

describe('mirar la pantalla', () => {
  it('se recoge en el orbe al mirar o leer la pantalla (para no capturarse a sí mismo)', async () => {
    const { ACCIONES_VISIBLES } = await import('../../../src/main/widget/segundoPlano')
    for (const h of ['ver_pantalla', 'leer_pantalla', 'captura_pantalla']) expect(ACCIONES_VISIBLES.has(h)).toBe(true)
  })
})
