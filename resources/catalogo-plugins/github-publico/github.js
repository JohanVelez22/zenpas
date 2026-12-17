// API REST pública de GitHub (sin token: 60 peticiones por hora por IP).
const fecha = (iso) => (iso ? new Date(iso).toLocaleDateString('es-CO', { dateStyle: 'medium', timeZone: 'America/Bogota' }) : 'sin dato')

module.exports.repositorio = async function repositorio(args, api) {
  const repo = String((args && args.repo) || '').trim()
  const r = await api.fetch('https://api.github.com/repos/' + repo)
  if (r.status === 404) return 'No encontré el repositorio «' + repo + '» (o es privado).'
  if (r.status === 403) return 'GitHub limitó las consultas sin token. Prueba en un rato.'
  if (!r.ok) throw new Error('GitHub respondió ' + r.status)
  const d = await r.json()
  let version = ''
  const v = await api.fetch('https://api.github.com/repos/' + repo + '/releases/latest')
  if (v.ok) {
    const rel = await v.json()
    version = (rel.tag_name || rel.name || '') + ' (' + fecha(rel.published_at) + ')'
  }
  return [
    d.full_name + (d.archived ? ' (archivado)' : ''),
    d.description ? 'Descripción: ' + d.description : '',
    'Estrellas: ' + (d.stargazers_count || 0).toLocaleString('es-CO') + ' · Forks: ' + (d.forks_count || 0).toLocaleString('es-CO'),
    'Issues y PR abiertos: ' + (d.open_issues_count || 0),
    d.language ? 'Lenguaje principal: ' + d.language : '',
    version ? 'Última versión: ' + version : 'Sin versiones publicadas',
    'Último cambio: ' + fecha(d.pushed_at),
    d.license && d.license.spdx_id ? 'Licencia: ' + d.license.spdx_id : ''
  ]
    .filter(Boolean)
    .join('\n')
}
