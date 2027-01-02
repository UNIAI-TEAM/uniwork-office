import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Lang } from '@genoffice/i18n'
import { uniworkAiAvailable, type AiSettings } from '@genoffice/ai-provider/browser'
import { setAiModelNeedHint } from './ai-model-need'
import { ProviderLogo, uniworkModelShortName } from './provider-logos'
import { useDismissablePopover } from './popover-dismiss'
import { AI_MODEL_PICKER_STRINGS } from './strings-ai-model-picker'
import { aiUniworkStrings, aiUniworkText } from './strings-ai-uniwork'

export type AiModelPickerCloudState =
  | 'ready'
  | 'not-entitled'
  | 'subscription-inactive'
  | 'credits-exhausted'
  | 'unavailable'
  | 'signed-out'

export interface AiModelPickerCloudCredits {
  readonly remaining: number | null
  readonly limit: number | null
  readonly periodEnd?: string | null | undefined
  readonly periodEndsAt?: string | null | undefined
}

export interface AiModelPickerCloudStatus {
  readonly state: AiModelPickerCloudState
  readonly signedIn?: boolean | undefined
  readonly enabled?: boolean | undefined
  readonly hasCompletedRead?: boolean | undefined
  readonly cloudUnavailable?: boolean | undefined
  readonly reason?: string | null | undefined
  readonly credits?: AiModelPickerCloudCredits | null | undefined
}

/** Each app's preload exposes these under its own namespace; the panel adapts them. */
export interface AiModelPickerBridge {
  /** the AI settings; the chip reads the model UniWork AI serves (`uniworkModel`) */
  readonly getSettings: () => Promise<AiSettings>
  /** fires after any renderer (this one, another tab, the shell) saved ai-settings.json */
  readonly onSettingsChanged?: ((handler: () => void) => () => void) | undefined
  /** shell: switch to Home and open Settings › Account (the footer's "Details"); absent on a web frame */
  readonly openModelSettings?: (() => Promise<void> | void) | undefined
  /** shell: switch to Home and open Settings › Account */
  readonly openAccountSettings?: (() => Promise<void> | void) | undefined
  /** shell: trigger or open UniWork sign-in */
  readonly signIn?: (() => Promise<void> | void) | undefined
  /** read current UniWork cloud status (falls back to window.uniworkCloudStatus.get) */
  readonly getCloudStatus?:
    (() => Promise<AiModelPickerCloudStatus | null> | AiModelPickerCloudStatus | null) | undefined
  /** alias for getCloudStatus */
  readonly cloudStatus?:
    | (() => Promise<AiModelPickerCloudStatus | null> | AiModelPickerCloudStatus | null)
    | AiModelPickerCloudStatus
    | null
    | undefined
  /** subscribe to UniWork cloud status updates (falls back to window.uniworkCloudStatus.onChange) */
  readonly onCloudStatusChanged?:
    ((handler: (status: AiModelPickerCloudStatus | null) => void) => () => void) | undefined
}

interface WindowCloudStatusBridge {
  readonly get?: () => Promise<AiModelPickerCloudStatus | null> | AiModelPickerCloudStatus | null
  readonly onChange?: (cb: (status: AiModelPickerCloudStatus | null) => void) => () => void
  readonly onChanged?: (cb: (status: AiModelPickerCloudStatus | null) => void) => () => void
  readonly openAccountSettings?: () => Promise<void> | void
  readonly signIn?: () => Promise<void> | void
}

function getWindowCloudStatusBridge(): WindowCloudStatusBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { uniworkCloudStatus?: WindowCloudStatusBridge }).uniworkCloudStatus
}

type CloudStringKey =
  | 'cloudStateNotEntitled'
  | 'cloudStateInactive'
  | 'cloudStateExhausted'
  | 'cloudStateUnavailable'
  | 'cloudCreditsLeft'
  | 'cloudCreditsUnlimited'
  | 'acctSignIn'

