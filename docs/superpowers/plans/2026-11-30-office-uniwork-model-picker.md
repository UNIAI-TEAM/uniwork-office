# Bộ chọn model UniAI trong khung Office — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khi GET cloud của khung Office trả `uniwork_models` có ít nhất một slug, chip model mở menu tên rút gọn kèm logo và mức effort, rồi mỗi lượt chat gửi slug đầy đủ và effort đã chọn.

**Architecture:** `readCloudStatus` chuẩn hóa hai mảng. `settings()` đưa chúng vào `AiSettings` khi còn phần tử. Picker vẽ một popover với hai `radiogroup` và giữ lựa chọn trong phiên, ghi ra `window.uniworkTurnChoice`. `createWebAi` giữ lựa chọn trong closure và `applyUniworkTurnChoice` ghi `model` / `effort` vào JSON của `uniworkChat`. `uniworkWrite` không đụng body.

**Tech Stack:** TypeScript, React 19, Vitest, jsdom. Picker trong `@genoffice/ui`. Client khung trong `web/modules/shared/ai`.

## Global Constraints

- Nhánh `feature/office-uniwork-model-picker`, tách từ `c141935db`. Ở lại nhánh này. Không tạo worktree, không tạo issue, không sửa repo UniWork.
- Không `git commit`, không `git push`, cho đến khi người dùng bảo.
- Không chạy full suite và không chạy vitest sau mỗi task. Viết test trước, rồi code. Chỉ Task 6 chạy đúng hai lệnh trong spec, một lần.
- Test bằng fixture. Không gọi API sống.
- Không đụng danh sách Ask UNI, bộ viết tài liệu, LiteLLM, parser cloud desktop (`apps/shell/src/main/uniwork-auth/cloud.ts`).
- Không thêm `uniworkModels` / `uniworkEfforts` vào `aiSettingsFileOf`. Hai trường chỉ có trên object `settings()` trả về, không lưu.
- CSS chrome chỉ dùng token trong `packages/ui/src/tokens.css`. Hex của logo nằm trong SVG của `provider-logos.tsx`, cùng ngoại lệ brand art với `UniAiMark`.
- Chip không có danh sách giữ hành vi hiện tại. Không thêm `aria-haspopup`. Menu dùng `radiogroup` / `radio`, không dùng `listbox` / `option`.
- Effort so đúng chữ sau trim: chỉ `low`, `medium`, `high`. `Low` bị bỏ. Slug model trim nhưng không đổi hoa thường.

---

## File structure

- `packages/ai-provider/src/types.ts` — hai trường tùy chọn trên `AiSettings`.
- `web/modules/shared/ai/client.ts` — `readCloudStatus` trả `uniwork_models` và `uniwork_efforts`.
- `web/modules/shared/ai/web-ai.ts` — `settings()` copy hai mảng; `defaultUniworkEffort`, `applyUniworkTurnChoice`, setter `window.uniworkTurnChoice`, gắn field vào `uniworkChat`.
- `packages/ui/src/provider-logos.tsx` — `uniworkModelShortName`, `uniworkModelFamily`, `ProviderLogo` nhận `slug` tùy chọn.
- `packages/ui/src/strings-ai-model-picker.ts` — `auto`, `effortLow`, `effortMedium`, `effortHigh` cho 21 ngôn ngữ.
- `packages/ui/src/ai-model-picker.css` — `.ai-model-options`, `.ai-model-option`.
- `packages/ui/src/AiModelPicker.tsx` — menu, lựa chọn phiên, gọi setter.
- `packages/ui/tests/ai-model-picker-data.test.ts` — test tên, logo, menu. Sửa assert bộ khóa chuỗi.
- `web/modules/shared/ai/ai.test.ts` — test cloud, settings, body chat, body viết.

`packages/ui` không import `web/modules`. Quy tắc mức mặc định được viết một lần trong `web-ai.ts` (export) và một lần trong `AiModelPicker.tsx` (hàm cục bộ cùng thân).

---

### Task 1: Catalog cloud và kiểu settings

**Files:**
- Modify: `packages/ai-provider/src/types.ts` (interface `AiSettings`, sau `uniworkModel`)
- Modify: `web/modules/shared/ai/client.ts` (`AiCloudStatus`, `readCloudStatus`, comment đầu file)
- Modify: `web/modules/shared/ai/web-ai.ts` (`settings()`, khoảng dòng 376)
- Test: `web/modules/shared/ai/ai.test.ts`

**Interfaces:**
- Consumes: JSON GET cloud với `uniwork_model`, `uniwork_models`, `uniwork_efforts`.
- Produces:
  - `AiCloudStatus.uniwork_models: string[]`
  - `AiCloudStatus.uniwork_efforts: Array<'low' | 'medium' | 'high'>`
  - `AiSettings.uniworkModels?: readonly string[]`
  - `AiSettings.uniworkEfforts?: readonly ('low' | 'medium' | 'high')[]`
  - `settings()` bỏ trường khi chuỗi rỗng hoặc mảng rỗng, và bỏ cả ba khi UniWork AI tắt hoặc cloud lỗi.

- [ ] **Step 1: Viết test thất bại**

Trong `web/modules/shared/ai/ai.test.ts`, thêm vào describe đang chứa `reads a sparse cloud status leniently`:

