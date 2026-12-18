import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPolicy, loadRules, DEFAULT_RULES, gitCommitMessages } from '../lib/policy.js'
import { parseFrontmatter, refreshSkillDir } from '../lib/niu-skill.js'

test('policy blocks npm and allows pnpm', () => {
  assert.match(checkPolicy('npm install left-pad', DEFAULT_RULES) ?? '', /pnpm/)
  assert.equal(checkPolicy('pnpm install', DEFAULT_RULES), undefined)
})

test('policy blocks pip (direct and -m) and allows uv', () => {
  assert.match(checkPolicy('pip install requests', DEFAULT_RULES) ?? '', /uv/)
  assert.match(checkPolicy('python -m pip install requests', DEFAULT_RULES) ?? '', /uv/)
  assert.equal(checkPolicy('uv pip install requests', DEFAULT_RULES), undefined)
})

test('policy looks inside shell wrappers and command substitution', () => {
  assert.ok(checkPolicy("bash -c 'npm i'", DEFAULT_RULES))
  assert.ok(checkPolicy('echo $(pip install x)', DEFAULT_RULES))
  assert.equal(checkPolicy('echo npm i', DEFAULT_RULES), undefined)
})

test('policy checks conventional commit messages', () => {
  assert.equal(checkPolicy('git commit -m "docs: add x"', DEFAULT_RULES), undefined)
  assert.ok(checkPolicy('git commit -m "docs: 添加 x"', DEFAULT_RULES))
  assert.ok(checkPolicy('git commit -m "update: x"', DEFAULT_RULES))
  assert.deepEqual(gitCommitMessages('git commit -m "docs: add x"'), ['docs: add x'])
})

test('loadRules falls back to defaults on a missing file', () => {
  assert.ok(loadRules('./missing-policy-does-not-exist.json').npm)
})

test('bundled niubash skill parses from its checkout', () => {
  const raw = readFileSync(new URL('../skill/niubash/SKILL.md', import.meta.url), 'utf8')
  const parsed = parseFrontmatter(raw)
  assert.equal(parsed.name, 'niubash')
  assert.ok(parsed.description.length > 0)
  assert.ok(parsed.content.includes('Niubash'))
})

test('bundle metadata files exist and package.json exports them', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.ok(readFileSync(new URL('../icon.svg', import.meta.url), 'utf8').includes('<svg'))
  assert.ok(JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8')).meta.title)
  assert.ok(JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8')).meta.description)
})

test('refreshSkillDir pulls the current niu bundle', () => {
  const exe = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Niubash', 'niu.exe')
  if (!existsSync(exe)) return
  const dir = refreshSkillDir({ get: () => ({ niuOptions: { exe } }) })
  const parsed = parseFrontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'))
  assert.equal(parsed.name, 'niubash')
  assert.ok(existsSync(join(dir, 'references', 'quickref.md')))
  assert.ok(dir.includes('dsh-niu'))
})
