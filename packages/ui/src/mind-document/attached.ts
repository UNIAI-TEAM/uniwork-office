/**
 * What goes with a question besides its words, put in place as it is sent: the editor's box
 * contents, and the texts of the chosen skills, which are read from the host at that moment. Which
 * texts a question is fixed to is for the owner of its start to keep (`mind-start.ts`).
 */
import {
  MIND_FILES_MAX,
  MIND_FILE_NAME_MAX_RUNES,
  MIND_SKILLS_MAX_BYTES,
  MindRouteError,
  type MindPrepared,
  type MindSkill,
} from '@genoffice/agent-core'
import { MAX_ATTACHED_SKILLS } from '../AiSkillsMenu'
import type { SkillAttachmentApi } from '../skill-attachments'
import type { MindSkillTexts, MindStartOwner } from './mind-start'
import type { MindAttached } from './queue'

export type MindRefusal = 'skillsTooLong' | 'skillUnreadable' | 'questionRefused'

/**
 * The failures that mean a question was never asked, as the panel words them: its words and box
 * are given back. Anything else keeps the turn on screen, with "ask again".
 */
export const REFUSALS: Record<string, MindRefusal> = {
  mind_skills_limit: 'skillsTooLong',
  skill_unreadable: 'skillUnreadable',
  mind_files_limit: 'questionRefused',
  question_too_long: 'questionRefused',
  invalid_request: 'questionRefused',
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

async function readSkills(
  api: SkillAttachmentApi | undefined,
  requestKey: string,
  names: readonly string[],
): Promise<MindSkillTexts> {
  if (names.length > MAX_ATTACHED_SKILLS) throw new MindRouteError('mind_skills_limit')
  const read = await Promise.all(names.map((name) => readSkill(api, name)))
  const found = read.filter((s): s is MindSkill => s !== null)
  const encoder = new TextEncoder()
  const size = found.reduce((total, s) => total + encoder.encode(s.text).length, 0)
  if (size > MIND_SKILLS_MAX_BYTES) throw new MindRouteError('mind_skills_limit')
  return { requestKey, found, missing: names.filter((_, i) => read[i] === null) }
}

/** as the server keeps them: the last segment of a path, cut to its limits */
const fileNames = (files: readonly string[]): string[] =>
  files.slice(0, MIND_FILES_MAX).map((file) => {
    const name = file.split(/[\\/]/).pop() ?? file
    return [...name].slice(0, MIND_FILE_NAME_MAX_RUNES).join('')
  })

export function prepareQuestion(
  attached: MindAttached,
  api: () => SkillAttachmentApi | undefined,
  missing: (names: string[]) => void,
  { textsOf, fixTexts }: Pick<MindStartOwner, 'textsOf' | 'fixTexts'>,
): (requestKey: string) => Promise<MindPrepared> {
  return async (requestKey) => {
    const texts =
      textsOf(attached, requestKey) ?? (await readSkills(api(), requestKey, attached.skills))
    return {
      skills: texts.found,
      ...(attached.box?.files ? { fileNames: fileNames(attached.box.files) } : {}),
      ...(attached.box?.label ? { label: attached.box.label } : {}),
      commit: () => {
        missing(texts.missing)
        attached.box?.apply()
      },
      asked: () => fixTexts(attached, texts),
    }
  }
}