```ts
it('reads uniwork model lists leniently and keeps server order', () => {
  expect(readCloudStatus({ enabled: true }).uniwork_models).toEqual([])
  expect(readCloudStatus({ enabled: true }).uniwork_efforts).toEqual([])
  expect(
    readCloudStatus({
      enabled: true,
      uniwork_models: 'openrouter/openai/gpt-6.2-sol',
      uniwork_efforts: 'low',
    }).uniwork_models,
  ).toEqual([])
  expect(
    readCloudStatus({ enabled: true, uniwork_efforts: { low: true } }).uniwork_efforts,
  ).toEqual([])
  expect(
    readCloudStatus({
      enabled: true,
      uniwork_model: ' openrouter/openai/gpt-6.2-sol ',
      uniwork_models: [
        ' openrouter/openai/gpt-6.2-sol ',
        '',
        7,
        '  ',
        'anthropic/claude-opus-5',
        'anthropic/claude-opus-5',
      ],
      uniwork_efforts: [' high ', 'low', 'Low', 'nope', 'low', 'medium', 1],
    }),
  ).toMatchObject({
    uniwork_model: 'openrouter/openai/gpt-6.2-sol',
    uniwork_models: [
      'openrouter/openai/gpt-6.2-sol',
      'anthropic/claude-opus-5',
      'anthropic/claude-opus-5',
    ],
    uniwork_efforts: ['high', 'low', 'medium'],
  })
})
```

Trong describe `createWebAi with uniworkAi`, thêm:

```ts
it('settings pass the priced models and the enabled efforts, and omit empty lists', async () => {
  const { fetch } = recorder(() =>
    jsonResponse(200, {
      ...CLOUD,
      uniwork_model: 'openrouter/openai/gpt-6.2-sol',
      uniwork_models: ['openrouter/openai/gpt-6.2-sol', 'anthropic/claude-opus-5'],
      uniwork_efforts: ['low', 'high'],
    }),
  )
  const ai = createWebAi({
    port: uniworkPort({ uniworkAi: true }),
    capabilities: { ai: true, uniworkAi: true },
    fetch,
    origin: ORIGIN,
  })
  const s = await ai.settings()
  expect(s.uniworkModel).toBe('openrouter/openai/gpt-6.2-sol')
  expect(s.uniworkModels).toEqual([
    'openrouter/openai/gpt-6.2-sol',
    'anthropic/claude-opus-5',
  ])
  expect(s.uniworkEfforts).toEqual(['low', 'high'])
})

it('settings omit both lists when the server sends none', async () => {
  const { fetch } = recorder(() =>
    jsonResponse(200, { ...CLOUD, uniwork_model: 'claude-opus-5' }),
  )
  const ai = createWebAi({
    port: uniworkPort({ uniworkAi: true }),
    capabilities: { ai: true, uniworkAi: true },
    fetch,
    origin: ORIGIN,
  })
  const s = await ai.settings()
  expect(s.uniworkModel).toBe('claude-opus-5')
  expect(s.uniworkModels).toBeUndefined()
  expect(s.uniworkEfforts).toBeUndefined()
})

it('settings omit the model and both lists when UniWork AI is turned off', async () => {
  const capabilities: Record<string, unknown> = { ai: true, uniworkAi: true }
  const ai = createWebAi({
    port: uniworkPort({ uniworkAi: true }),
    capabilities,
    fetch: recorder(() =>
      jsonResponse(200, {
        ...CLOUD,
        uniwork_model: 'openrouter/openai/gpt-6.2-sol',
        uniwork_models: ['openrouter/openai/gpt-6.2-sol'],
        uniwork_efforts: ['low'],
      }),
    ).fetch,
    origin: ORIGIN,
    uniworkStream: async () => {
      throw failure('office_capability_off', 403)
    },
  })
  await ai.active()
  await ai.streams.aiStream({
    requestId: 'off-models',
    settings: await ai.settings(),
    system: '',
    messages: [{ role: 'user', text: 'hi' }],
  } as never)
  const s = await ai.settings()
  expect(s.uniworkModel).toBeUndefined()
  expect(s.uniworkModels).toBeUndefined()
  expect(s.uniworkEfforts).toBeUndefined()
})
```

`failure` đã có trong describe `UniWork AI on the web`. Đặt test `turned off` trong describe đó, cạnh test `office_capability_off`, để dùng `failure`. Hai test settings kia đặt trong `createWebAi with uniworkAi`, nơi đã có `uniworkPort`.

- [ ] **Step 2: Sửa kiểu và reader**

`packages/ai-provider/src/types.ts`, thêm sau `uniworkModel`:

```ts
  /** priced slugs the office frame may offer; absent or empty = the chip stays a single name. Derived, never saved */
  uniworkModels?: readonly string[] | undefined
  /** effort levels still enabled, in server order. Derived, never saved */
  uniworkEfforts?: readonly ('low' | 'medium' | 'high')[] | undefined
```

`web/modules/shared/ai/client.ts`: sửa dòng comment cloud thành `{ enabled, reason?, tools, credits, uniwork_model?, uniwork_models?, uniwork_efforts? }`.

Thêm vào `AiCloudStatus`:

```ts
  /** priced slugs in server order; [] when the field is missing or not an array */
  uniwork_models: string[]
  /** enabled efforts in server order; [] when the field is missing or not an array */
  uniwork_efforts: Array<'low' | 'medium' | 'high'>
```

Thêm hai hàm ngay trên `readCloudStatus`:

```ts
const UNIWORK_EFFORTS = ['low', 'medium', 'high'] as const
type UniworkEffortName = (typeof UNIWORK_EFFORTS)[number]

function readUniworkModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const slug = item.trim()
    if (slug) out.push(slug)
  }
  return out
}

function readUniworkEfforts(raw: unknown): UniworkEffortName[] {
  if (!Array.isArray(raw)) return []
  const out: UniworkEffortName[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const effort = item.trim()
    if (!(UNIWORK_EFFORTS as readonly string[]).includes(effort)) continue
    if (out.includes(effort as UniworkEffortName)) continue
    out.push(effort as UniworkEffortName)
  }
  return out
}
```

