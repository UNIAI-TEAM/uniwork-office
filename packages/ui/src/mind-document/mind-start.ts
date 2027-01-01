/**
 * The one owner of a question on its way to the server, until an answer names its turn.
 *
 * A start is its request key, the conversation it was asked in, whether the queue holds its words,
 * and its state. The file is the panel's own: a panel never changes file.
 *
 * | state     | what it means                                                                     |
 * |-----------|-----------------------------------------------------------------------------------|
 * | `asked`   | sent; no answer yet                                                               |
 * | `finding` | no try was answered: the chat is read to see whether a turn runs, nothing is asked |
 * | `again`   | its key goes out once more, in the next render, when the queue has its words back |
 * | `busy`    | refused for another request's turn, which `other` names once it is read           |
 *
 * There is at most one. `end` is the way out: a turn named for it, a stop, a chat that moved or was
 * left, a closed panel, nothing more to find. Asking anything, the same key included, puts another
 * in its place. What was awaited for a start comes back with its id, and an id that has ended
 * changes nothing.
 */
import { useCallback, useRef, useState } from 'react'

export interface MindStart {
  /** each send is another start, also with the same key */
  readonly id: number
  readonly requestKey: string
  /** null for a chat the server has not named */
  readonly conversationId: string | null
  /** it went out from the queue, which takes the words back when the server did not take it up */
  readonly queued: boolean
  readonly state: 'asked' | 'finding' | 'again' | 'busy'
  /** the turn in the way, while it can be stopped */
  readonly other: string | null
}

export interface MindStartOwner {
  start: MindStart | null
  asked(start: Pick<MindStart, 'requestKey' | 'conversationId' | 'queued'>): void
  update(id: number, next: Partial<Pick<MindStart, 'state' | 'other'>>): void
  /** end it; `id` ends only that start, and false says it had ended already */
  end(id?: number): boolean
}

export function useMindStart(): MindStartOwner {
  const [start, setStart] = useState<MindStart | null>(null)
  /** ahead of the render, so that an answer never finds a start that has just ended */
  const current = useRef<MindStart | null>(null)
  const ids = useRef(0)

  const put = useCallback((next: MindStart | null) => {
    current.current = next
    setStart(next)
  }, [])
  const asked = useCallback<MindStartOwner['asked']>(
    (next) => put({ ...next, id: ++ids.current, state: 'asked', other: null }),
    [put],
  )
  const update = useCallback<MindStartOwner['update']>(
    (id, next) => {
      if (current.current?.id === id) put({ ...current.current, ...next })
    },
    [put],
  )
  const end = useCallback<MindStartOwner['end']>(
    (id) => {
      if (!current.current || (id !== undefined && current.current.id !== id)) return false
      put(null)
      return true
    },
    [put],
  )

  return { start, asked, update, end }
}
