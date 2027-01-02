/** @vitest-environment jsdom */
// The chip shows the data its host hands over: the model UniWork AI serves (`uniworkModel`), read
// again when the settings change, and "Auto" while the host knows none (UNI-2309: UniWork AI
// is the one provider, so there is no list to show).
// (A .ts file: this package's vitest include only matches tests/**/*.test.ts.)
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultAiSettings, setUniworkAiAvailable, type AiSettings } from '@genoffice/ai-provider'
import { AiModelPicker, type AiModelPickerBridge } from '../src/AiModelPicker'
import { ProviderLogo, uniworkModelFamily, uniworkModelShortName } from '../src/provider-logos'
import { AI_MODEL_PICKER_STRINGS } from '../src/strings-ai-model-picker'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  setUniworkAiAvailable(true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setUniworkAiAvailable(false)
  vi.unstubAllGlobals()
  delete (window as unknown as { uniworkTurnChoice?: unknown }).uniworkTurnChoice
})

function uniwork(uniworkModel?: string): AiSettings {
  return { ...defaultAiSettings(), uniworkModel }
}

async function mount(first: AiSettings) {
  let current = first
  const handlers = new Set<() => void>()
  const bridge: AiModelPickerBridge = {
    getSettings: async () => current,
    onSettingsChanged: (handler) => {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
  }
  await act(async () => {
    root.render(createElement(AiModelPicker, { bridge, lang: 'en' }))
  })
  await act(async () => {})
  return {
    setNext: (next: AiSettings) => {
      current = next
    },
    emitChanged: async () => {
      await act(async () => {
        for (const h of handlers) h()
      })
      await act(async () => {})
    },
    open: async () => {
      await act(async () => {
        host.querySelector<HTMLButtonElement>('.ai-model-chip')!.click()
      })
      await act(async () => {})
    },
  }
}

const chipText = () => host.querySelector('.ai-model-chip-text')!.textContent
const chip = () => host.querySelector('.ai-model-chip')!
const chipMark = () => chip().querySelector('.gs-provider-logo')!
const auto = AI_MODEL_PICKER_STRINGS.en.auto

describe('the chip reads the host data', () => {
  it('reads "Auto" and names the served model in the chip’s name and the popover', async () => {
    const m = await mount(uniwork('claude-opus-5'))
    expect(chipText()).toBe(auto)
    expect(chip().getAttribute('aria-label')).toBe(
      `${AI_MODEL_PICKER_STRINGS.en.title}: ${auto} · claude-opus-5`,
    )
    await m.open()
    expect(host.querySelector('.ai-model-current .ai-model-item-text')!.textContent).toBe(
      `${auto} · claude-opus-5`,
    )
  })

  it('draws Mind’s mark for Auto, whoever serves it, as the web does', async () => {
    const m = await mount(uniwork('openai/gpt-6.1-sol'))
    expect(chipText()).toBe(auto)
    expect(chipMark().getAttribute('data-family')).toBeNull()
    await m.open()
    const current = host.querySelector('.ai-model-current')!
    expect(current.querySelector('.ai-model-item-text')!.textContent).toBe(`${auto} · gpt-6.1-sol`)
    expect(current.querySelector('.gs-provider-logo')!.getAttribute('data-family')).toBeNull()
  })

  it('names a picked routed model as the web does, under its maker’s mark (UNI-3062)', async () => {
    const m = await mount({ ...uniwork(''), uniworkModels: ['openai/gpt-6.1-sol'] })
    await m.open()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-uniwork-model="openai/gpt-6.1-sol"]')!.click()
    })
    expect(chipText()).toBe('gpt-6.1-sol')
    expect(chipMark().getAttribute('data-family')).toBe('openai')
  })

  it.each([undefined, ''])('reads "Auto" when the model is %j (older server)', async (model) => {
    await mount(uniwork(model))
    expect(chipText()).toBe(AI_MODEL_PICKER_STRINGS.en.auto)
  })

  it('follows a model that arrives with a later read', async () => {
    const m = await mount(uniwork(''))
    expect(chipText()).toBe(AI_MODEL_PICKER_STRINGS.en.auto)
    m.setNext(uniwork('claude-opus-5'))
    await m.emitChanged()
    expect(chipText()).toBe(auto)
    expect(chip().getAttribute('aria-label')).toContain('claude-opus-5')
  })

  it('a legacy settings file naming another provider still reads Auto', async () => {
    await mount({ ...defaultAiSettings(), provider: 'anthropic' })
    expect(chipText()).toBe(AI_MODEL_PICKER_STRINGS.en.auto)
  })

  it('uses only classes the picker stylesheet already defines', async () => {
    const m = await mount(uniwork('claude-opus-5'))
    await m.open()
    // resolved from this file, so it works from the repo root (--root packages/ui) and the package
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../src/ai-model-picker.css'),
      'utf8',
    )
    for (const el of host.querySelectorAll(
      '.ai-model-picker, .ai-model-picker *, .ai-model-pop *',
    )) {
      for (const cls of el.classList)
        if (cls.startsWith('ai-model')) expect(css).toContain(`.${cls}`)
    }
  })
})