Trong object `readCloudStatus` trả về, thêm:

```ts
    uniwork_models: readUniworkModels(r.uniwork_models),
    uniwork_efforts: readUniworkEfforts(r.uniwork_efforts),
```

`AiCloudStatus` lúc này là kiểu của `r`, nên `r.uniwork_models` type được. Không thêm hai trường này vào `aiSettingsFileOf`.

- [ ] **Step 3: `settings()` copy mảng khi còn phần tử**

Trong `settings()` của `web-ai.ts`, sau dòng tính `uniworkModel`:

```ts
    const uniworkModels = uniworkOn ? (state.cloud?.uniwork_models ?? []) : []
    const uniworkEfforts = uniworkOn ? (state.cloud?.uniwork_efforts ?? []) : []
    return {
      ...base,
      provider: UNIWORK_PROVIDER_ID,
      gskToolsEnabled: opts.capabilities.imageGeneration === true,
      ...(uniworkModel ? { uniworkModel } : {}),
      ...(uniworkModels.length > 0 ? { uniworkModels } : {}),
      ...(uniworkEfforts.length > 0 ? { uniworkEfforts } : {}),
    }
```

- [ ] **Step 4: Chưa chạy vitest**

Không commit.

---

### Task 2: Tên ngắn, họ model, logo

**Files:**
- Modify: `packages/ui/src/provider-logos.tsx`
- Test: `packages/ui/tests/ai-model-picker-data.test.ts`

**Interfaces:**
- Consumes: không.
- Produces:
  - `uniworkModelShortName(slug: string): string`
  - `uniworkModelFamily(slug: string): { family: 'claude' | 'openai' | 'gemini' | 'deepseek' | 'letter' | 'uniai'; letter?: string }`
  - `ProviderLogo({ className?, slug? })`. Không có `slug`: markup cũ. Có `slug`: `data-family`, và `data-letter` khi họ là `letter`.

- [ ] **Step 1: Viết test thất bại**

Cuối `packages/ui/tests/ai-model-picker-data.test.ts`:

```ts
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ProviderLogo,
  uniworkModelFamily,
  uniworkModelShortName,
} from '../src/provider-logos'

describe('uniwork model short name and family', () => {
  it('keeps the last non-empty segment', () => {
    expect(uniworkModelShortName('openrouter/openai/gpt-6.2-sol')).toBe('gpt-6.2-sol')
    expect(uniworkModelShortName(' gpt-6.2-sol ')).toBe('gpt-6.2-sol')
    expect(uniworkModelShortName('///')).toBe('')
    expect(uniworkModelShortName('openrouter/groq')).toBe('groq')
  })

  it('maps a family after router tokens are dropped', () => {
    expect(uniworkModelFamily('openrouter/openai/gpt-6.2-sol')).toEqual({ family: 'openai' })
    expect(uniworkModelFamily('anthropic/claude-opus-5')).toEqual({ family: 'claude' })
    expect(uniworkModelFamily('google/gemini-2.5-pro')).toEqual({ family: 'gemini' })
    expect(uniworkModelFamily('deepseek/deepseek-chat')).toEqual({ family: 'deepseek' })
    expect(uniworkModelFamily('OpenRouter/GPT-6.2-sol')).toEqual({ family: 'openai' })
    expect(uniworkModelFamily('meta/llama-3')).toEqual({ family: 'letter', letter: 'M' })
    expect(uniworkModelFamily('openrouter/groq')).toEqual({ family: 'letter', letter: 'G' })
    expect(uniworkModelFamily('///')).toEqual({ family: 'uniai' })
    expect(uniworkModelFamily('')).toEqual({ family: 'uniai' })
  })

  it('marks the logo root only when a slug is passed', () => {
    const bare = renderToStaticMarkup(createElement(ProviderLogo))
    expect(bare).not.toContain('data-family')
    const branded = renderToStaticMarkup(
      createElement(ProviderLogo, { slug: 'openrouter/openai/gpt-6.2-sol' }),
    )
    expect(branded).toContain('data-family="openai"')
    const letter = renderToStaticMarkup(createElement(ProviderLogo, { slug: 'meta/llama-3' }))
    expect(letter).toContain('data-family="letter"')
    expect(letter).toContain('data-letter="M"')
  })
})
```

`createElement` đã được import trong file này.

- [ ] **Step 2: Viết hai hàm và logo**

Thay nội dung `packages/ui/src/provider-logos.tsx` bằng:

```tsx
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
```

File này là `.tsx` nên JSX dùng được. Không tải URL. Không export thêm từ `packages/ui/src/index.ts`.

- [ ] **Step 3: Chưa chạy vitest**

Không commit.

---

### Task 3: Bảng chữ của picker

**Files:**
- Modify: `packages/ui/src/strings-ai-model-picker.ts`
- Test: `packages/ui/tests/ai-model-picker-data.test.ts` (describe `strings`)

**Interfaces:**
- Consumes: không.
- Produces: `AiModelPickerStrings` có thêm `auto`, `effortLow`, `effortMedium`, `effortHigh`. `AI_MODEL_PICKER_STRINGS` đủ 21 ngôn ngữ đang có trong file.

- [ ] **Step 1: Sửa test bộ khóa**

Trong describe `strings`, đổi assert `Object.keys(s).sort()` thành:

