/**
 * What goes with a question besides its words, put in place as it is sent: the editor's box
 * contents, and the texts of the chosen skills, which are read from the host at that moment.
 */
import {
  MIND_SKILLS_MAX_BYTES,
  MindRouteError,
  type MindPrepared,
  type MindSkill,
} from '@genoffice/agent-core'
import { MAX_ATTACHED_SKILLS } from '../AiSkillsMenu'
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
  let text: string
  try {
    text = await api!.skillText!(name)
  } catch (err) {
    if (/no installed skill named/.test(String(err))) return null
    throw new MindRouteError('skill_unreadable')
  }
  if (!text.trim()) throw new MindRouteError('skill_unreadable')
  return { name, text }
}

interface Read {
  /** the request key the skills were read for */
  key: string
  found: MindSkill[]
  missing: string[]
}

async function readSkills(
  api: SkillAttachmentApi | undefined,
  key: string,
  names: readonly string[],
): Promise<Read> {
  if (names.length > MAX_ATTACHED_SKILLS) throw new MindRouteError('mind_skills_limit')
  const read = await Promise.all(names.map((name) => readSkill(api, name)))
  const found = read.filter((s): s is MindSkill => s !== null)
  const encoder = new TextEncoder()
  const size = found.reduce((total, s) => total + encoder.encode(s.text).length, 0)
  if (size > MIND_SKILLS_MAX_BYTES) throw new MindRouteError('mind_skills_limit')
  return { key, found, missing: names.filter((_, i) => read[i] === null) }
}

/** a message asked once more under its key goes with the texts it went with, not with new ones */
const lastRead = new WeakMap<MindAttached, Read>()

export function prepareQuestion(
  attached: MindAttached,
  api: () => SkillAttachmentApi | undefined,
  missing: (names: string[]) => void,
): (requestKey: string) => Promise<MindPrepared> {
  return async (requestKey) => {
    let read = lastRead.get(attached)
    if (read?.key !== requestKey) {
      read = await readSkills(api(), requestKey, attached.skills)
    }
    const used = read
    return {
      skills: used.found,
      commit: () => {
        missing(used.missing)
        attached.box?.apply()
        // kept only once they go out: a question that never did is read afresh
        lastRead.set(attached, used)
      },
    }
  }
}
