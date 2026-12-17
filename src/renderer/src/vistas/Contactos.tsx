/** Contactos: a quién puede escribir Zenpas por WhatsApp o Telegram, con alias para reconocerlos por voz. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Contact, MessagingApp } from '@shared/types'
import { useZenpas } from '../estado/ZenpasContexto'
import { Seccion, Segmentado, Selector } from '../componentes/Controles'
import { IconoBuscar, IconoCerrar, IconoContactos, IconoEditar, IconoNuevo, IconoPapelera, IconoTelegram, IconoWhatsapp } from '../componentes/Iconos'
import { formatoTelefono, iniciales, nombrePais, normalizarTelefono, opcionesPaises, separarTelefono } from '../estado/telefonos'
import { parametros } from '../mock/zenpasMock'

interface Borrador {
  id?: string
  nombre: string
  alias: string[]
  prefijo: string
  numero: string
  telegram: string
  app: MessagingApp | ''
}

const aBorrador = (c: Contact | undefined, prefijo: string): Borrador => {
  const t = separarTelefono(c?.phone, prefijo)
  return {
    id: c?.id,
    nombre: c?.name ?? '',
    alias: c?.aliases ?? [],
    prefijo: t.prefijo,
    numero: t.numero,
    telegram: c?.telegramUser ?? '',
    app: c?.preferredApp ?? ''
  }
}

const deBorrador = (b: Borrador): Omit<Contact, 'id'> & { id?: string } => {
  const phone = normalizarTelefono(b.numero, b.prefijo)
  const telegramUser = b.telegram.trim().replace(/^@/, '')
  return {
    ...(b.id ? { id: b.id } : {}),
    name: b.nombre.trim(),
    aliases: b.alias,
    phone: phone || undefined,
    telegramUser: telegramUser || undefined,
    preferredApp: b.app || undefined
  }
}

const normal = (s: string): string =>
  s
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

/** Entrada de alias como chips: Enter o coma para añadir, Retroceso para quitar el último. */
function EntradaAlias({ valor, onCambiar }: { valor: string[]; onCambiar(v: string[]): void }): React.JSX.Element {
  const [texto, setTexto] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const anadir = (t: string): void => {
    const nuevos = t
      .split(',')
      .map((x) => x.trim().toLocaleLowerCase('es'))
      .filter((x) => x && !valor.includes(x))
    if (nuevos.length) onCambiar([...valor, ...nuevos])
    setTexto('')
  }
  return (
    <div className="entrada entrada-chips" onClick={() => ref.current?.focus()}>
      {valor.map((a) => (
        <span key={a} className="chip-alias" title={a}>
          <span className="chip-alias-texto">{a}</span>
          <button type="button" aria-label={`Quitar el alias ${a}`} onClick={() => onCambiar(valor.filter((x) => x !== a))}>
            <IconoCerrar tam={11} />
          </button>
        </span>
      ))}
      <input
        ref={ref}
        value={texto}
        aria-label="Nuevo alias"
        placeholder={valor.length ? 'Añadir otro…' : 'mamá, mi madre…'}
        onChange={(e) => {
          const v = e.target.value
          if (v.includes(',')) anadir(v)
          else setTexto(v)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (texto.trim()) anadir(texto)
          } else if (e.key === 'Backspace' && !texto && valor.length) onCambiar(valor.slice(0, -1))
        }}
        onBlur={() => texto.trim() && anadir(texto)}
      />
    </div>
  )
}