```ts
      expect(Object.keys(s).sort(), lang).toEqual([
        'auto',
        'effortHigh',
        'effortLow',
        'effortMedium',
        'needModel',
        'title',
      ])
```

Thêm test:

```ts
  it('names Auto and the three efforts in every locale', () => {
    const extra = {
      zh: { auto: '自动', effortLow: '低', effortMedium: '中', effortHigh: '高' },
      en: { auto: 'Auto', effortLow: 'Low', effortMedium: 'Medium', effortHigh: 'High' },
      ja: { auto: '自動', effortLow: '低', effortMedium: '中', effortHigh: '高' },
      ko: { auto: '자동', effortLow: '낮음', effortMedium: '보통', effortHigh: '높음' },
      fr: { auto: 'Auto', effortLow: 'Faible', effortMedium: 'Moyen', effortHigh: 'Élevé' },
      de: { auto: 'Auto', effortLow: 'Niedrig', effortMedium: 'Mittel', effortHigh: 'Hoch' },
      es: { auto: 'Auto', effortLow: 'Bajo', effortMedium: 'Medio', effortHigh: 'Alto' },
      th: { auto: 'อัตโนมัติ', effortLow: 'ต่ำ', effortMedium: 'ปานกลาง', effortHigh: 'สูง' },
      id: { auto: 'Otomatis', effortLow: 'Rendah', effortMedium: 'Sedang', effortHigh: 'Tinggi' },
      ru: { auto: 'Авто', effortLow: 'Низкий', effortMedium: 'Средний', effortHigh: 'Высокий' },
      ar: { auto: 'تلقائي', effortLow: 'منخفض', effortMedium: 'متوسط', effortHigh: 'مرتفع' },
      pt: { auto: 'Auto', effortLow: 'Baixo', effortMedium: 'Médio', effortHigh: 'Alto' },
      it: { auto: 'Auto', effortLow: 'Basso', effortMedium: 'Medio', effortHigh: 'Alto' },
      pl: { auto: 'Auto', effortLow: 'Niski', effortMedium: 'Średni', effortHigh: 'Wysoki' },
      cs: { auto: 'Auto', effortLow: 'Nízká', effortMedium: 'Střední', effortHigh: 'Vysoká' },
      nl: { auto: 'Auto', effortLow: 'Laag', effortMedium: 'Gemiddeld', effortHigh: 'Hoog' },
      ms: { auto: 'Auto', effortLow: 'Rendah', effortMedium: 'Sederhana', effortHigh: 'Tinggi' },
      he: { auto: 'אוטומטי', effortLow: 'נמוך', effortMedium: 'בינוני', effortHigh: 'גבוה' },
      hi: { auto: 'स्वतः', effortLow: 'कम', effortMedium: 'मध्यम', effortHigh: 'उच्च' },
      'zh-TW': { auto: '自動', effortLow: '低', effortMedium: '中', effortHigh: '高' },
      vi: { auto: 'Tự động', effortLow: 'Thấp', effortMedium: 'Trung bình', effortHigh: 'Cao' },
    }
    for (const [lang, row] of Object.entries(extra)) {
      const strings = AI_MODEL_PICKER_STRINGS[lang as keyof typeof AI_MODEL_PICKER_STRINGS]
      expect(strings.auto, lang).toBe(row.auto)
      expect(strings.effortLow, lang).toBe(row.effortLow)
      expect(strings.effortMedium, lang).toBe(row.effortMedium)
      expect(strings.effortHigh, lang).toBe(row.effortHigh)
    }
  })
```

Giữ test `vi` / `en` của `needModel`. Không đổi `title` và `needModel`.

- [ ] **Step 2: Thêm bốn khóa vào interface và từng locale**

```ts
export interface AiModelPickerStrings {
  title: string
  needModel: string
  /** automatic row: "Tự động" / "Auto" */
  auto: string
  effortLow: string
  effortMedium: string
  effortHigh: string
}
```

Mỗi object trong `AI_MODEL_PICKER_STRINGS` nhận đúng bốn giá trị của test trên. `title` và `needModel` giữ nguyên.

- [ ] **Step 3: Chưa chạy vitest**

Không commit.

---

### Task 4: Menu trên chip

**Files:**
- Modify: `packages/ui/src/ai-model-picker.css`
- Modify: `packages/ui/src/AiModelPicker.tsx`
- Test: `packages/ui/tests/ai-model-picker-data.test.ts`

**Interfaces:**
- Consumes: `uniworkModelShortName`, `uniworkModelFamily` qua `ProviderLogo`, `AiSettings.uniworkModels`, `AiSettings.uniworkEfforts`, bốn khóa chuỗi.
- Produces: khi `uniworkModels` có slug, popover có hai nhóm `.ai-model-options` / `.ai-model-option`. Setter `window.uniworkTurnChoice.set` nhận `{ model: string; effort: 'low' | 'medium' | 'high' | null } | null`.

- [ ] **Step 1: Viết test thất bại**

Trong `afterEach` của `ai-model-picker-data.test.ts`, thêm:

```ts
  delete (window as unknown as { uniworkTurnChoice?: unknown }).uniworkTurnChoice
```

Thêm describe. Dùng `mount` sẵn có. `mount` nhận `AiSettings`, nên truyền object có hai mảng.

