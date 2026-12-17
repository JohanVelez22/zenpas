/**
 * Conversión de las herramientas del ToolRegistry a los formatos de cada API.
 * Los nombres se sanean (las APIs exigen ^[a-zA-Z0-9_-]{1,64}$) y se guarda la correspondencia
 * para devolver al registro el nombre original (p. ej. "mcp:github.crear_issue").
 */
import type { JsonSchema, ToolDefinition } from '@shared/types'

export class ToolNameMap {
  private readonly toSafe = new Map<string, string>()
  private readonly toOriginal = new Map<string, string>()

  constructor(tools: ToolDefinition[]) {
    for (const t of tools) this.add(t.name)
  }

  private add(original: string): string {
    const existing = this.toSafe.get(original)
    if (existing) return existing
    let base = original.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'herramienta'
    let safe = base
    let n = 2
    while (this.toOriginal.has(safe) && this.toOriginal.get(safe) !== original) {
      const suffix = `_${n++}`
      base = base.slice(0, 64 - suffix.length)
      safe = base + suffix
    }
    this.toSafe.set(original, safe)
    this.toOriginal.set(safe, original)
    return safe
  }

  safe(original: string): string {
    return this.toSafe.get(original) ?? this.add(original)
  }

  original(safe: string): string {
    return this.toOriginal.get(safe) ?? safe
  }
}

function normalizeSchema(s: JsonSchema | undefined): { type: 'object'; properties: Record<string, unknown>; required?: string[] } {
  const props = s && typeof s.properties === 'object' && s.properties ? s.properties : {}
  const out: { type: 'object'; properties: Record<string, unknown>; required?: string[] } = { type: 'object', properties: props }
  if (Array.isArray(s?.required) && s.required.length) out.required = s.required.filter((r) => r in props)
  return out
}

export interface OpenAiTool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export function toOpenAiTools(tools: ToolDefinition[], names: ToolNameMap): OpenAiTool[] {
  return tools.map((t) => ({
    type: 'function',
    function: { name: names.safe(t.name), description: t.description.slice(0, 1024), parameters: normalizeSchema(t.parameters) }
  }))
}

export interface AnthropicTool {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export function toAnthropicTools(tools: ToolDefinition[], names: ToolNameMap): AnthropicTool[] {
  return tools.map((t) => ({ name: names.safe(t.name), description: t.description, input_schema: normalizeSchema(t.parameters) }))
}

/* ───── Esquemas para la gramática GBNF de node-llama-cpp ───── */

const GBNF_KEYS = new Set(['type', 'properties', 'required', 'items', 'enum', 'const', 'oneOf', 'description', 'additionalProperties', 'minItems', 'maxItems', 'format'])
const GBNF_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null', 'object', 'array'])
const GBNF_FORMATS = new Set(['date-time', 'time', 'date'])

/**
 * Reduce un JSON Schema arbitrario al subconjunto que entiende node-llama-cpp (GbnfJsonSchema).
 * Lo no soportado se simplifica para que la gramática nunca falle al compilarse.
 */
export function toGbnfSchema(schema: unknown, depth = 0): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || depth > 8) return { type: 'string' }
  const s = schema as Record<string, unknown>
  if (Array.isArray(s['enum']) && s['enum'].length) {
    const values = s['enum'].filter((v) => ['string', 'number', 'boolean'].includes(typeof v) || v === null)
    if (values.length) return withDescription({ enum: values }, s)
  }
  if ('const' in s && ['string', 'number', 'boolean'].includes(typeof s['const'])) return withDescription({ const: s['const'] }, s)
  const anyOf = (s['oneOf'] ?? s['anyOf']) as unknown
  if (Array.isArray(anyOf) && anyOf.length) return withDescription({ oneOf: anyOf.map((x) => toGbnfSchema(x, depth + 1)) }, s)

  let type = s['type']
  if (Array.isArray(type)) {
    const types = type.filter((t): t is string => typeof t === 'string' && GBNF_TYPES.has(t))
    if (types.length > 1) return withDescription({ type: types }, s)
    type = types[0]
  }
  if (typeof type !== 'string' || !GBNF_TYPES.has(type)) type = s['properties'] ? 'object' : 'string'

  if (type === 'object') {
    const props = (s['properties'] && typeof s['properties'] === 'object' ? s['properties'] : {}) as Record<string, unknown>
    const outProps: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(props)) outProps[k] = toGbnfSchema(v, depth + 1)
    const out: Record<string, unknown> = { type: 'object', properties: outProps }
    const req = Array.isArray(s['required']) ? (s['required'] as unknown[]).filter((r): r is string => typeof r === 'string' && r in outProps) : []
    if (req.length) out['required'] = req
    return withDescription(out, s)
  }
  if (type === 'array') {
    const out: Record<string, unknown> = { type: 'array', items: toGbnfSchema(s['items'] ?? { type: 'string' }, depth + 1) }
    if (typeof s['minItems'] === 'number') out['minItems'] = s['minItems']
    if (typeof s['maxItems'] === 'number') out['maxItems'] = s['maxItems']
    return withDescription(out, s)
  }
  const out: Record<string, unknown> = { type }
  if (type === 'string' && typeof s['format'] === 'string' && GBNF_FORMATS.has(s['format'])) out['format'] = s['format']
  return withDescription(out, s)
}

function withDescription(out: Record<string, unknown>, src: Record<string, unknown>): Record<string, unknown> {
  if (typeof src['description'] === 'string' && src['description']) out['description'] = src['description']
  for (const k of Object.keys(out)) if (!GBNF_KEYS.has(k)) delete out[k]
  return out
}

/** Parseo tolerante de argumentos JSON de una llamada a herramienta. */
export function parseToolArguments(raw: string | undefined | null): Record<string, unknown> {
  if (!raw || !raw.trim()) return {}
  try {
    const v = JSON.parse(raw) as unknown
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
    if (typeof v === 'string') return parseToolArguments(v) // algunos modelos devuelven JSON doblemente codificado
    return { valor: v }
  } catch {
    // intento de reparación mínimo: JSON truncado sin la llave final
    const fixed = raw.trim().endsWith('}') ? raw : raw.trim() + '}'
    try {
      const v = JSON.parse(fixed) as unknown
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
    } catch {
      /* sin arreglo */
    }
    return { _argumentos_invalidos: raw }
  }
}
