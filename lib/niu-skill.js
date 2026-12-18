import { readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SKILL_DIR = fileURLToPath(new URL('../skill/niubash/', import.meta.url))

export const name = 'niu-skill'
export const inject = ['skills']

export function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match === null) throw new Error('dsh-niu: skill/niubash/SKILL.md has no YAML frontmatter')
  const meta = match[1]
  const nameMatch = /^name:\s*(.+)$/mu.exec(meta)
  const descriptionMatch = /^description:\s*(.+)$/mu.exec(meta)
  const skillName = nameMatch?.[1]?.trim()
  const description = descriptionMatch?.[1]?.trim()
  if (!skillName) throw new Error('dsh-niu: skill/niubash/SKILL.md has no name')
  if (!description) throw new Error('dsh-niu: skill/niubash/SKILL.md has no description')
  return { name: skillName, description, content: raw.slice(match[0].length).trim() }
}

export function apply(ctx) {
  const raw = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  const { name: skillName, description, content } = parseFrontmatter(raw)
  ctx.skills.register({
    name: skillName,
    description,
    content,
    source: 'bundled',
    provider: 'dsh-niu',
    resourceBase: { kind: 'directory', path: SKILL_DIR.split(sep).join('/') },
    invocation: { modelInvocable: true, userInvocable: true },
  })
}