```ts
const SOL = 'openrouter/openai/gpt-6.2-sol'
const CLAUDE = 'anthropic/claude-opus-5'

function listed(): AiSettings {
  return {
    ...defaultAiSettings(),
    uniworkModel: SOL,
    uniworkModels: [SOL, CLAUDE],
    uniworkEfforts: ['low', 'high'],
  }
}

describe('the chip offers the priced models', () => {
  it('shows Auto with the short served name, then each short slug, and the enabled efforts', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const m = await mount(listed())
    expect(chipText()).toBe('Auto · gpt-6.2-sol')
    expect(host.querySelector('.ai-model-chip')!.getAttribute('aria-label')).toBe(
      'Model: Auto · gpt-6.2-sol, Low',
    )
    await m.open()
    const models = [...host.querySelectorAll('[data-uniwork-model]')].map((el) => ({
      slug: el.getAttribute('data-uniwork-model'),
      text: el.querySelector('.ai-model-item-text')!.textContent,
      checked: el.getAttribute('aria-checked'),
      family: el.querySelector('[data-family]')?.getAttribute('data-family'),
    }))
    expect(models).toEqual([
      { slug: '', text: 'Auto · gpt-6.2-sol', checked: 'true', family: 'openai' },
      { slug: SOL, text: 'gpt-6.2-sol', checked: 'false', family: 'openai' },
      { slug: CLAUDE, text: 'claude-opus-5', checked: 'false', family: 'claude' },
    ])
    expect(host.querySelector('.ai-model-chip [data-family]')?.getAttribute('data-family')).toBe(
      'openai',
    )
    const efforts = [...host.querySelectorAll('[data-uniwork-effort]')].map((el) => ({
      effort: el.getAttribute('data-uniwork-effort'),
      text: el.textContent,
      checked: el.getAttribute('aria-checked'),
    }))
    expect(efforts).toEqual([
      { effort: 'low', text: 'Low', checked: 'true' },
      { effort: 'high', text: 'High', checked: 'false' },
    ])
    expect(seen.at(-1)).toEqual({ model: '', effort: 'low' })
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(host.querySelector('.ai-model-current')).toBeNull()
  })

  it('sends the full slug for a chosen row and the short name on the chip', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const m = await mount(listed())
    await m.open()
    await act(async () => {
      host.querySelector<HTMLButtonElement>(`[data-uniwork-model="${CLAUDE}"]`)!.click()
    })
    expect(chipText()).toBe('claude-opus-5')
    expect(host.querySelector('.ai-model-pop')).not.toBeNull()
    expect(seen.at(-1)).toEqual({ model: CLAUDE, effort: 'low' })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-uniwork-effort="high"]')!.click()
    })
    expect(seen.at(-1)).toEqual({ model: CLAUDE, effort: 'high' })
    expect(host.querySelector('.ai-model-chip')!.getAttribute('aria-label')).toBe(
      'Model: claude-opus-5, High',
    )
  })

  it('returns to Auto when the chosen slug leaves the list, and to the default effort when the level leaves', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const m = await mount(listed())
    await m.open()
    await act(async () => {
      host.querySelector<HTMLButtonElement>(`[data-uniwork-model="${CLAUDE}"]`)!.click()
      host.querySelector<HTMLButtonElement>('[data-uniwork-effort="high"]')!.click()
    })
    m.setNext({
      ...defaultAiSettings(),
      uniworkModel: SOL,
      uniworkModels: [SOL],
      uniworkEfforts: ['medium'],
    })
    await m.emitChanged()
    expect(chipText()).toBe('Auto · gpt-6.2-sol')
    expect(seen.at(-1)).toEqual({ model: '', effort: 'medium' })
  })

  it('drops both menus and clears the choice when the model list is empty', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const m = await mount(listed())
    await m.open()
    m.setNext({ ...defaultAiSettings(), uniworkModel: 'claude-opus-5' })
    await m.emitChanged()
    expect(chipText()).toBe('claude-opus-5')
    expect(host.querySelector('[data-uniwork-model]')).toBeNull()
    expect(host.querySelector('[data-uniwork-effort]')).toBeNull()
    expect(host.querySelector('.ai-model-current .ai-model-item-text')!.textContent).toBe(
      'claude-opus-5',
    )
    expect(seen.at(-1)).toBeNull()
  })

  it('defaults the effort to medium when low is absent', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    await mount({
      ...defaultAiSettings(),
      uniworkModel: SOL,
      uniworkModels: [SOL],
      uniworkEfforts: ['high', 'medium'],
    })
    expect(seen.at(-1)).toEqual({ model: '', effort: 'medium' })
  })

  it('omits effort when the server sends models and no efforts', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const m = await mount({
      ...defaultAiSettings(),
      uniworkModel: '',
      uniworkModels: [SOL],
      uniworkEfforts: [],
    })
    expect(chipText()).toBe('Auto')
    await m.open()
    expect(host.querySelector('[data-uniwork-effort]')).toBeNull()
    expect(seen.at(-1)).toEqual({ model: '', effort: null })
  })

  it('uses only menu classes the picker stylesheet defines', async () => {
    const m = await mount(listed())
    await m.open()
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../src/ai-model-picker.css'),
      'utf8',
    )
    for (const el of host.querySelectorAll('.ai-model-picker, .ai-model-picker *, .ai-model-pop *')) {
      for (const cls of el.classList) {
        if (cls.startsWith('ai-model')) expect(css, cls).toContain(`.${cls}`)
      }
    }
  })

  it('clears the choice when the picker unmounts', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const local = document.createElement('div')
    document.body.append(local)
    const localRoot = createRoot(local)
    await act(async () => {
      localRoot.render(
        createElement(AiModelPicker, {
          bridge: { getSettings: async () => listed() },
          lang: 'en',
        }),
      )
    })
    await act(async () => {})
    await act(() => {
      localRoot.unmount()
    })
    local.remove()
    expect(seen.at(-1)).toBeNull()
  })
})
```

