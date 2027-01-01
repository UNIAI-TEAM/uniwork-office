import { expect, it } from 'vitest'
import { askUniEnding } from '../src/ask-uni/queue'
import type { AskStreamState } from '../src/ask-uni/use-ask-uni-stream'

const turn = (status: string, message?: object, extra: object = {}) =>
  ({ status, message, proposals: [], ...extra }) as unknown as AskStreamState
const said = (content: string, notice = '') => turn('done', { content, notice, proposals: [] })

it.each([
  ['a clean answer', said('Done.'), 'next'],
  ['an error of a run that started', turn('error', undefined, { started: true }), 'failed'],
  ['a run the server never took up', turn('error', undefined, { started: false }), 'refused'],
  ['a cut turn', said('Half', 'interrupted'), 'stopped'],
  ['a stopped answer', turn('stopped', { content: 'Half', notice: '' }), 'stopped'],
  ['a failed agent', said('No.', 'agent_failed'), 'failed'],
  [
    'a row that waits',
    turn('done', { content: 'Ready.', proposals: [{ status: 'pending' }] }),
    'card',
  ],
  ['a question', said('Which one?'), 'question'],
  ['an answer that never arrived', turn('done'), 'away'],
])('%s', (_name, state, ending) => {
  expect(askUniEnding(state)).toBe(ending)
})

it('a stop the server never confirmed lets nothing go', () => {
  expect(askUniEnding(turn('stopped', undefined, { stopUnconfirmed: true }))).toBe('unconfirmed')
})
