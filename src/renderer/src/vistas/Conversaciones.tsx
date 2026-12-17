import { useEffect, useState } from 'react'
import type { Conversation } from '@shared/types'
import { useZenpas } from '../estado/ZenpasContexto'
import { fechaRelativa } from '../estado/utilidades'
import { Seccion } from '../componentes/Controles'
import { IconoBuscar, IconoNuevo, IconoPapelera } from '../componentes/Iconos'

type Resumen = Omit<Conversation, 'messages'>

export function Conversaciones(): React.JSX.Element {
  const { abrirConversacion, conversacionId, nuevaConversacion, irA, setChatAbierto } = useZenpas()
  const [lista, setLista] = useState<Resumen[] | null>(null)
  const [filtro, setFiltro] = useState('')
  const cargar = async (): Promise<void> => setLista(await window.zenpas.conversations.list())
  useEffect(() => void cargar(), [])
  const visibles = (lista ?? []).filter((c) => c.title.toLowerCase().includes(filtro.toLowerCase()))

  return (
    <div className="pagina pagina-simple">
      <div className="pagina-contenido">
        <Seccion
          titulo="Conversaciones"
          descripcion="Retoma cualquier conversación donde la dejaste."
          acciones={
            <button
              type="button"
              className="boton primario"
              onClick={() => {
                nuevaConversacion()
                setChatAbierto(true)
                irA('inicio')
              }}
            >
              <IconoNuevo tam={16} /> Nueva conversación
            </button>
          }
        >
          <label className="buscador ancho">
            <IconoBuscar tam={15} />
            <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar por título" aria-label="Buscar conversaciones" />
          </label>
          {lista && visibles.length === 0 && (
            <p className="vacio-texto">{lista.length ? 'Ninguna conversación coincide.' : 'Aún no hay conversaciones. Habla con Zenpas y aparecerán aquí.'}</p>
          )}
          <ul className="lista-conversaciones">
            {visibles.map((c) => (
              <li key={c.id} className={c.id === conversacionId ? 'actual' : ''}>
                <button type="button" className="conversacion" onClick={() => void abrirConversacion(c.id)}>
                  <span className="conversacion-titulo">{c.title || 'Sin título'}</span>
                  <span className="tenue mono">{fechaRelativa(c.updatedAt)}</span>
                </button>
                <button
                  type="button"
                  className="boton-icono"
                  aria-label={`Borrar ${c.title}`}
                  title="Borrar"
                  onClick={async () => {
                    await window.zenpas.conversations.remove(c.id)
                    if (c.id === conversacionId) nuevaConversacion()
                    await cargar()
                  }}
                >
                  <IconoPapelera tam={16} />
                </button>
              </li>
            ))}
          </ul>
        </Seccion>
      </div>
    </div>
  )
}