Test tiếng Việt: mount với `lang: 'vi'` bằng một render riêng, expect chip `Tự động · gpt-6.2-sol`. Thêm vào cùng describe:

```ts
  it('uses the Vietnamese Auto label', async () => {
    await act(async () => {
      root.render(
        createElement(AiModelPicker, {
          bridge: { getSettings: async () => listed() },
          lang: 'vi',
        }),
      )
    })
    await act(async () => {})
    expect(chipText()).toBe('Tự động · gpt-6.2-sol')
  })
```

`mount` đang luôn `lang: 'en'`. Test này render đè root. `afterEach` vẫn unmount root đó.

- [ ] **Step 2: CSS**

Trong `packages/ui/src/ai-model-picker.css`, sau `.ai-model-current`, thêm:

```css
.ai-model-options {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.ai-model-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 28px;
  padding: 5px 8px;
  border: 0;
  border-radius: var(--radius-6);
  background: none;
  color: var(--text);
  font: inherit;
  font-size: 12px;
  text-align: start;
  cursor: pointer;
}

.ai-model-option:hover,
.ai-model-option[aria-checked='true'] {
  background: var(--hover);
}

.ai-model-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
```

Trong `@media (pointer: coarse)`, thêm `.ai-model-option` vào danh sách cùng `.ai-model-chip` và `.ai-model-footer-action` với `min-height: 44px`.

- [ ] **Step 3: Menu trong `AiModelPicker.tsx`**

Import thêm `uniworkModelShortName` từ `./provider-logos`.

Thêm trên component:

```ts
type UniworkEffort = 'low' | 'medium' | 'high'

interface UniworkTurnChoice {
  model: string
  effort: UniworkEffort | null
}

function defaultUniworkEffort(efforts: readonly UniworkEffort[]): UniworkEffort | null {
  if (efforts.includes('low')) return 'low'
  if (efforts.includes('medium')) return 'medium'
  if (efforts.includes('high')) return 'high'
  return null
}

function effortText(
  strings: (typeof AI_MODEL_PICKER_STRINGS)['en'],
  effort: UniworkEffort,
): string {
  if (effort === 'low') return strings.effortLow
  if (effort === 'medium') return strings.effortMedium
  return strings.effortHigh
}

function publishTurnChoice(choice: UniworkTurnChoice | null): void {
  if (typeof window === 'undefined') return
  const bridge = (window as unknown as { uniworkTurnChoice?: { set?: (choice: UniworkTurnChoice | null) => void } })
    .uniworkTurnChoice
  try {
    bridge?.set?.(choice)
  } catch {
    // a throwing setter must not take the panel down
  }
}
```

Trong component, sau `if (!settings) return null`:

```ts
  const models = settings.uniworkModels ?? []
  const efforts = settings.uniworkEfforts ?? []
  const menu = models.length > 0
```

State, đặt cạnh các `useState` khác:

```ts
  const [pickedModel, setPickedModel] = useState('')
  const [pickedEffort, setPickedEffort] = useState<UniworkEffort | null>(null)
```

Giá trị đang hiện, tính sau khi đã có `settings` (đặt ngay sau `const menu`):

```ts
  const selectedModel = pickedModel !== '' && models.includes(pickedModel) ? pickedModel : ''
  const selectedEffort =
    pickedEffort && efforts.includes(pickedEffort) ? pickedEffort : defaultUniworkEffort(efforts)
  const autoShort = uniworkModelShortName(settings.uniworkModel ?? '')
  const autoLabel = autoShort ? `${strings.auto} · ${autoShort}` : strings.auto
  const chipText = !menu
    ? settings.uniworkModel?.trim() || UNIWORK_LABEL
    : selectedModel === ''
      ? autoLabel
      : uniworkModelShortName(selectedModel)
  const chipLabel =
    menu && selectedEffort
      ? `${strings.title}: ${chipText}, ${effortText(strings, selectedEffort)}`
      : `${strings.title}: ${chipText}`
  const logoSlug = selectedModel === '' ? (settings.uniworkModel ?? '') : selectedModel
```

Hai effect, cạnh effect `refresh`:

```ts
  useEffect(() => {
    if (!menu) {
      publishTurnChoice(null)
      return
    }
    publishTurnChoice({
      model: selectedModel,
      effort: efforts.length > 0 ? selectedEffort : null,
    })
  }, [menu, selectedModel, selectedEffort, efforts.length])

  useEffect(() => () => publishTurnChoice(null), [])
```

Chip: khi `menu`, `<ProviderLogo slug={logoSlug} />`. Khi không menu, `<ProviderLogo />` như cũ. `chipText` và `chipLabel` thay cho biến cũ cùng tên. Không đặt `aria-haspopup`.

Trong popover, khi `menu`, thay khối `.ai-model-current` bằng:

```tsx
          <div className="ai-model-options" role="radiogroup" aria-label={strings.title}>
            <button
              type="button"
              className="ai-model-option"
              role="radio"
              aria-checked={selectedModel === ''}
              data-uniwork-model=""
              onClick={() => setPickedModel('')}
            >
              <ProviderLogo slug={settings.uniworkModel ?? ''} />
              <span className="ai-model-item-text">{autoLabel}</span>
            </button>
            {models.map((slug, index) => (
              <button
                key={`${slug}:${index}`}
                type="button"
                className="ai-model-option"
                role="radio"
                aria-checked={selectedModel === slug}
                data-uniwork-model={slug}
                onClick={() => setPickedModel(slug)}
              >
                <ProviderLogo slug={slug} />
                <span className="ai-model-item-text">{uniworkModelShortName(slug)}</span>
              </button>
            ))}
          </div>
          {efforts.length > 0 && selectedEffort && (
            <div
              className="ai-model-options"
              role="radiogroup"
              aria-label={effortText(strings, selectedEffort)}
            >
              {efforts.map((level) => (
                <button
                  key={level}
                  type="button"
                  className="ai-model-option"
                  role="radio"
                  aria-checked={selectedEffort === level}
                  data-uniwork-effort={level}
                  onClick={() => setPickedEffort(level)}
                >
                  <span className="ai-model-item-text">{effortText(strings, level)}</span>
                </button>
              ))}
            </div>
          )}
```

Giữ credit (`.ai-model-item-sub` và `.ai-model-sr-only`) và `.ai-model-footer` phía dưới hai nhóm. Khi `menu` là false, giữ nguyên khối `.ai-model-current` hiện tại, credit nằm trong đó như cũ.

Click một dòng không gọi `setOpen(false)`.

- [ ] **Step 4: Chưa chạy vitest**

Không commit.

---

### Task 5: Gắn model và effort vào lượt chat

**Files:**
- Modify: `web/modules/shared/ai/web-ai.ts`
- Test: `web/modules/shared/ai/ai.test.ts`

**Interfaces:**
- Consumes: `AiCloudStatus.uniwork_models`, `AiCloudStatus.uniwork_efforts`, lựa chọn `{ model: string; effort: 'low' | 'medium' | 'high' | null } | null`.
- Produces:
  - `export function defaultUniworkEffort(efforts: readonly ('low' | 'medium' | 'high')[]): 'low' | 'medium' | 'high' | null`
  - `export function applyUniworkTurnChoice(body: string, catalog: { models: readonly string[]; efforts: readonly ('low' | 'medium' | 'high')[] }, choice: { model: string; effort: 'low' | 'medium' | 'high' | null } | null): string`
  - `window.uniworkTurnChoice.set`, gắn trong `createWebAi` cùng lúc `installCloudStatusBridge()`.
  - `uniworkChat` gửi body đã qua `applyUniworkTurnChoice`. `uniworkWrite` giữ nguyên body.

- [ ] **Step 1: Viết test thất bại**

Thêm `applyUniworkTurnChoice` và `defaultUniworkEffort` vào import từ `./web-ai`.

```ts
describe('applyUniworkTurnChoice', () => {
  const catalog = {
    models: ['openrouter/openai/gpt-6.2-sol', 'anthropic/claude-opus-5'],
    efforts: ['low', 'high'] as const,
  }
  const body = JSON.stringify({
    messages: [{ role: 'user', content: 'hi' }],
    stream: true,
    module: 'docx',
  })

  it('leaves the body alone when no priced model is offered', () => {
    expect(applyUniworkTurnChoice(body, { models: [], efforts: [] }, null)).toBe(body)
    expect(applyUniworkTurnChoice('not-json', catalog, null)).toBe('not-json')
    expect(applyUniworkTurnChoice('[]', catalog, null)).toBe('[]')
  })

  it('sends an empty model and the default effort before the picker chooses', () => {
    expect(JSON.parse(applyUniworkTurnChoice(body, catalog, null))).toMatchObject({
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      module: 'docx',
      model: '',
      effort: 'low',
    })
  })

  it('sends the full slug and the chosen effort, never the short name', () => {
    expect(
      JSON.parse(
        applyUniworkTurnChoice(body, catalog, {
          model: 'anthropic/claude-opus-5',
          effort: 'high',
        }),
      ),
    ).toMatchObject({ model: 'anthropic/claude-opus-5', effort: 'high' })
  })

  it('falls back to Auto and to medium when the stored choice has left the lists', () => {
    expect(
      JSON.parse(
        applyUniworkTurnChoice(
          body,
          { models: ['openrouter/openai/gpt-6.2-sol'], efforts: ['medium', 'high'] },
          { model: 'anthropic/claude-opus-5', effort: 'low' },
        ),
      ),
    ).toMatchObject({ model: '', effort: 'medium' })
    expect(defaultUniworkEffort(['high'])).toBe('high')
    expect(defaultUniworkEffort([])).toBeNull()
  })

  it('omits effort when the effort list is empty and still sends model', () => {
    const parsed = JSON.parse(
      applyUniworkTurnChoice(body, { models: catalog.models, efforts: [] }, {
        model: '',
        effort: null,
      }),
    ) as Record<string, unknown>
    expect(parsed.model).toBe('')
    expect(parsed).not.toHaveProperty('effort')
  })
})
```

Test đi qua `createWebAi`, trong describe `createWebAi with uniworkAi`:

