import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const BUNDLED_DIR = fileURLToPath(new URL('../skill/niubash/', import.meta.url))
const CACHE_ROOT = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'dsh-niu', 'skill')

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

function defaultNiuExe() {
  return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'Niubash', 'niu.exe')
}

/** Pull the skill bundle embedded in the installed niu (same files `niu skill install` writes) so the skill follows the niu version. */
export function refreshSkillDir(ctx) {
  const shell = ctx.get('shell')
  const exe = shell?.niuOptions?.exe ?? defaultNiuExe()
  try {
    mkdirSync(CACHE_ROOT, { recursive: true })
    execFileSync(exe, ['skill', 'install', '--target', 'dir:' + CACHE_ROOT], { stdio: 'ignore', timeout: 20000, windowsHide: true })
    const dir = join(CACHE_ROOT, 'niubash')
    if (existsSync(join(dir, 'SKILL.md'))) return dir
  } catch {}
  return BUNDLED_DIR
}

export function apply(ctx) {
  const skillDir = refreshSkillDir(ctx)
  const raw = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
  const { name: skillName, description, content } = parseFrontmatter(raw)
  ctx.skills.register({
    name: skillName,
    description,
    content,
    source: 'bundled',
    provider: 'dsh-niu',
    resourceBase: { kind: 'directory', path: skillDir.split(sep).join('/') },
    invocation: { modelInvocable: true, userInvocable: true },
  })
}