function FormularioContacto({
  inicial,
  onGuardar,
  onCancelar
}: {
  inicial: Borrador
  onGuardar(b: Borrador): Promise<void>
  onCancelar(): void
}): React.JSX.Element {
  const [b, setB] = useState(inicial)
  const [guardando, setGuardando] = useState(false)
  const set = (p: Partial<Borrador>): void => setB((x) => ({ ...x, ...p }))
  const telefono = normalizarTelefono(b.numero, b.prefijo)
  const tieneVia = !!telefono || !!b.telegram.trim().replace(/^@/, '')
  const valido = !!b.nombre.trim() && tieneVia
  return (
    <form
      className="formulario-contacto vidrio-suave esquinas"
      aria-label={b.id ? `Editar a ${inicial.nombre}` : 'Nuevo contacto'}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!valido || guardando) return
        setGuardando(true)
        try {
          await onGuardar(b)
        } finally {
          setGuardando(false)
        }
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancelar()}
    >
      <header className="formulario-cabecera">
        <span className="avatar grande" aria-hidden="true">
          {b.nombre.trim() ? iniciales(b.nombre) : <IconoContactos tam={20} />}
        </span>
        <div>
          <h4>{b.id ? `Editar a ${inicial.nombre}` : 'Nuevo contacto'}</h4>
          <p className="tenue">Zenpas usará estos datos cuando le pidas escribir a esta persona.</p>
        </div>
      </header>
      <div className="rejilla-2">
        <label className="campo">
          <span className="campo-etiqueta">Nombre</span>
          <input className="entrada" value={b.nombre} onChange={(e) => set({ nombre: e.target.value })} placeholder="Por ejemplo, Laura Gómez" autoFocus />
        </label>
        <div className="campo">
          <span className="campo-etiqueta">Alias para la voz</span>
          <EntradaAlias valor={b.alias} onCambiar={(alias) => set({ alias })} />
        </div>
      </div>
      <div className="rejilla-2">
        <div className="campo">
          <span className="campo-etiqueta">Teléfono (WhatsApp)</span>
          <div className="campo-telefono">
            <Selector valor={b.prefijo} opciones={opcionesPaises(b.prefijo).map((o) => ({ ...o, texto: `+${o.valor} · ${o.texto.replace(/ \(\+\d+\)$/, '')}` }))} onCambiar={(prefijo) => set({ prefijo })} etiqueta="Prefijo del país" />
            <input
              className="entrada mono"
              inputMode="tel"
              value={b.numero}
              onChange={(e) => set({ numero: e.target.value })}
              placeholder="300 123 4567"
              aria-label="Número de teléfono"
            />
          </div>
          <span className="campo-ayuda">{telefono ? <>Se guardará como <span className="mono">{formatoTelefono(telefono)}</span></> : `Sin «+» se usa el prefijo de ${nombrePais(b.prefijo)}.`}</span>
        </div>
        <label className="campo">
          <span className="campo-etiqueta">Usuario de Telegram</span>
          <span className="entrada-prefijo">
            <span className="mono" aria-hidden="true">
              @
            </span>
            <input className="entrada mono" value={b.telegram.replace(/^@/, '')} onChange={(e) => set({ telegram: e.target.value.replace(/^@/, '').replace(/\s+/g, '') })} placeholder="usuario" />
          </span>
          <span className="campo-ayuda">Opcional. Sin la arroba.</span>
        </label>
      </div>
      <div className="campo">
        <span className="campo-etiqueta">App preferida</span>
        <Segmentado<MessagingApp | ''>
          etiqueta="App preferida"
          valor={b.app}
          onCambiar={(app) => set({ app })}
          opciones={[
            { valor: '', texto: 'Automática' },
            { valor: 'whatsapp', texto: 'WhatsApp' },
            { valor: 'telegram', texto: 'Telegram' }
          ]}
        />
        <span className="campo-ayuda">Si no dices por dónde, Zenpas escribe por aquí.</span>
      </div>
      <div className="formulario-botones">
        {!tieneVia && b.nombre.trim() && <span className="texto-aviso">Añade un teléfono o un usuario de Telegram.</span>}
        <button type="button" className="boton fantasma" onClick={onCancelar}>
          Cancelar
        </button>
        <button type="submit" className="boton primario" disabled={!valido || guardando}>
          {guardando ? 'Guardando…' : b.id ? 'Guardar cambios' : 'Añadir contacto'}
        </button>
      </div>
    </form>
  )
}

