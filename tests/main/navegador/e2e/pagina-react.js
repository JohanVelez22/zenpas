// Componente React controlado para comprobar que navegador_escribir dispara onChange de React.
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Buscador() {
  const [valor, setValor] = useState('')
  return h(
    'div',
    null,
    h('label', { htmlFor: 'react-busqueda' }, 'Buscar React'),
    h('input', { id: 'react-busqueda', value: valor, onChange: (e) => setValor(e.target.value) }),
    h('p', { id: 'react-eco' }, 'Eco: ' + valor)
  )
}

createRoot(document.getElementById('raiz-react')).render(h(Buscador))