```ts
it('a chat turn posts the chosen full slug and effort, and a writer turn does not', async () => {
  const priced = {
    ...CLOUD,
    uniwork_model: 'openrouter/openai/gpt-6.2-sol',
    uniwork_models: ['openrouter/openai/gpt-6.2-sol', 'anthropic/claude-opus-5'],
    uniwork_efforts: ['low', 'high'],
  }
  const { calls, fetch } = recorder((c) =>
    c.url.endsWith('/uniwork/write') || c.url.endsWith('/uniwork/chat/completions')
      ? uniworkOk()
      : jsonResponse(200, priced),
  )
  const ai = createWebAi({
    port: uniworkPort({ uniworkAi: true }),
    capabilities: { ai: true, uniworkAi: true },
    fetch,
    origin: ORIGIN,
  })
  expect(await ai.active()).toBe(true)
  await ai.state(true)
  const setter = (window as unknown as {
    uniworkTurnChoice: { set: (choice: { model: string; effort: 'low' | 'high' | null }) => void }
  }).uniworkTurnChoice
  expect(typeof setter.set).toBe('function')
  setter.set({ model: 'anthropic/claude-opus-5', effort: 'high' })
  await ai.streams.aiStream({
    requestId: 'pick-1',
    sessionId: 'sess-pick',
    settings: await ai.settings(),
    system: '',
    messages: [{ role: 'user', text: 'hi' }],
  } as never)
  const chat = calls.find((c) => c.url.endsWith('/uniwork/chat/completions'))
  expect(JSON.parse(String(chat!.init.body))).toMatchObject({
    model: 'anthropic/claude-opus-5',
    effort: 'high',
  })
  uniworkConversations.update('sess-write', { runId: 'run-w' })
  await ai.streams.aiStream({
    requestId: 'write-1',
    sessionId: 'sess-write',
    purpose: 'one-shot',
    writer: { kind: 'docs.write_document', input: { plan: 'intro' } },
    settings: await ai.settings(),
    system: '',
    messages: [{ role: 'user', text: 'hi' }],
  } as never)
  const write = calls.find((c) => c.url.endsWith('/uniwork/write'))
  const written = JSON.parse(String(write!.init.body)) as Record<string, unknown>
  expect(written.kind).toBe('docs.write_document')
  expect(written).not.toHaveProperty('model')
  expect(written).not.toHaveProperty('effort')
})
```

`afterEach` của file đã xóa `uniworkCloudStatus`. Thêm cùng chỗ:

```ts
  delete (window as unknown as { uniworkTurnChoice?: unknown }).uniworkTurnChoice
```

Giữ test `a provider or model pick from the renderer changes nothing`. Không sửa `setAiSettings`.

- [ ] **Step 2: Hàm thuần và setter**

Trong `web-ai.ts`, export:

```ts
export type UniworkEffortName = 'low' | 'medium' | 'high'

export interface UniworkTurnChoice {
  model: string
  effort: UniworkEffortName | null
}

export function defaultUniworkEffort(
  efforts: readonly UniworkEffortName[],
): UniworkEffortName | null {
  if (efforts.includes('low')) return 'low'
  if (efforts.includes('medium')) return 'medium'
  if (efforts.includes('high')) return 'high'
  return null
}

export function applyUniworkTurnChoice(
  body: string,
  catalog: { models: readonly string[]; efforts: readonly UniworkEffortName[] },
  choice: UniworkTurnChoice | null,
): string {
  if (catalog.models.length === 0) return body
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return body
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return body
  const model =
    choice && (choice.model === '' || catalog.models.includes(choice.model)) ? choice.model : ''
  const next: Record<string, unknown> = { ...(parsed as Record<string, unknown>), model }
  const effort =
    choice && choice.effort && catalog.efforts.includes(choice.effort)
      ? choice.effort
      : defaultUniworkEffort(catalog.efforts)
  if (effort) next.effort = effort
  else delete next.effort
  return JSON.stringify(next)
}
```

Trong `createWebAi`, cạnh các `let` của session:

```ts
  let turnChoice: UniworkTurnChoice | null = null
```

Trong `installCloudStatusBridge`, hoặc một hàm gọi ngay sau nó tại dòng `installCloudStatusBridge()`:

```ts
  function installTurnChoiceBridge(): void {
    ;(window as unknown as { uniworkTurnChoice?: { set: (choice: UniworkTurnChoice | null) => void } }).uniworkTurnChoice =
      {
        set(choice) {
          turnChoice = choice
        },
      }
  }
```

Gọi `installTurnChoiceBridge()` ngay sau `installCloudStatusBridge()`.

Wrapper chat:

```ts
      uniworkChat: (request) => {
        if (!clientRef) return Promise.reject(new AiWebError({ code: 'unknown', status: 0 }))
        const body = applyUniworkTurnChoice(
          request.body,
          {
            models: state.cloud?.uniwork_models ?? [],
            efforts: state.cloud?.uniwork_efforts ?? [],
          },
          turnChoice,
        )
        return clientRef.uniworkChat({ ...request, body })
      },
```

`uniworkWrite` giữ nguyên: truyền `body` thẳng vào `clientRef.uniworkWrite`.

- [ ] **Step 3: Chưa chạy vitest**

Không commit.

---

### Task 6: Chạy đúng hai nhóm test một lần

**Files:** không sửa, trừ khi một lệnh đỏ vì lệch spec. Sửa đúng chỗ đỏ rồi chạy lại đúng lệnh đó, không chạy full suite.

- [ ] **Step 1: Picker**

Run:

```bash
pnpm exec vitest run --root packages/ui packages/ui/tests/ai-model-picker-data.test.ts packages/ui/tests/ai-model-picker-s7.test.ts packages/ui/tests/ai-model-picker-uniwork.test.ts packages/ui/tests/ai-model-picker-zoom.test.ts
```

Expected: PASS. Các test cũ của chip một tên, credit, chân cloud, zoom và Send vẫn xanh.

- [ ] **Step 2: Client cloud và chat**

Run:

```bash
pnpm exec vitest run --root web/modules web/modules/shared/ai/ai.test.ts
```

Expected: PASS. `setAiSettings` vẫn không lưu lựa chọn. Route viết không có `model` và `effort`.

- [ ] **Step 3: Không commit**

Dừng khi hai lệnh xanh. Không push.