function FilaContacto({
  c,
  borrando,
  onEditar,
  onPedirBorrar,
  onBorrar,
  onCancelarBorrar
}: {
  c: Contact
  borrando: boolean
  onEditar(): void
  onPedirBorrar(): void
  onBorrar(): void
  onCancelarBorrar(): void
}): React.JSX.Element {
  return (
    <div className={`item contacto ${borrando ? 'borrando' : ''}`}>
      <span className="avatar" aria-hidden="true">
        {iniciales(c.name)}
      </span>
      <div className="item-cuerpo">
        <p className="contacto-nombre">
          <strong>{c.name}</strong>
          {c.aliases.map((a) => (
            <span key={a} className="chip-alias estatico" title={a}>
              {a}
            </span>
          ))}
        </p>
        <div className="contacto-vias">
          {c.phone && (
            <span className={`contacto-via ${c.preferredApp === 'whatsapp' ? 'preferida' : ''}`} title={c.preferredApp === 'whatsapp' ? 'App preferida' : 'WhatsApp'}>
              <IconoWhatsapp tam={14} />
              <span className="mono">{formatoTelefono(c.phone)}</span>
            </span>
          )}
          {c.telegramUser && (
            <span className={`contacto-via ${c.preferredApp === 'telegram' ? 'preferida' : ''}`} title={c.preferredApp === 'telegram' ? 'App preferida' : 'Telegram'}>
              <IconoTelegram tam={14} />
              <span className="mono">@{c.telegramUser}</span>
            </span>
          )}
        </div>
      </div>
      {borrando ? (
        <div className="confirmar-borrado" role="group" aria-label={`Confirmar borrado de ${c.name}`}>
          <span>¿Borrar a {c.name}?</span>
          <button type="button" className="boton fantasma pequeno" onClick={onCancelarBorrar} autoFocus>
            Cancelar
          </button>
          <button type="button" className="boton peligro pequeno" onClick={onBorrar}>
            <IconoPapelera tam={14} /> Borrar
          </button>
        </div>
      ) : (
        <>
          {c.preferredApp && <span className={`insignia app-${c.preferredApp}`}>{c.preferredApp === 'whatsapp' ? 'WhatsApp' : 'Telegram'}</span>}
          <button type="button" className="boton-icono" title="Editar" aria-label={`Editar ${c.name}`} onClick={onEditar}>
            <IconoEditar tam={16} />
          </button>
          <button type="button" className="boton-icono" title="Borrar" aria-label={`Borrar ${c.name}`} onClick={onPedirBorrar}>
            <IconoPapelera tam={16} />
          </button>
        </>
      )}
    </div>
  )
}

