/** The "+" of an editor's Mind box as a person uses it to choose an installed skill. */
import { act } from 'react'
import { AI_SKILLS_LABELS } from '../src/strings-ai-skills'

export const SKILL = { name: 'mau-bao-cao', text: 'Viết theo mẫu báo cáo.' }

/** what an editor's bridge has of the installed skills */
export const skillBridge = {
  skillsList: async () => [{ name: SKILL.name, description: '' }],
  skillText: async () => SKILL.text,
}

/** in whatever language the panel under test draws; `wait` lets it settle between presses */
export async function chooseSkill(wait: () => Promise<unknown>): Promise<void> {
  const labels = Object.values(AI_SKILLS_LABELS)
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
  const plus = all('[aria-label]').find((node) =>
    labels.some((l) => node.getAttribute('aria-label') === l.addTitle),
  )
  if (!plus) throw new Error('no "+" that offers skills')
  await act(async () => plus.click())
  await wait()
  // with files to add, the skills are one step further in
  const further = all('[role="menuitem"]').find((node) =>
    labels.some((l) => node.textContent?.includes(l.skills)),
  )
  if (further) {
    await act(async () => further.click())
    await wait()
  }
  const row = all('[role="menuitemcheckbox"]').find((node) =>
    node.textContent?.includes(SKILL.name),
  )
  if (!row) throw new Error('the skill is not offered')
  await act(async () => row.click())
  await wait()
}
