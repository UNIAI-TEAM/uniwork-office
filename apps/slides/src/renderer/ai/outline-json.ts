import { escapeStrayQuotes, looksMisrepaired } from '@genoffice/agent-core/model-json'

/**
 * Parses the LLM JSON output of generate_deck / planDeckOutline.
 * Models often put unescaped quotes, trailing commas and smart quotes inside brief/title,
 * making JSON.parse fail outright.
 */

export type OutlineJson = {
  core_hook?: unknown
  pages?: unknown
  [key: string]: unknown
}

/** Strip markdown fences and slice the object between the first and last braces. */
export function extractJsonObject(text: string): string {
  let s = String(text ?? '').trim()
  s = s
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/```\s*$/, '')
    .trim()
  const st = s.indexOf('{')
  const en = s.lastIndexOf('}')
  if (st >= 0 && en > st) s = s.slice(st, en + 1)
  return s
}

/** Remove trailing commas in objects/arrays: {"a":1,} / [1,] */
function stripTrailingCommas(s: string): string {
  return s.replace(/,\s*([}\]])/g, '$1')
}

/** Curly quotes (CJK and Western) → straight quotes, so parse doesn't blow up. */
function normalizeSmartQuotes(s: string): string {
  return s
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
}

function tryParse(s: string): OutlineJson | null {
  try {
    const obj = JSON.parse(s) as OutlineJson
    return obj && typeof obj === 'object' ? obj : null
  } catch {
    return null
  }
}

/**
 * Multi-layer fallback parsing of outline JSON.
 * Returns the object on success; null on failure (caller composes the error message).
 */
export function parseOutlineJson(text: string): OutlineJson | null {
  const raw = extractJsonObject(text)
  if (!raw) return null
  const strict = tryParse(raw)
  if (strict) return strict

  const normalized = normalizeSmartQuotes(raw)
  const seen = new Set([raw])
  for (const c of [stripTrailingCommas(raw), normalized, stripTrailingCommas(normalized)]) {
    if (seen.has(c)) continue
    seen.add(c)
    const obj = tryParse(c)
    if (obj) return obj
  }
  const normalizedRepair = escapeStrayQuotes(normalized, true, true)
  for (const c of [
    escapeStrayQuotes(raw, true, true),
    escapeStrayQuotes(raw, false, true),
    normalizedRepair,
    stripTrailingCommas(normalizedRepair),
  ]) {
    if (seen.has(c)) continue
    seen.add(c)
    const obj = tryParse(c)
    if (obj && !looksMisrepaired(obj)) return obj
  }
  return null
}