export function Contactos(): React.JSX.Element {
  const { settings, notificar, esMock } = useZenpas()
  const [lista, setLista] = useState<Contact[] | null>(null)
  const [filtro, setFiltro] = useState('')
  const [editando, setEditando] = useState<Borrador | null>(null)
  const [borrando, setBorrando] = useState<string | null>(null)
  const prefijo = settings.defaultCountryCode || '57'

  const cargar = useCallback(async () => {
    try {
      setLista(await window.zenpas.contacts.list())
    } catch (e) {
      setLista([])
      notificar('error', 'No se pudieron leer los contactos', String((e as Error)?.message ?? e))
    }
  }, [notificar])
  useEffect(() => void cargar(), [cargar])

  // solo en el mock: abrir directamente el formulario (?editar=<id>|nuevo)
  useEffect(() => {
    if (!esMock || !lista) return
    const id = parametros.get('editar')
    if (!id) return
    setEditando((e) => e ?? aBorrador(id === 'nuevo' ? undefined : lista.find((c) => c.id === id), prefijo))
  }, [esMock, lista, prefijo])

  const visibles = useMemo(() => {
    const f = normal(filtro.trim())
    const ordenados = [...(lista ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'es'))
    if (!f) return ordenados
    const digitos = f.replace(/\D/g, '')
    return ordenados.filter(
      (c) =>
        normal(c.name).includes(f) ||
        c.aliases.some((a) => normal(a).includes(f)) ||
        (!!c.telegramUser && normal(c.telegramUser).includes(f.replace(/^@/, ''))) ||
        (digitos.length >= 3 && !!c.phone && c.phone.replace(/\D/g, '').includes(digitos))
    )
  }, [lista, filtro])

  const guardar = async (b: Borrador): Promise<void> => {
    try {
      const c = await window.zenpas.contacts.save(deBorrador(b))
      setEditando(null)
      await cargar()
      notificar('exito', b.id ? 'Contacto actualizado' : 'Contacto añadido', c.name)
    } catch (e) {
      notificar('error', 'No se pudo guardar el contacto', String((e as Error)?.message ?? e))
    }
  }

  const borrar = async (c: Contact): Promise<void> => {
    try {
      await window.zenpas.contacts.remove(c.id)
      setBorrando(null)
      await cargar()
      notificar('info', `${c.name} borrado de tus contactos`)
    } catch (e) {
      notificar('error', 'No se pudo borrar el contacto', String((e as Error)?.message ?? e))
    }
  }

  const nuevo = editando && !editando.id

  return (
    <div className="pagina pagina-simple">
      <div className="pagina-contenido">
        <Seccion
          titulo="Contactos"
          descripcion={
            <>
              Personas a las que {settings.assistantName || 'Zenpas'} puede escribir por WhatsApp o Telegram. Con los alias le basta con oír «escríbele a mamá».
            </>
          }
          acciones={
            !nuevo && (
              <button type="button" className="boton primario" onClick={() => setEditando(aBorrador(undefined, prefijo))}>
                <IconoNuevo tam={16} /> Añadir contacto
              </button>
            )
          }
        >
          {nuevo && <FormularioContacto inicial={editando} onGuardar={guardar} onCancelar={() => setEditando(null)} />}
          <div className="barra-herramientas">
            <label className="buscador">
              <IconoBuscar tam={15} />
              <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar por nombre, alias, teléfono o usuario" aria-label="Buscar contactos" />
            </label>
            <span className="tenue mono">{lista ? `${lista.length} contacto${lista.length === 1 ? '' : 's'}` : '…'}</span>
          </div>
          {lista && lista.length === 0 && !nuevo ? (
            <div className="vacio-contactos vidrio-suave">
              <IconoContactos tam={34} />
              <p>Aún no tienes contactos. Añade a las personas a las que escribes más a menudo.</p>
              <button type="button" className="boton secundario" onClick={() => setEditando(aBorrador(undefined, prefijo))}>
                <IconoNuevo tam={16} /> Añadir el primero
              </button>
            </div>
          ) : lista && visibles.length === 0 && filtro ? (
            <p className="vacio-texto">Ningún contacto coincide con «{filtro}».</p>
          ) : (
            visibles.length > 0 && (
              <ul className="lista-items lista-contactos">
                {visibles.map((c) => (
                  <li key={c.id}>
                    {editando?.id === c.id ? (
                      <FormularioContacto inicial={editando} onGuardar={guardar} onCancelar={() => setEditando(null)} />
                    ) : (
                      <FilaContacto
                        c={c}
                        borrando={borrando === c.id}
                        onEditar={() => {
                          setBorrando(null)
                          setEditando(aBorrador(c, prefijo))
                        }}
                        onPedirBorrar={() => setBorrando(c.id)}
                        onCancelarBorrar={() => setBorrando(null)}
                        onBorrar={() => void borrar(c)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )
          )}
          <p className="nota contactos-nota">
            <span>
              También puedes pedírselo de viva voz: <em>«Guarda a Laura con el número 310 555 1234»</em>. Los contactos se guardan solo en este equipo.
            </span>
          </p>
        </Seccion>
      </div>
    </div>
  )
}
