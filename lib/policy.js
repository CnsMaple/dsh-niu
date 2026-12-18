import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

export const DEFAULT_RULES = {
  npm: {
    enabled: true,
    commands: ['npm'],
    message: '本机 Node 包管理只用 pnpm（规则：Node/NPM 一律用 PNPM，全局工具也通过 pnpm 安装）。请改用 pnpm 的对应命令，例如 pnpm add / pnpm install / pnpm dlx。'
  },
  pip: {
    enabled: true,
    commands: ['pip', 'pip3'],
    moduleCommands: [{ commands: ['python', 'python3', 'py'], argument: 'pip' }],
    message: '本机 Python 依赖只用 uv 管理（规则：Python 相关工具一律用 UV，依赖装在项目虚拟环境里）。请改用 uv pip install <pkg> 或 uv add <pkg>，不要用全局 pip。'
  },
  commit: {
    enabled: true,
    types: ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'],
    requireEnglish: true,
    message: 'git commit message 必须是英文，并符合 Conventional Commits 1.0.0：type(scope): subject，type 取 feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert，subject 用祈使语气、小写开头、结尾不加句号。',
    nonEnglishMessage: ' 这次的消息含有非英文字符。',
    formatMessage: ' 这次的主题行不符合格式：'
  }
}

const NON_ENGLISH = /[^\x00-\x7F]/

function ruleOf(rules, name) {
  return { ...DEFAULT_RULES[name], ...(rules?.[name] ?? {}) }
}

export function loadRules(configuredPath) {
  const path = typeof configuredPath === 'string' && configuredPath.length > 0
    ? (isAbsolute(configuredPath) ? configuredPath : resolve(PLUGIN_ROOT, configuredPath))
    : join(PLUGIN_ROOT, 'policy.json')
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    return raw.rules && typeof raw.rules === 'object' ? raw.rules : raw
  } catch {
    return DEFAULT_RULES
  }
}

function baseName(token) {
  return String(token).replace(/^["']|["']$/g, '').replace(/^.*[\\/]/, '').replace(/\.(cmd|exe|ps1|bat)$/i, '').toLowerCase()
}

export function gitCommitMessages(segment) {
  const tokens = segment.split(/\s+/)
  let i = 1
  while (i < tokens.length) {
    const t = tokens[i]
    if (t === '-C' || t === '-c' || t === '--git-dir' || t === '--work-tree' || t === '--namespace') { i += 2; continue }
    if (t.startsWith('-')) { i += 1; continue }
    break
  }
  if (baseName(tokens[i] || '') !== 'commit') return null
  const messages = []
  const re = /(^|\s)(?:-[A-Za-z]*m[A-Za-z]*|--message)(?:=|\s+)(?:"([^"]*)"|'([^']*)'|([^\s]+))/g
  let m
  while ((m = re.exec(segment)) !== null) messages.push(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4])
  return messages
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function innerCommands(segment) {
  const inner = []
  const wrapper = /(?:^|[\s;&|(])(?:bash|sh|zsh|dash|ksh|cmd|pwsh|powershell)(?:\.exe)?\s+(?:[^\s;&|]+\s+)*(?:-[a-zA-Z]*c|\/c)\s+(?:"([^"]*)"|'([^']*)'|(.+)$)/i
  const w = wrapper.exec(segment)
  if (w !== null) inner.push(w[1] ?? w[2] ?? w[3])
  for (const m of segment.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) inner.push(m[1] ?? m[2])
  return inner
}

export function checkPolicy(command, rules, depth = 0) {
  const npm = ruleOf(rules, 'npm')
  const pip = ruleOf(rules, 'pip')
  const commit = ruleOf(rules, 'commit')
  for (const segment of command.split(/[\n;]|&&|\|\||\|/).map((s) => s.trim()).filter(Boolean)) {
    if (depth < 3) {
      for (const inner of innerCommands(segment)) {
        const hit = checkPolicy(inner, rules, depth + 1)
        if (hit !== undefined) return hit
      }
    }
    const s = segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '').replace(/^(?:&\s+|call\s+|sudo\s+|env\s+)/i, '')
    const first = baseName(s.split(/\s+/)[0] || '')
    if (npm.enabled !== false && (npm.commands ?? []).some((c) => baseName(c) === first)) return npm.message
    if (pip.enabled !== false) {
      if ((pip.commands ?? []).some((c) => baseName(c) === first)) return pip.message
      for (const mod of pip.moduleCommands ?? []) {
        const names = (mod.commands ?? []).map((c) => baseName(c))
        if (names.includes(first) && new RegExp('\\s+-m\\s+' + escapeRegExp(mod.argument || '') + '\\b', 'i').test(s)) return pip.message
      }
    }
    if (commit.enabled !== false && first === 'git') {
      const messages = gitCommitMessages(s)
      if (messages && messages.length > 0) {
        if (commit.requireEnglish !== false && messages.some((msg) => NON_ENGLISH.test(msg))) return commit.message + (commit.nonEnglishMessage ?? '')
        const types = commit.types && commit.types.length > 0 ? commit.types : DEFAULT_RULES.commit.types
        const re = new RegExp('^(' + types.map(escapeRegExp).join('|') + ')(\\([^)\\r\\n]+\\))?!?: .+')
        if (!re.test(messages[0])) return commit.message + (commit.formatMessage ?? '') + messages[0]
      }
    }
  }
  return undefined
}
