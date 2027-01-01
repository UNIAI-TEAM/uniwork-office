import { useEffect, useRef, useState } from 'react'
import type { Lang } from '@genoffice/i18n'
import { withAttachedSkills } from '@genoffice/agent-core'
import {
  AiSkillChips,
  AiSkillsMenu,
  MAX_ATTACHED_SKILLS,
  type AiSkillsMenuEntry,
} from './AiSkillsMenu'
import { AI_SKILLS_LABELS } from './strings-ai-skills'
import type { UniworkPermit } from './ai-uniwork-composer/send-gate'

/** Only the shell's guarded, installed-skill catalog is accepted here. */
export interface SkillAttachmentApi {
  skillsList?(): Promise<readonly AiSkillsMenuEntry[]>
  skillText?(name: string): Promise<string>
  openSkillsSettings?(): Promise<void>
}

export interface PreparedSkillMessage {
  instruction: string
  names: string[]
  /** Check again after the app's remaining asynchronous preparation, before loop.run. */
  isCurrent(): boolean
  /** Restore the selection when the backend refuses the unsent question. */
  restore(): void
  /** the permission this press was given: the app asks it, it takes no other */
  permit?: (() => UniworkPermit) | undefined
}

const MAX_QUESTION_RUNES = 8000

export function useSkillAttachments(options: {
  api: () => SkillAttachmentApi | undefined
  enabled: boolean
  canSend: () => boolean
  /** the gate's permit, taken once when a press is allowed */
  permit?: (() => () => UniworkPermit) | undefined
  scopeKey?: string | null | undefined
}) {
  const latest = useRef(options)
  latest.current = options
  const [selected, setSelected] = useState<string[]>([])
  const selectedRef = useRef(selected)
  const [preparing, setPreparing] = useState(false)
  const pending = useRef(false)
  const epoch = useRef(0)
  const mounted = useRef(true)
  const [tooLong, setTooLong] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enabled = options.enabled && !!options.api()?.skillsList && !!options.api()?.skillText

  const clearNotice = () => {
    setTooLong(false)
    setError(null)
  }
  const cancel = () => {
    epoch.current++
    pending.current = false
    setPreparing(false)
  }
  const clear = () => {
    cancel()
    selectedRef.current = []
    setSelected([])
    clearNotice()
  }
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      pending.current = false
    }
  }, [])
  useEffect(() => {
    // still reading the bodies: nothing goes out, and the text and its skills stay where they are
    if (pending.current) cancel()
    else {
      // not `clear`: a message already handed to the app stays its own, and its permission is what
      // says the file changed (so that its skills can go back with its text)
      selectedRef.current = []
      setSelected([])
      clearNotice()
    }
    // A different document or a revoked host capability cannot inherit a draft skill selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.scopeKey, enabled])

  const toggle = (name: string) => {
    clearNotice()
    const current = selectedRef.current
    const next = current.includes(name)
      ? current.filter((n) => n !== name)
      : current.length < MAX_ATTACHED_SKILLS
        ? [...current, name]
        : current
    selectedRef.current = next
    setSelected(next)
  }

  /** A queue, retry or preset calls its app's send directly, never this composer-only entry. */
  const send = (
    instruction: string,
    submit: (prepared?: PreparedSkillMessage) => boolean | void,
  ): boolean => {
    if (pending.current || !instruction.trim() || !latest.current.canSend()) return false
    const names = enabled ? selectedRef.current.slice(0, MAX_ATTACHED_SKILLS) : []
    if (names.length === 0) return submit() !== false
    const permit = latest.current.permit?.()
    const turn = ++epoch.current
    const isCurrent = () => mounted.current && epoch.current === turn
    pending.current = true
    setPreparing(true)
    clearNotice()
    void (async () => {
      try {
        const api = latest.current.api()
        if (!latest.current.enabled || !api?.skillText) return
        const bodies = await Promise.all(
          names.map(async (name) => {
            try {
              return { name, body: await api.skillText!(name) }
            } catch (err) {
              // An ordinary uninstall between selection and send is harmless. Permission and
              // transport errors must retain the draft instead of silently sending without skills.
              if (/no installed skill named/.test(String(err))) return null
              throw err
            }
          }),
        )
        if (!isCurrent()) return
        const text = withAttachedSkills(
          instruction,
          bodies.filter((b): b is { name: string; body: string } => b !== null),
        )
        if ([...text].length > MAX_QUESTION_RUNES) {
          setTooLong(true)
          return
        }
        // the organization or the file changed while the bodies were read
        if ((permit && permit() !== 'same') || !latest.current.canSend()) return
        pending.current = false
        setPreparing(false)
        let restored = false
        const restore = () => {
          if (!isCurrent()) return
          restored = true
          const restoredNames = [...new Set([...selectedRef.current, ...names])].slice(
            0,
            MAX_ATTACHED_SKILLS,
          )
          selectedRef.current = restoredNames
          setSelected(restoredNames)
        }
        if (submit({ instruction: text, names, isCurrent, restore, permit }) === false) return
        if (restored) return
        const next = selectedRef.current.filter((name) => !names.includes(name))
        selectedRef.current = next
        setSelected(next)
      } catch (err) {
        if (isCurrent()) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (isCurrent()) {
          pending.current = false
          setPreparing(false)
        }
      }
    })()
    return true
  }

  return {
    selected,
    preparing,
    tooLong,
    error,
    enabled,
    toggle,
    send,
    cancel,
    clear,
    clearNotice,
    isPreparing: () => pending.current,
    list: async () => (await latest.current.api()?.skillsList?.()) ?? [],
    manage: options.api()?.openSkillsSettings
      ? () => {
          void latest.current
            .api()
            ?.openSkillsSettings?.()
            .catch((err) => {
              if (mounted.current) setError(err instanceof Error ? err.message : String(err))
            })
        }
      : undefined,
  }
}

export type SkillAttachments = ReturnType<typeof useSkillAttachments>

export function SkillAttachmentDraft({ state, lang }: { state: SkillAttachments; lang: Lang }) {
  return (
    <>
      {state.tooLong && (
        <div className="ai-skills-too-long-notice" role="status">
          {AI_SKILLS_LABELS[lang].uniworkTooLongNotice}
        </div>
      )}
      {state.error && (
        <div className="ai-attach-notice" role="alert">
          {state.error}
        </div>
      )}
      <AiSkillChips lang={lang} names={state.selected} onRemove={state.toggle} />
    </>
  )
}

export function SkillAttachmentMenu({
  state,
  lang,
  onAddFile,
}: {
  state: SkillAttachments
  lang: Lang
  onAddFile?: (() => void) | undefined
}) {
  if (!state.enabled) return null
  return (
    <AiSkillsMenu
      lang={lang}
      listSkills={state.list}
      selected={state.selected}
      onToggle={state.toggle}
      onAddFile={onAddFile}
      onManage={state.manage}
    />
  )
}
