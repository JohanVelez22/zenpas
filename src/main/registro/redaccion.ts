/**
 * Redacción de datos sensibles para el registro de eventos.
 *
 *  · `redactarSecretos` se aplica SIEMPRE antes de guardar: claves API, tokens Bearer/JWT, tokens de bots
 *    de Telegram, contraseñas en URLs y pares clave=valor sensibles nunca llegan al disco.
 *  · `redactarPersonales` se aplica al generar el informe para compartir: correos, teléfonos y el nombre
 *    de usuario de las rutas quedan parcialmente ocultos.
 *
 * Todas las funciones son puras e idempotentes (aplicarlas dos veces da el mismo resultado).
 */

export const OCULTO = '[oculto]'

type Reemplazo = [RegExp, string | ((...grupos: string[]) => string)]

const SECRETOS: Reemplazo[] = [
  // token de bot de Telegram: 123456789:AA… (también dentro de /bot123456789:AA…/)
  [/(?<!\d)\d{6,12}:AA[A-Za-z0-9_-]{20,}/g, '######:[oculto]'],
  // JWT (cabecera.carga.firma)
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, '[jwt oculto]'],
  // Authorization: Bearer xxx / Basic xxx / Token xxx («Basic» y «Token» exigen un dígito: son palabras corrientes)
  [/\b(Bearer)\s+(?!\[oculto|\[jwt|######)[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [oculto]'],
  [/\b(Basic|Token)\s+(?!\[oculto|\[jwt|######)(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [oculto]'],
  // OpenAI, Anthropic, OpenRouter, Stripe…: sk-…, sk-ant-api03-…, sk-or-v1-…, sk-proj-…, pk-…, rk-…
  [/\b(sk|pk|rk)-(?:[a-z0-9]{2,8}-){0,3}[A-Za-z0-9_-]{16,}/g, '$1-[oculto]'],
  // GitHub, GitLab, Hugging Face, Groq, Replicate, xAI
  [/\b(ghp|gho|ghu|ghs|ghr|glpat|hf|gsk|r8|xai)_[A-Za-z0-9_-]{16,}/g, '$1_[oculto]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_[oculto]'],
  // Slack
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, 'xox-[oculto]'],
  // Google: claves AIza… y tokens OAuth ya29.…
  [/\bAIza[0-9A-Za-z_-]{30,}/g, 'AIza[oculto]'],
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, 'ya29.[oculto]'],
  // contraseña dentro de una URL: https://usuario:clave@servidor
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)(?!\[oculto)[^\s@/]+@/gi, '$1[oculto]@'],
  // parámetros de consulta sensibles: ?key=…&sig=…
  [/([?&](?:key|apikey|api_key|token|access_token|sig|signature|code|password|secret)=)(?!\[oculto)[^&\s#"']+/gi, '$1[oculto]'],
  // pares clave=valor o "clave": "valor" con nombres sensibles
  [
    /(["']?\b(?:api[_-]?key|apikey|x-api-key|access[_-]?token|refresh[_-]?token|id[_-]?token|bot[_-]?token|client[_-]?secret|secret|password|passwd|pwd|token|authorization|contraseña|contrasena)["']?\s*[:=]\s*["']?)(?!\[oculto|\[jwt|Bearer\s|Basic\s|Token\s|######)([^\s"'&,;}\]]{4,})/gi,
    '$1[oculto]'
  ]
]

/** Oculta claves, tokens y contraseñas. Se aplica a todo lo que se registra. */
export function redactarSecretos(texto: string): string {
  if (!texto) return texto
  let t = texto
  for (const [re, por] of SECRETOS) t = t.replace(re, por as string)
  return t
}

/** a***@g***.com */
function ocultarCorreos(t: string): string {
  return t.replace(/\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9])[A-Za-z0-9-]*((?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g, '$1***@$2***$3')
}

/**
 * Teléfonos: se conservan el «+» con los dos primeros dígitos y los dos últimos; el resto se cambia por «*».
 * Para no tocar fechas, horas, tamaños, puertos, IPs ni marcas de tiempo:
 *  · con «+» o separadores (espacio, guion, paréntesis): de 7 a 15 dígitos;
 *  · solo dígitos: de 9 a 12 (los milisegundos de un timestamp tienen 13).
 */
function ocultarTelefonos(t: string): string {
  return t.replace(/(?<![\w+/=:.#@*-])(\(?\+?\d[\d \-()]{5,}\d)(?![\w/=:#@*-]|\.\d)/g, (m) => {
    const digitos = m.replace(/\D/g, '').length
    const conMas = m.includes('+')
    const conSeparadores = /[ \-()]/.test(m)
    if (/^\d{4}-\d{2}-\d{2}/.test(m)) return m // fecha ISO
    if (conMas || conSeparadores) {
      if (digitos < 7 || digitos > 15) return m
    } else if (digitos < 9 || digitos > 12) return m
    let visto = 0
    const conservarInicio = conMas ? 2 : 0
    return m.replace(/\d/g, (d) => {
      visto++
      return visto <= conservarInicio || visto > digitos - 2 ? d : '*'
    })
  })
}

/** C:\Users\juan\… → C:\Users\<usuario>\…  (también /home/juan y /Users/juan) */
function ocultarUsuarioEnRutas(t: string): string {
  return t
    .replace(/([A-Za-z]:[\\/]{1,2}(?:Users|Usuarios|Documents and Settings)[\\/]{1,2})(?!<usuario>)(?:[^\\/\s"'<>|:*?]+(?: [^\\/\s"'<>|:*?]+)*(?=[\\/])|[^\\/\s"'<>|:*?]+)/gi, '$1<usuario>')
    .replace(/((?:^|[\s"'(=])\/(?:home|Users)\/)(?!<usuario>)[^/\s"'<>]+/g, '$1<usuario>')
}

/** Correos, teléfonos y nombre de usuario de las rutas (para el informe que se comparte). */
export function redactarPersonales(texto: string): string {
  if (!texto) return texto
  return ocultarUsuarioEnRutas(ocultarTelefonos(ocultarCorreos(texto)))
}

/** Redacción completa: secretos + datos personales. */
export function redactarTodo(texto: string): string {
  return redactarPersonales(redactarSecretos(texto))
}
