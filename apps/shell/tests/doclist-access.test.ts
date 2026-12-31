import { describe, expect, it } from 'vitest'
import { accessLabel, accessLevel, levelLine } from '../src/renderer/src/doclist/access'
import { docListText } from '../src/renderer/src/doclist/text'

// the shared vectors (doclist-vectors.test.ts) pin every pill + level line;
// these are the Q5 rule and the shapes a row may arrive in

const scope = (over: Partial<Record<string, number | boolean>> = {}) => ({
  homeWorkspace: false,
  users: 0,
  workspaces: 0,
  organization: false,
  publicLink: false,
  ...over,
})

// the table of cases for "Ai thấy" is in doclist-vectors.json; here, what a row may arrive as
describe('accessLabel', () => {
  const vi = docListText('vi')
  const en = docListText('en')

  it('a restricted document nobody else reaches is Private / Riêng tư', () => {
    const doc = { visibility: 'restricted' as const, shareScope: scope() }
    expect(accessLabel(doc, vi, 'vi')).toEqual({ kind: 'restricted', text: 'Riêng tư' })
    expect(accessLabel(doc, en, 'en').text).toBe('Private')
  })

  it('without a share scope the client does not know: Được chia sẻ, never Riêng tư', () => {
    for (const doc of [{ visibility: 'restricted' as const }, {}]) {
      expect(accessLabel(doc, vi, 'vi')).toEqual({ kind: 'shared', text: 'Được chia sẻ' })
    }
    expect(accessLabel({ visibility: 'workspace' }, vi).text).toBe('Workspace')
  })

  it('a row the app knows is private stays Riêng tư without a scope', () => {
    expect(accessLabel({ visibility: 'private' }, vi).kind).toBe('restricted')
  })

  it('takes visibility or home_workspace for the home workspace', () => {
    const doc = { visibility: 'restricted' as const, shareScope: scope({ homeWorkspace: true }) }
    expect(accessLabel(doc, vi).text).toBe('Workspace')
    expect(accessLabel({ visibility: 'workspace', shareScope: scope({ users: 4 }) }, vi).text).toBe(
      'Workspace, 4 người',
    )
  })
})

describe('accessLevel', () => {
  it('keeps the four known levels, drops an unknown one', () => {
    for (const l of ['view', 'comment', 'edit', 'manage'] as const) expect(accessLevel(l)).toBe(l)
    expect(accessLevel('superuser')).toBeNull()
    expect(accessLevel(undefined)).toBeNull()
  })

  it('a workspace administrator with no level reads as manage', () => {
    expect(accessLevel(null, true)).toBe('manage')
    expect(accessLevel('view', true)).toBe('view')
    expect(accessLevel(null, false)).toBeNull()
  })
})

describe('levelLine', () => {
  const en = docListText('en')

  it('is the owner line when is_owner is true, whatever the level', () => {
    expect(levelLine({ isOwner: true, myLevel: 'view' }, en)).toBe('Owner')
  })

  it('shows the level when is_owner is false or absent', () => {
    expect(levelLine({ isOwner: false, myLevel: 'edit' }, en)).toBe('You: Edit')
    expect(levelLine({ myLevel: 'comment' }, docListText('vi'))).toBe('Bạn: Nhận xét')
  })

  it('is null with neither, so the cell shows only the pill', () => {
    expect(levelLine({}, en)).toBeNull()
  })
})
