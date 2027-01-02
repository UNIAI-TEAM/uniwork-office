/**
 * The passage a question was asked about, followed through every edit until the question goes out
 * (it may wait behind a running turn, and a retry asks it again). A passage that is gone leaves no
 * range, and an empty fence refuses every edit: a scoped question is never run unscoped.
 */
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import type { FenceRange } from './edit-fence'

export interface HeldRanges {
  ranges(): FenceRange[]
  release(): void
}

export function holdRanges(editor: Editor, ranges: readonly FenceRange[]): HeldRanges {
  let live = [...ranges]
  const follow = ({
    transaction,
    appendedTransactions,
  }: {
    transaction: Transaction
    appendedTransactions?: Transaction[]
  }) => {
    for (const tr of [transaction, ...(appendedTransactions ?? [])]) {
      if (!tr.docChanged) continue
      live = live
        .map((r) => ({ from: tr.mapping.map(r.from, 1), to: tr.mapping.map(r.to, -1) }))
        .filter((r) => r.from < r.to)
    }
  }
  editor.on('transaction', follow)
  return {
    ranges: () => live,
    release: () => void editor.off('transaction', follow),
  }
}
