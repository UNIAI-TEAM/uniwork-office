import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import type { Lang } from '@genoffice/i18n'
import type { AskUniProposal } from '@genoffice/ai-provider/askuni'
import type { AskUniProposalApi } from './api'
import { Icon } from './icons'
import {
  bodyArg,
  bodyEditable,
  editKind,
  fieldLabel,
  formatValue,
  type EditKind,
  type ProposalText,
} from './values'

/**
 * "Sửa" for one row: a control per editable field and the text it will post. Only what changed is
 * sent. The form stays open until the server accepts, and keeps what was typed when it does not.
 */

interface Item {
  key: string
  kind: EditKind
  type: string
  options: string[]
  initial: string
  /** how the row reads the value now (a picked person or project) */
  current: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const pad = (n: number): string => String(n).padStart(2, '0')

/** an instant as the local "YYYY-MM-DDTHH:mm" the date-time input edits */
function toLocal(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function itemsOf(p: AskUniProposal, t: ProposalText, lang: Lang): Item[] {
  const items: Item[] = []
  for (const f of p.preview.fields) {
    const kind = editKind(f, p.tool)
    if (!kind) continue
    const to = typeof f.to === 'string' ? f.to : ''
    const initial =
      kind === 'datetime'
        ? toLocal(to)
        : kind === 'date'
          ? DAY.test(to)
            ? to
            : ''
          : kind === 'object'
            ? ''
            : to
    const current = kind === 'object' ? formatValue(f.to, f.type, f.field, t, lang, p.tool) : ''
    items.push({ key: f.field, kind, type: f.type, options: f.options, initial, current })
  }
  if (bodyEditable(p)) {
    items.push({
      key: bodyArg(p.tool),
      kind: 'markdown',
      type: 'text',
      options: [],
      initial: p.preview.body,
      current: '',
    })
  }
  return items
}

function ObjectField({
  id,
  label,
  kind,
  current,
  picked,
  lookup,
  onPick,
}: {
  id: string
  label: string
  kind: 'member' | 'project'
  current: string
  picked: string
  lookup: AskUniProposalApi['lookup']
  onPick: (item: { id: string; title: string }) => void
}): ReactElement {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<{ id: string; title: string }[] | null>(null)
  const [at, setAt] = useState(0)
  const open = items !== null
  const active = items?.[at]
  const choose = (item: { id: string; title: string }) => {
    onPick(item)
    setQuery('')
    setItems(null)
  }
  // the host may hand a new function on every render: it is not what starts a search
  const lookupRef = useRef(lookup)
  lookupRef.current = lookup
  useEffect(() => {
    if (!open) return
    let alive = true
    const answer = (found: { id: string; title: string }[]) => {
      if (!alive) return
      setItems(found)
      setAt(0)
    }
    lookupRef.current(kind, query).then(answer, () => answer([]))
    return () => {
      alive = false
    }
  }, [open, kind, query])
  return (
    <div className="askuni-p-pick">
      <input
        id={id}
        className="askuni-p-input"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={!!items?.length}
        aria-controls={items?.length ? `${id}-options` : undefined}
        aria-activedescendant={active ? `${id}-${active.id}` : undefined}
        placeholder={picked || current}
        value={query}
        onFocus={() => setItems((found) => found ?? [])}
        onChange={(e) => {
          // what the old words found is not to be picked with Enter while the new ones search
          setQuery(e.target.value)
          setItems([])
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.preventDefault()
            e.stopPropagation()
            setItems(null)
          } else if (e.key === 'Enter') {
            // Enter picks a person or a project here; it never saves the form
            e.preventDefault()
            if (active) choose(active)
          } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items?.length) {
            e.preventDefault()
            const step = e.key === 'ArrowDown' ? 1 : -1
            setAt((i) => (i + step + items.length) % items.length)
          }
        }}
      />
      {items && items.length > 0 ? (
        <ul id={`${id}-options`} role="listbox" aria-label={label} className="askuni-p-options">
          {items.map((item, i) => (
            <li key={item.id} id={`${id}-${item.id}`} role="option" aria-selected={i === at}>
              <button type="button" tabIndex={-1} onClick={() => choose(item)}>
                {item.title}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function AskUniProposalEdit({
  proposal,
  t,
  lang,
  busy,
  lookup,
  onSave,
  onDone,
}: {
  proposal: AskUniProposal
  t: ProposalText
  lang: Lang
  /** another call of the card is in flight */
  busy: boolean
  lookup: AskUniProposalApi['lookup']
  /** resolves with the refusal's words, or null when the server accepted */
  onSave: (changes: Record<string, string | null>) => Promise<string | null>
  onDone: () => void
}): ReactElement {
  const baseId = useId()
  // the values the form opened with: a row repainted meanwhile does not move what "changed" means
  const [items] = useState(() => itemsOf(proposal, t, lang))
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((i) => [i.key, i.initial])),
  )
  const [picked, setPicked] = useState<Record<string, { id: string; title: string }>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const changes: Record<string, string | null> = {}
    for (const i of items) {
      const v = values[i.key] ?? ''
      if (i.kind === 'object') {
        const choice = picked[i.key]
        if (choice) changes[i.key] = choice.id
      } else if (v !== i.initial) {
        // an emptied date clears the field: the tools take null for that and refuse ""
        const isDate = i.kind === 'date' || i.kind === 'datetime'
        changes[i.key] =
          isDate && !v
            ? null
            : i.kind === 'datetime'
              ? new Date(v).toISOString().replace('.000Z', 'Z')
              : v
      }
    }
    if (Object.keys(changes).length === 0) return onDone()
    setError('')
    setSaving(true)
    void onSave(changes).then((refusal) => {
      if (refusal === null) return onDone()
      setSaving(false)
      setError(refusal)
    })
  }

  const control = (i: Item, id: string, label: string): ReactElement => {
    const v = values[i.key] ?? ''
    if (i.kind === 'markdown') {
      return (
        <textarea
          id={id}
          className="askuni-p-input"
          aria-label={label}
          rows={4}
          value={v}
          onChange={(e) => set(i.key, e.target.value)}
        />
      )
    }
    if (i.kind === 'enum') {
      return (
        <select
          id={id}
          className="askuni-p-input"
          aria-label={label}
          value={v}
          onChange={(e) => set(i.key, e.target.value)}
        >
          {i.options.map((o) => (
            <option key={o} value={o}>
              {formatValue(o, 'enum', i.key, t, lang, proposal.tool)}
            </option>
          ))}
        </select>
      )
    }
    if (i.kind === 'object') {
      return (
        <ObjectField
          id={id}
          label={label}
          kind={i.type === 'project' ? 'project' : 'member'}
          current={i.current}
          picked={picked[i.key]?.title ?? ''}
          lookup={lookup}
          onPick={(item) => setPicked((s) => ({ ...s, [i.key]: item }))}
        />
      )
    }
    return (
      <input
        id={id}
        className="askuni-p-input"
        aria-label={label}
        type={i.kind === 'date' ? 'date' : i.kind === 'datetime' ? 'datetime-local' : 'text'}
        value={v}
        onChange={(e) => set(i.key, e.target.value)}
      />
    )
  }

  return (
    <form className="askuni-p-edit" onSubmit={submit}>
      {items.map((i) => {
        const id = `${baseId}-${i.key}`
        const name = fieldLabel(t, i.key, proposal.tool)
        return (
          <div key={i.key} className="askuni-p-control">
            <label htmlFor={id}>{name}</label>
            {control(i, id, t('edit_field', { field: name }))}
            {i.kind === 'object' && picked[i.key] ? (
              <p className="askuni-p-quiet">{t('picked', { name: picked[i.key]!.title })}</p>
            ) : null}
          </div>
        )
      })}
      {error ? (
        <p role="alert" className="askuni-p-refused">
          {error}
        </p>
      ) : null}
      <div className="askuni-p-actions">
        <button type="submit" className="askuni-p-primary" disabled={busy || saving}>
          <Icon name="check" />
          {t('save')}
        </button>
        <button type="button" className="askuni-p-quiet-button" onClick={onDone}>
          <Icon name="close" />
          {t('cancel')}
        </button>
      </div>
    </form>
  )
}
