// Festivos con Nager.Date (https://date.nager.at), API pública sin clave.
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

async function festivos(anio, pais, api) {
  const r = await api.fetch('https://date.nager.at/api/v3/PublicHolidays/' + anio + '/' + String(pais || 'CO').toUpperCase())
  if (!r.ok) throw new Error('El servicio de festivos respondió ' + r.status)
  const lista = await r.json()
  return Array.isArray(lista) ? lista : []
}

function linea(f) {
  const d = new Date(f.date + 'T12:00:00')
  // lunes o viernes festivo = fin de semana de tres días
  const puente = d.getDay() === 1 || d.getDay() === 5 ? ' (puente: fin de semana de tres días)' : ''
  return DIAS[d.getDay()] + ' ' + f.date + ': ' + (f.localName || f.name) + puente
}

function hoyIso() {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

module.exports.proximos = async function proximos(args, api) {
  const cantidad = (args && args.cantidad) || 3
  const pais = (args && args.pais) || 'CO'
  const hoy = hoyIso()
  const anio = Number(hoy.slice(0, 4))
  let lista = (await festivos(anio, pais, api)).filter((f) => f.date >= hoy)
  if (lista.length < cantidad) lista = lista.concat(await festivos(anio + 1, pais, api))
  const elegidos = lista.slice(0, cantidad)
  if (!elegidos.length) return 'No encontré festivos próximos.'
  return 'Hoy es ' + hoy + '. Próximos festivos:\n' + elegidos.map(linea).join('\n')
}

module.exports.delAnio = async function delAnio(args, api) {
  const anio = (args && args.anio) || new Date().getFullYear()
  const lista = await festivos(anio, (args && args.pais) || 'CO', api)
  if (!lista.length) return 'No encontré festivos para ' + anio + '.'
  return 'Festivos de ' + anio + ' (' + lista.length + '):\n' + lista.map(linea).join('\n')
}