describe('strings', () => {
  it('vi and en say Mind is not on, never to pick a model or add a key', () => {
    expect(AI_MODEL_PICKER_STRINGS.vi.needModel).toBe(
      'Mind chưa bật cho định dạng hoặc tổ chức này',
    )
    expect(AI_MODEL_PICKER_STRINGS.en.needModel).toBe(
      'Mind isn’t on for this format or organization',
    )
  })

  it('every locale has a title and the hint, and only those', () => {
    for (const [lang, s] of Object.entries(AI_MODEL_PICKER_STRINGS)) {
      expect(Object.keys(s).sort(), lang).toEqual([
        'auto',
        'effort',
        'effortHigh',
        'effortLow',
        'effortMedium',
        'needModel',
        'title',
      ])
      expect(s.title.trim(), lang).not.toBe('')
      expect(s.needModel, lang).toContain('Mind')
    }
  })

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
})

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

  it('draws the same family marks Ask UNI uses', () => {
    const claude = renderToStaticMarkup(
      createElement(ProviderLogo, { slug: 'anthropic/claude-sonnet-5.5' }),
    )
    expect(claude).toContain('m4.7144 15.9555')
    expect(claude).toContain('fill="#D97757"')
    const openai = renderToStaticMarkup(createElement(ProviderLogo, { slug: 'openai/gpt-6.2-sol' }))
    expect(openai).toContain('M22.2819 9.8211')
    expect(openai).toContain('fill="currentColor"')
    const gemini = renderToStaticMarkup(
      createElement(ProviderLogo, { slug: 'google/gemini-2.5-pro' }),
    )
    expect(gemini).toContain('M11.04 19.32')
    const deepseek = renderToStaticMarkup(
      createElement(ProviderLogo, { slug: 'deepseek/deepseek-v4-flash' }),
    )
    expect(deepseek).toContain('M23.748 4.651')
  })
})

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
    expect(seen[0]).toEqual({ model: '', effort: 'low' })
    expect(chipText()).toBe('Auto')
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
      { slug: '', text: 'Auto · gpt-6.2-sol', checked: 'true', family: undefined },
      { slug: SOL, text: 'gpt-6.2-sol', checked: 'false', family: 'openai' },
      { slug: CLAUDE, text: 'claude-opus-5', checked: 'false', family: 'claude' },
    ])
    // Auto is Mind's: its mark, whoever serves it
    expect(host.querySelector('.ai-model-chip [data-family]')).toBeNull()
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
    expect(chipText()).toBe('Auto')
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
    expect(chipText()).toBe('Auto')
    expect(chip().getAttribute('aria-label')).toContain('claude-opus-5')
    expect(host.querySelector('[data-uniwork-model]')).toBeNull()
    expect(host.querySelector('[data-uniwork-effort]')).toBeNull()
    expect(host.querySelector('.ai-model-current .ai-model-item-text')!.textContent).toBe(
      'Auto · claude-opus-5',
    )
    expect(seen.at(-1)).toBeNull()
  })

  it('defaults the effort to medium while medium is still offered', async () => {
    const seen: unknown[] = []
    ;(window as unknown as { uniworkTurnChoice: { set: (v: unknown) => void } }).uniworkTurnChoice =
      { set: (v) => seen.push(v) }
    const m = await mount({
      ...defaultAiSettings(),
      uniworkModel: SOL,
      uniworkModels: [SOL, CLAUDE],
      uniworkEfforts: ['low', 'medium', 'high'],
    })
    expect(seen[0]).toEqual({ model: '', effort: 'medium' })
    await m.open()
    const flyout = host.querySelector('.ai-model-effort')
    expect(flyout?.getAttribute('aria-label')).toBe('Effort')
    expect(
      flyout?.querySelector('[data-uniwork-effort="medium"]')?.getAttribute('aria-checked'),
    ).toBe('true')
    expect(host.querySelectorAll('.ai-model-effort')).toHaveLength(1)
    await act(async () => {
      host.querySelector<HTMLButtonElement>(`[data-uniwork-model="${CLAUDE}"]`)!.click()
    })
    expect(
      host
        .querySelector('.ai-model-effort')
        ?.closest('.ai-model-option-wrap')
        ?.querySelector('[data-uniwork-model]')
        ?.getAttribute('data-uniwork-model'),
    ).toBe(CLAUDE)
    expect(seen.at(-1)).toEqual({ model: CLAUDE, effort: 'medium' })
    expect(host.querySelector('.ai-model-effort')?.classList.contains('is-right')).toBe(true)
  })

  it('opens the effort list to the left when that side has room', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1024)
    const m = await mount({
      ...defaultAiSettings(),
      uniworkModel: SOL,
      uniworkModels: [SOL],
      uniworkEfforts: ['medium'],
    })
    const chip = host.querySelector<HTMLButtonElement>('.ai-model-chip')!
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue({
      x: 700,
      y: 600,
      top: 600,
      left: 700,
      right: 820,
      bottom: 624,
      width: 120,
      height: 24,
      toJSON: () => ({}),
    })
    await m.open()
    expect(host.querySelector('.ai-model-effort')?.classList.contains('is-right')).toBe(false)
  })

  it('puts the effort list inside the menu where neither side of it has room', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
    const m = await mount({
      ...defaultAiSettings(),
      uniworkModel: SOL,
      uniworkModels: [SOL],
      uniworkEfforts: ['medium'],
    })
    const chip = host.querySelector<HTMLButtonElement>('.ai-model-chip')!
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue(new DOMRect(240, 600, 96, 24))
    await m.open()
    expect(host.querySelector('.ai-model-effort')?.classList.contains('is-below')).toBe(true)
  })

  it('moves no model under the pointer where the list stands inside the menu', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
    const m = await mount({
      ...defaultAiSettings(),
      uniworkModel: SOL,
      uniworkModels: [SOL, CLAUDE],
      uniworkEfforts: ['medium'],
    })
    const chip = host.querySelector<HTMLButtonElement>('.ai-model-chip')!
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue(new DOMRect(240, 600, 96, 24))
    await m.open()
    const under = (): string | null | undefined =>
      host
        .querySelector('.ai-model-effort')
        ?.closest('.ai-model-option-wrap')
        ?.querySelector('[data-uniwork-model]')
        ?.getAttribute('data-uniwork-model')
    const other = host.querySelector(`[data-uniwork-model="${CLAUDE}"]`)!
    const before = under()

    await act(async () => {
      other
        .closest('.ai-model-option-wrap')!
        .dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    expect(under()).toBe(before)

    await act(async () => (other as HTMLButtonElement).click())
    expect(under()).toBe(CLAUDE)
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
    for (const el of host.querySelectorAll(
      '.ai-model-picker, .ai-model-picker *, .ai-model-pop *',
    )) {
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
    expect(chipText()).toBe('Tự động')
  })
})
