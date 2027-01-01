/**
 * What goes with a question besides its words, put in place as it is sent: the editor's box
 * contents, and the texts of the chosen skills, which are read from the host at that moment.
 */
import { MIND_SKILLS_MAX_BYTES, MindRouteError, type MindSkill } from '@genoffice/agent-core'
import type { SkillAttachmentApi } from '../skill-attachments'
import type { MindAttached } from './queue'

/** the failures that keep a question from being asked, as the panel words them */
export const SKILL_FAILURES: Record<string, 'skillsTooLong' | 'skillUnreadable'> = {
  mind_skills_limit: 'skillsTooLong',
  skill_unreadable: 'skillUnreadable',
}

/** null for a skill that is not installed any more; any other failure keeps the question back */
async function readSkill(
  api: SkillAttachmentApi | undefined,
  name: string,
): Promise<MindSkill | null> {
  try {
    const text = await api!.skillText!(name)
    return text ? { name, text } : null
  } catch (err) {
    if (/no installed skill named/.test(String(err))) return null
    throw new MindRouteError('skill_unreadable')
  }
}

export function prepareQuestion(
  { skills, box }: MindAttached,
  api: () => SkillAttachmentApi | undefined,
  missing: (names: string[]) => void,
): () => Promise<MindSkill[]> {
  return async () => {
    const read = await Promise.all(skills.map((name) => readSkill(api(), name)))
    const found = read.filter((s): s is MindSkill => s !== null)
    missing(skills.filter((_, i) => read[i] === null))
    const encoder = new TextEncoder()
    const size = found.reduce((total, s) => total + encoder.encode(s.text).length, 0)
    if (size > MIND_SKILLS_MAX_BYTES) throw new MindRouteError('mind_skills_limit')
    // last, right before the context is read: another question may have been prepared meanwhile
    box?.apply()
    return found
  }
}
