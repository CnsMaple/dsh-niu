import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadRules } from './policy.js'

export const SHIM_ROOT = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'dsh-niu', 'shim')
export const GIT_HOOKS_ROOT = join(dirname(SHIM_ROOT), 'git-hooks')

function sq(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'"
}

function writeScript(name, content) {
  const path = join(SHIM_ROOT, name)
  try { if (readFileSync(path, 'utf8') === content) return } catch {}
  writeFileSync(path, content)
}

function writeScript2(path, content) {
  try { if (readFileSync(path, 'utf8') === content) return } catch {}
  writeFileSync(path, content)
}

function realPython() {
  const path = process.env.PATH ?? process.env.Path ?? ''
  for (const dir of path.split(';')) {
    if (dir.length === 0 || dir === SHIM_ROOT) continue
    for (const name of ['python.exe', 'python3.exe', 'python.cmd']) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

export function ensureShims(rules) {
  const rr = rules ?? loadRules()
  const npm = rr.npm ?? {}
  const pip = rr.pip ?? {}
  mkdirSync(SHIM_ROOT, { recursive: true })
  const wanted = new Set()
  const blocked = (names, message) => {
    for (const name of names) {
      wanted.add(name)
      writeScript(name, '#!/usr/bin/env bash\nprintf \'%s\\n\' ' + sq(message) + ' >&2\nexit 1\n')
    }
  }
  if (npm.enabled !== false) blocked(npm.commands ?? [], npm.message ?? 'use pnpm instead of npm')
  if (pip.enabled !== false) blocked(pip.commands ?? [], pip.message ?? 'use uv instead of pip')
  const py = realPython()
  if (pip.enabled !== false && py !== undefined) {
    for (const mod of pip.moduleCommands ?? []) {
      const argument = String(mod.argument ?? 'pip')
      for (const name of mod.commands ?? []) {
        wanted.add(name)
        writeScript(name, [
          '#!/usr/bin/env bash',
          'case " $* " in',
          '  *" -m ' + argument + ' "*|*" -m' + argument + ' "*) printf \'%s\\n\' ' + sq(pip.message ?? 'use uv instead of pip') + ' >&2; exit 1;;',
          'esac',
          'exec ' + sq(py) + ' "$@"',
          '',
        ].join('\n'))
      }
    }
  }
  try {
    for (const entry of readdirSync(SHIM_ROOT)) {
      if (!wanted.has(entry)) { try { writeFileSync(join(SHIM_ROOT, entry), '') } catch {} }
    }
  } catch {}
  const commit = rr.commit ?? {}
  if (commit.enabled !== false) {
    mkdirSync(GIT_HOOKS_ROOT, { recursive: true })
    const types = (commit.types && commit.types.length ? commit.types : ['feat','fix','docs','style','refactor','perf','test','build','ci','chore','revert']).map((t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    const message = String(commit.message ?? 'Conventional Commits required') + String(commit.formatMessage ?? ' (bad format: ')
    const nonEnglish = String(commit.message ?? '') + String(commit.nonEnglishMessage ?? '')
    const hook = [
      '#!/usr/bin/env bash',
      'line=$(grep -v "^#" "$1" | sed "/^[[:space:]]*$/d" | head -n 1)',
      commit.requireEnglish !== false ? 'if LC_ALL=C grep -q "[^ -~' + '\t' + ']" <<<"$line"; then printf "%s\\n" ' + sq(nonEnglish) + ' >&2; exit 1; fi' : '',
      'if ! grep -Eq ' + sq('^(' + types + ')(\\([^)]+\\))?!?: .+') + ' <<<"$line"; then printf "%s\\n" ' + sq(message) + '"$line" >&2; exit 1; fi',
      '',
    ].filter((x) => x !== '').join('\n')
    writeScript2(join(GIT_HOOKS_ROOT, 'commit-msg'), hook)
  }
  return SHIM_ROOT
}
