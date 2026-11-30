import { UniAiMark } from './UniAiMark'

const ROUTERS = new Set([
  'openrouter',
  'litellm',
  'azure',
  'bedrock',
  'vertex',
  'together',
  'fireworks',
  'groq',
  'huggingface',
  'cloudflare',
  'replicate',
])

export type UniworkModelFamilyName =
  | 'claude'
  | 'openai'
  | 'gemini'
  | 'deepseek'
  | 'letter'
  | 'uniai'

export interface UniworkModelFamily {
  family: UniworkModelFamilyName
  letter?: string
}

function segments(slug: string): string[] {
  return slug
    .trim()
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

export function uniworkModelShortName(slug: string): string {
  const parts = segments(slug)
  return parts.length > 0 ? parts[parts.length - 1]! : ''
}

function familyOfToken(token: string): UniworkModelFamilyName | null {
  if (token === 'anthropic' || token.startsWith('claude')) return 'claude'
  if (token === 'openai' || token.startsWith('chatgpt') || token.startsWith('gpt')) return 'openai'
  if (token === 'google' || token.startsWith('gemini')) return 'gemini'
  if (token.startsWith('deepseek')) return 'deepseek'
  return null
}

function firstChar(value: string): string {
  const char = Array.from(value)[0]
  return char ? char.toUpperCase() : ''
}

export function uniworkModelFamily(slug: string): UniworkModelFamily {
  const parts = segments(slug)
  const rest = parts.filter((part) => !ROUTERS.has(part.toLowerCase()))
  for (const part of rest) {
    const hit = familyOfToken(part.toLowerCase())
    if (hit) return { family: hit }
  }
  const source = rest[0] ?? parts[parts.length - 1]
  const letter = source ? firstChar(source) : ''
  if (!letter) return { family: 'uniai' }
  return { family: 'letter', letter }
}

function FamilyMark({ family }: { family: UniworkModelFamily }) {
  if (family.family === 'uniai') return <UniAiMark />
  if (family.family === 'letter') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <text
          x="8"
          y="11"
          textAnchor="middle"
          fontSize="8"
          fontFamily="inherit"
          fill="currentColor"
        >
          {family.letter}
        </text>
      </svg>
    )
  }
  if (family.family === 'claude') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="#D97757" />
      </svg>
    )
  }
  if (family.family === 'openai') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1" y="1" width="14" height="14" rx="4" fill="#10A37F" />
      </svg>
    )
  }
  if (family.family === 'gemini') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.2 14.8 8 8 14.8 1.2 8Z" fill="#4285F4" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.5 13.5 4.75V11.25L8 14.5 2.5 11.25V4.75Z" fill="#4D6BFE" />
    </svg>
  )
}

/** Inline brand mark sized by the surrounding container (default `.gs-provider-logo`). */
export function ProviderLogo({
  className = 'gs-provider-logo',
  slug,
}: {
  className?: string
  slug?: string
}) {
  if (slug === undefined) {
    return (
      <span className={className} aria-hidden="true">
        <UniAiMark />
      </span>
    )
  }
  const family = uniworkModelFamily(slug)
  return (
    <span
      className={className}
      aria-hidden="true"
      data-family={family.family}
      {...(family.letter ? { 'data-letter': family.letter } : {})}
    >
      <FamilyMark family={family} />
    </span>
  )
}