function pickerCloudText(
  lang: Lang,
  key: CloudStringKey,
  params?: Record<string, string | number>,
): string {
  const template = (aiUniworkStrings[lang] ?? aiUniworkStrings.en)[key]
  if (!params) return template
  return template.replace(/\{([a-zA-Z0-9]+)\}/g, (match, token: string) =>
    token in params ? String(params[token]) : match,
  )
}

/** credits grouped by the UI language (vi 380.000, en 380,000); a runtime without that locale prints plain digits */
function formatCreditCount(lang: Lang, value: number): string {
  try {
    return new Intl.NumberFormat(lang).format(value)
  } catch {
    return String(value)
  }
}

type UniworkEffort = 'low' | 'medium' | 'high'

/** what a turn is asked with: '' = the organization's policy picks the model */
export interface AiModelChoice {
  model: string
  effort: UniworkEffort | null
}

function defaultUniworkEffort(efforts: readonly UniworkEffort[]): UniworkEffort | null {
  if (efforts.includes('medium')) return 'medium'
  if (efforts.includes('low')) return 'low'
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

function publishTurnChoice(choice: AiModelChoice | null): void {
  if (typeof window === 'undefined') return
  const bridge = (
    window as unknown as {
      uniworkTurnChoice?: { set?: (choice: AiModelChoice | null) => void }
    }
  ).uniworkTurnChoice
  try {
    bridge?.set?.(choice)
  } catch {
    // a throwing setter must not take the panel down
  }
}

function restoreChipFocusUnlessMoved(
  chip: HTMLButtonElement | null,
  pop: HTMLDivElement | null,
): void {
  if (!chip || typeof document === 'undefined') return
  const active = document.activeElement
  const stayedInPicker =
    !active ||
    active === document.body ||
    active === document.documentElement ||
    chip.contains(active) ||
    Boolean(pop?.contains(active))
  if (stayedInPicker) {
    chip.focus()
  }
}

/**
 * The composer's model picker. AI runs on UniWork AI only: the chip reads "Auto" or the model
 * picked from the organization's list, and the popover shows the served model, the organization's
 * credits and, when it cannot answer, the cloud state with its one way out (sign in, or the account
 * settings).
 */
export function AiModelPicker({
  bridge,
  lang,
  gatesSend = true,
  initial,
  onChoice,
}: {
  readonly bridge: AiModelPickerBridge
  readonly lang: Lang
  /**
   * false: the chip never publishes the need hint, so Send, the queue and every other send entry
   * stay open while UniWork AI is not offered (Sheets answers then with its fixed planner)
   */
  readonly gatesSend?: boolean
  /** what stands picked as the chip is drawn, where the host keeps it while the chip is away */
  readonly initial?: AiModelChoice | undefined
  /** hears what a turn would be asked with, each time that changes; not when the chip goes */
  readonly onChoice?: ((choice: AiModelChoice) => void) | undefined
}): React.JSX.Element | null {
  const strings = AI_MODEL_PICKER_STRINGS[lang] ?? AI_MODEL_PICKER_STRINGS.en
  const [settings, setSettings] = useState<AiSettings | null>(null)
  const [cloudStatus, setCloudStatus] = useState<AiModelPickerCloudStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [popStyle, setPopStyle] = useState<React.CSSProperties>({})
  const [pickedModel, setPickedModel] = useState(initial?.model ?? '')
  const [pickedEffort, setPickedEffort] = useState<UniworkEffort | null>(initial?.effort ?? null)
  const onChoiceRef = useRef(onChoice)
  onChoiceRef.current = onChoice
  const [flyoutModel, setFlyoutModel] = useState<string | null>(null)
  /** where the effort list stands: beside the menu, or under its model where neither side has room */
  const [effortSide, setEffortSide] = useState<'left' | 'right' | 'below'>('left')
  const chipRef = useRef<HTMLButtonElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)
  const bridgeRef = useRef(bridge)
  bridgeRef.current = bridge

  const baseId = useId()
  const popId = `${baseId}-pop`

  // mount, window focus and settings changes re-read the settings (the served model) and the cloud
  // status; opening the popover does not (the status has its own change feed). Tests render panels
  // without a preload bridge: a throwing getter must not take the panel down
  const refresh = useCallback(() => {
    const b = bridgeRef.current
    Promise.resolve()
      .then(() => b.getSettings())
      .then(setSettings, () => {})
    const winCloud = getWindowCloudStatusBridge()
    const rawCloud = b.getCloudStatus ?? b.cloudStatus ?? winCloud?.get
    if (typeof rawCloud === 'function') {
      Promise.resolve()
        .then(() => rawCloud())
        .then(
          (next) => setCloudStatus(next ?? null),
          () => {},
        )
    } else if (rawCloud !== undefined) {
      setCloudStatus(rawCloud)
    }
  }, [])

  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    const b = bridgeRef.current
    let offSettings: (() => void) | undefined
    try {
      offSettings = b.onSettingsChanged?.(refresh)
    } catch {
      offSettings = undefined
    }
    let offCloud: (() => void) | undefined
    const winCloud = getWindowCloudStatusBridge()
    const sub = b.onCloudStatusChanged ?? winCloud?.onChange ?? winCloud?.onChanged
    try {
      offCloud = sub?.((next) => setCloudStatus(next ?? null))
    } catch {
      offCloud = undefined
    }
    return () => {
      window.removeEventListener('focus', refresh)
      offSettings?.()
      offCloud?.()
    }
  }, [refresh])

  const models = settings?.uniworkModels ?? []
  const efforts = settings?.uniworkEfforts ?? []
  const menu = models.length > 0
  const selectedModel = pickedModel !== '' && models.includes(pickedModel) ? pickedModel : ''
  const selectedEffort =
    pickedEffort && efforts.includes(pickedEffort) ? pickedEffort : defaultUniworkEffort(efforts)
  const effortFlyout = flyoutModel ?? selectedModel

  useEffect(() => {
    if (!settings) return
    const choice = menu
      ? { model: selectedModel, effort: efforts.length > 0 ? selectedEffort : null }
      : null
    publishTurnChoice(choice)
    onChoiceRef.current?.(choice ?? { model: '', effort: null })
  }, [settings, menu, selectedModel, selectedEffort, efforts.length])

  useEffect(() => () => publishTurnChoice(null), [])

  const close = useCallback(() => setOpen(false), [])
  useDismissablePopover(open, close, {
    inside: () => [chipRef.current, popRef.current],
  })

  // UniWork AI cannot answer while the host does not offer it (no organization, the capability or
  // the format off): the composer's send stays off and the hint says so, with the account settings
  // as the way out. Once a cloud read has completed in any state but ready (signed out, not
  // entitled, inactive, out of credits, unavailable) the composer note names the reason and keeps
  // Send off, so the hint stays away rather than give a second, contradicting reason. The desktop
  // flag is off in all of those states, so the flag alone cannot tell them apart
  const cloudNoteOwnsReason =
    cloudStatus !== null &&
    cloudStatus.hasCompletedRead !== false &&
    (cloudStatus.state !== 'ready' || cloudStatus.signedIn === false)
  const needHint =
    gatesSend && settings !== null && !uniworkAiAvailable() && !cloudNoteOwnsReason
      ? strings.needModel
      : null
  const openSettings = bridge.openModelSettings
  const openSettingsOnce = useCallback(() => {
    void openSettings?.()
  }, [openSettings])
  useEffect(() => {
    setAiModelNeedHint(needHint, openSettings ? openSettingsOnce : null)
    return () => setAiModelNeedHint(null)
  }, [needHint, openSettings, openSettingsOnce])

  const toggle = () => {
    if (!open) {
      const rect = chipRef.current?.getBoundingClientRect()
      const zoom = effectiveZoom(chipRef.current)
      // the composer sits at the panel bottom: open upwards, pinned to the chip;
      // divide window-px offsets and the 70vh cap by any ancestor CSS zoom (.copilot, .app-frame)
      if (rect) {
        const popWidth = 260 * zoom
        const flyoutWidth = 166 * zoom
        // the chip stands beside Send, near the window's edge: the menu stays inside the window
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - popWidth - 8))
        const spaceRight = window.innerWidth - left - popWidth
        setEffortSide(left >= flyoutWidth ? 'left' : spaceRight >= flyoutWidth ? 'right' : 'below')
        setPopStyle({
          left: left / zoom,
          bottom: (window.innerHeight - rect.top + 6) / zoom,
          maxHeight: Math.min(420, (window.innerHeight * 0.7) / zoom),
        })
      }
    }
    setOpen((v) => !v)
  }

  const credits = cloudStatus?.credits ?? null
  const creditsVisibleText = credits
    ? credits.limit === null
      ? pickerCloudText(lang, 'cloudCreditsUnlimited')
      : credits.remaining !== null
        ? pickerCloudText(lang, 'cloudCreditsLeft', {
            remaining: formatCreditCount(lang, credits.remaining),
            limit: formatCreditCount(lang, credits.limit),
          })
        : null
    : null
  const creditsAriaText = credits
    ? credits.limit === null
      ? pickerCloudText(lang, 'cloudCreditsUnlimited')
      : credits.remaining !== null
        ? aiUniworkText(lang, 'aiUniworkCreditsAria', {
            remaining: formatCreditCount(lang, credits.remaining),
            limit: formatCreditCount(lang, credits.limit),
          })
        : null
    : null

  const footerInfo = useMemo(() => {
    if (!cloudStatus || cloudStatus.hasCompletedRead === false) return null
    switch (cloudStatus.state) {
      case 'signed-out':
        return {
          text: aiUniworkText(lang, 'aiUniworkFooterSignIn'),
          actionLabel: pickerCloudText(lang, 'acctSignIn'),
          kind: 'sign-in' as const,
        }
      case 'not-entitled':
        return {
          text: pickerCloudText(lang, 'cloudStateNotEntitled'),
          actionLabel: aiUniworkText(lang, 'aiUniworkDetails'),
          kind: 'details' as const,
        }
      case 'subscription-inactive':
        return {
          text: pickerCloudText(lang, 'cloudStateInactive'),
          actionLabel: aiUniworkText(lang, 'aiUniworkDetails'),
          kind: 'details' as const,
        }
      case 'credits-exhausted':
        return {
          text: pickerCloudText(lang, 'cloudStateExhausted'),
          actionLabel: aiUniworkText(lang, 'aiUniworkDetails'),
          kind: 'details' as const,
        }
      case 'unavailable':
        if (cloudStatus.cloudUnavailable === true || cloudStatus.reason === 'cloud_unavailable') {
          return {
            text: pickerCloudText(lang, 'cloudStateUnavailable'),
            actionLabel: aiUniworkText(lang, 'aiUniworkDetails'),
            kind: 'details' as const,
          }
        }
        return null
      case 'ready':
      default:
        return null
    }
  }, [cloudStatus, lang])

  const onFooterAction = () => {
    const pop = popRef.current
    setOpen(false)
    const winCloud = getWindowCloudStatusBridge()
    if (footerInfo?.kind === 'sign-in') {
      void (
        bridge.signIn ??
        winCloud?.signIn ??
        bridge.openAccountSettings ??
        winCloud?.openAccountSettings ??
        bridge.openModelSettings
      )?.()
    } else {
      void (
        bridge.openAccountSettings ??
        winCloud?.openAccountSettings ??
        bridge.openModelSettings
      )?.()
    }
    restoreChipFocusUnlessMoved(chipRef.current, pop)
  }

  if (!settings) return null

  const autoShort = uniworkModelShortName(settings.uniworkModel ?? '')
  const autoLabel = autoShort ? `${strings.auto} · ${autoShort}` : strings.auto
  // as the web: the chip says "Auto" under Mind's mark, and only a picked model is named with its
  // maker's mark. What Auto serves stays in the chip's name and in the popover
  const picked = selectedModel === '' ? undefined : selectedModel
  const chipText = picked ? uniworkModelShortName(picked) : strings.auto
  const spoken = picked ? chipText : autoLabel
  const chipLabel =
    menu && selectedEffort
      ? `${strings.title}: ${spoken}, ${effortText(strings, selectedEffort)}`
      : `${strings.title}: ${spoken}`

  return (
    <div
      className="ai-model-picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          setOpen(false)
          chipRef.current?.focus()
        }
      }}
    >
      <button
        ref={chipRef}
        type="button"
        className={`ai-model-chip${open ? ' open' : ''}`}
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        title={chipLabel}
        data-tip={chipLabel}
        aria-label={chipLabel}
      >
        <ProviderLogo slug={picked} />
        <span className="ai-model-chip-text">{chipText}</span>
        <svg className="ai-model-chip-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path
            d="M2 3.5 5 6.5l3-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          id={popId}
          className={`ai-model-pop${effortSide === 'below' ? ' has-effort-below' : ''}`}
          role="group"
          aria-label={strings.title}
          style={popStyle}
        >
          {menu ? (
            <>
              <div className="ai-model-options" role="radiogroup" aria-label={strings.title}>
                {[
                  { slug: '', label: autoLabel, logo: undefined },
                  ...models.map((slug) => ({
                    slug,
                    label: uniworkModelShortName(slug),
                    logo: slug,
                  })),
                ].map((row, index) => (
                  <div
                    key={`${row.slug}:${index}`}
                    className="ai-model-option-wrap"
                    // a list under its model moves the models after it: pointing opens none there
                    onMouseEnter={
                      effortSide === 'below' ? undefined : () => setFlyoutModel(row.slug)
                    }
                  >
                    <button
                      type="button"
                      className="ai-model-option"
                      role="radio"
                      aria-checked={selectedModel === row.slug}
                      data-uniwork-model={row.slug}
                      onClick={() => {
                        setPickedModel(row.slug)
                        setFlyoutModel(row.slug)
                      }}
                    >
                      <ProviderLogo slug={row.logo} />
                      <span className="ai-model-item-text">{row.label}</span>
                      {selectedModel === row.slug && selectedEffort ? (
                        <span className="ai-model-option-meta">
                          {effortText(strings, selectedEffort)}
                        </span>
                      ) : null}
                    </button>
                    {effortFlyout === row.slug && efforts.length > 0 && selectedEffort ? (
                      <div
                        className={`ai-model-effort${effortSide === 'left' ? '' : ` is-${effortSide}`}`}
                        role="radiogroup"
                        aria-label={strings.effort}
                      >
                        <div className="ai-model-effort-label">{strings.effort}</div>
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
                    ) : null}
                  </div>
                ))}
              </div>
              {creditsVisibleText && (
                <span className="ai-model-item-sub" aria-hidden="true">
                  {creditsVisibleText}
                </span>
              )}
            </>
          ) : (
            <div className="ai-model-current">
              <ProviderLogo />
              <span className="ai-model-item-body">
                <span className="ai-model-item-text">{autoLabel}</span>
                {creditsVisibleText && (
                  // the "/" line is for the eye; the spoken sentence sits beside it
                  <span className="ai-model-item-sub" aria-hidden="true">
                    {creditsVisibleText}
                  </span>
                )}
              </span>
            </div>
          )}
          {creditsAriaText && <span className="ai-model-sr-only">{creditsAriaText}</span>}
          {footerInfo && (
            <div className="ai-model-footer">
              <span className="ai-model-footer-text">{footerInfo.text}</span>
              <button type="button" className="ai-model-footer-action" onClick={onFooterAction}>
                {footerInfo.actionLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function effectiveZoom(el: HTMLElement | null): number {
  if (!el) return 1
  let zoom = 1
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    const raw = window.getComputedStyle?.(cur)?.zoom
    if (raw) {
      const n = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw)
      if (Number.isFinite(n) && n > 0) zoom *= n
    }
  }
  if (zoom !== 1) return zoom
  const cssZoom = (el as HTMLElement & { currentCSSZoom?: unknown }).currentCSSZoom
  if (typeof cssZoom === 'number' && Number.isFinite(cssZoom) && cssZoom > 0) {
    return cssZoom
  }
  return 1
}
