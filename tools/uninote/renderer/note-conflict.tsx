import React, { useState } from 'react'
import { DocumentConflictDialog } from '@uniwork/views/documents/conflict-dialog'

/** Never write on the revision from the failed save. Show the actual current
 * page before the reader can confirm replacing it. The main process still
 * checks the live edit lock and the server checks this exact revision. */
export function NoteConflict({ mine, theirs, reading, reload, keep, close }) {
  const [base, setBase] = useState(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const readBase = async () => {
    setPending(true)
    setFailed(false)
    try {
      const fresh = await window.uniNote.latest()
      if (
        !fresh.editable ||
        BigInt(fresh.revision) <= BigInt(mine) ||
        (theirs && BigInt(fresh.revision) < BigInt(theirs))
      )
        throw Error('No writable current revision')
      // The note is JSON, never HTML. Show a short plain text excerpt.
      const text = [fresh.title]
      const nodes = [fresh.content]
      let length = text[0].length
      while (nodes.length && length < 600) {
        const n = nodes.pop()
        if (typeof n?.text === 'string') {
          text.push(n.text)
          length += n.text.length
        }
        if (Array.isArray(n?.content))
          for (let i = n.content.length - 1; i >= 0; i--) nodes.push(n.content[i])
      }
      setBase({
        revision: fresh.revision,
        updatedAt: fresh.header?.updatedAt ?? null,
        contentText: text.join(' ').slice(0, 600),
      })
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <DocumentConflictDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      mineRevision={mine}
      serverRevision={base?.revision ?? theirs ?? '—'}
      serverBase={base}
      pending={reading}
      keepMinePending={pending}
      keepMineError={failed}
      onKeepMine={readBase}
      onBackFromServerBase={() => setBase(null)}
      onConfirmKeepMine={() => {
        if (base) keep(base.revision)
      }}
      onLoadServer={reload}
    />
  )
}
