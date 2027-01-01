/**
 * A quit asks about unsaved work like any other close. On SIGTERM, which looks like a
 * quit, the prompt once resolved to its default button ("Save") with nobody answering,
 * so a restart / installer / killall silently overwrote the user's original workbook:
 * during a quit the default is Cancel.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  CLOSE_CANCEL,
  CLOSE_SAVE,
  closeGuardDecision,
  closePromptDefault,
  ShutdownLatch,
} from '../src/main/close-guard'
import {
  commitActiveCellEditor,
  pendingEditsForClose,
  runAfterCellEditorCommit,
  type ActiveCellEditor,
} from '../src/renderer/univer-state'

describe('closeGuardDecision', () => {
  it('prompts when there are pending edits', () => {
    expect(closeGuardDecision({ pendingEdits: 3, destroyed: false })).toBe('prompt')
  })

  it('a clean workbook or a dead renderer just proceeds', () => {
    expect(closeGuardDecision({ pendingEdits: 0, destroyed: false })).toBe('proceed')
    expect(closeGuardDecision({ pendingEdits: 5, destroyed: true })).toBe('proceed')
  })
})

describe('the default button during a quit', () => {
  it('is Cancel while the quit is on, and Save again once it was vetoed', () => {
    const latch = new ShutdownLatch()
    expect(closePromptDefault(latch.active)).toBe(CLOSE_SAVE)
    latch.mark()
    expect(closePromptDefault(latch.active)).toBe(CLOSE_CANCEL)
    latch.reset()
    expect(closePromptDefault(latch.active)).toBe(CLOSE_SAVE)
  })
})

describe('pendingEditsForClose', () => {
  it('counts a dirty in-cell editor even when the journal is empty', () => {
    expect(pendingEditsForClose(0, true)).toBe(1)
    expect(pendingEditsForClose(3, true)).toBe(4)
    expect(pendingEditsForClose(3, false)).toBe(3)
  })
})

describe('runAfterCellEditorCommit', () => {
  it('commits before a save, reopen, or replacement action', async () => {
    const calls: string[] = []
    const editor: ActiveCellEditor = {
      isCellEditing: () => true,
      endEditingAsync: async () => {
        calls.push('commit')
        return true
      },
    }

    await expect(
      runAfterCellEditorCommit(editor, () => {
        calls.push('transition')
      }),
    ).resolves.toBe(true)
    expect(calls).toEqual(['commit', 'transition'])
  })

  it('does not run a transition after a failed commit', async () => {
    const transition = vi.fn()
    const editor: ActiveCellEditor = {
      isCellEditing: () => true,
      endEditingAsync: async () => false,
    }

    await expect(runAfterCellEditorCommit(editor, transition)).resolves.toBe(false)
    expect(transition).not.toHaveBeenCalled()
  })
})

describe('commitActiveCellEditor', () => {
  it('commits the active editor before returning', async () => {
    const endEditingAsync = vi.fn(async () => true)
    const editor: ActiveCellEditor = {
      isCellEditing: () => true,
      endEditingAsync,
    }

    await expect(commitActiveCellEditor(editor)).resolves.toBe(true)
    expect(endEditingAsync).toHaveBeenCalledWith(true)
  })

  it('does nothing when no cell editor is active', async () => {
    const endEditingAsync = vi.fn(async () => true)
    const editor: ActiveCellEditor = {
      isCellEditing: () => false,
      endEditingAsync,
    }

    await expect(commitActiveCellEditor(editor)).resolves.toBe(true)
    await expect(commitActiveCellEditor(null)).resolves.toBe(true)
    expect(endEditingAsync).not.toHaveBeenCalled()
  })

  it('reports a failed commit so close cannot continue', async () => {
    const editor: ActiveCellEditor = {
      isCellEditing: () => true,
      endEditingAsync: vi.fn(async () => false),
    }

    await expect(commitActiveCellEditor(editor)).resolves.toBe(false)
  })
})
