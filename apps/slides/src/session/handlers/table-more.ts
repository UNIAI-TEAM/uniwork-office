/** Session handlers: Table layout. */
import { DistributeTableOp, SetTableCellMarginsOp, SetTableCellVertOp } from '../../shared/ipc'
import { sessions } from '../state'
import { matchesElementRef } from '@genoffice/pptx-engine/identity'
import { sessionTxn } from '../txn'
import { rebuildSlide } from '../render'
import type { HandlerContext } from '../host-io'

export const tableMoreHandlers = {
  'slides:distribute-table': (ctx: HandlerContext, op: DistributeTableOp) => {
    const session = sessions.get(ctx.clientId)
    const el = session?.opened.deck.slides[op.slideIndex]?.elements.find((x) =>
      matchesElementRef(x, op.sourceId),
    )
    if (!session || el?.type !== 'table') return null
    const sizes = op.axis === 'rows' ? el.rowHeights : el.colWidths
    const part = sizes.slice(op.from, op.to + 1)
    if (part.length < 2) return null
    const each = part.reduce((a, b) => a + b, 0) / part.length
    const target = { slide: op.slideIndex, el: op.sourceId }
    const r = sessionTxn(session, {
      ops: part.map((_size, i) =>
        op.axis === 'rows'
          ? { op: 'setTableRowHeight', target, row: op.from + i, hEmu: each }
          : { op: 'setTableColWidth', target, col: op.from + i, wEmu: each },
      ),
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },

  'slides:set-table-cell-margins': (ctx: HandlerContext, op: SetTableCellMarginsOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setTableCellMargins',
          target: { slide: op.slideIndex, el: op.sourceId },
          cells: op.cells,
          margins: op.margins,
        },
      ],
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },

  'slides:set-table-cell-vert': (ctx: HandlerContext, op: SetTableCellVertOp) => {
    const session = sessions.get(ctx.clientId)
    if (!session) return null
    const r = sessionTxn(session, {
      ops: [
        {
          op: 'setTableCellTextDirection',
          target: { slide: op.slideIndex, el: op.sourceId },
          cells: op.cells,
          vert: op.vert,
        },
      ],
    })
    return r ? rebuildSlide(session, op.slideIndex) : null
  },
}
