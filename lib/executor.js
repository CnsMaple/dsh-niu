import { SandboxPwshExecutor } from '@deepseek-ai/dsh-pwsh-sandbox'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { access } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_NIU = process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'Niubash', 'niu.exe')
  : 'niu'

const DEFAULT_RULES = {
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

const CONVENTIONAL = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)\r\n]+\))?!?: .+/
const NON_ENGLISH = /[^\x00-\x7F]/

function ruleOf(rules, name) {
  return { ...DEFAULT_RULES[name], ...(rules?.[name] ?? {}) }
}

function loadRules(configuredPath) {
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

function gitCommitMessages(segment) {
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

function checkPolicy(command, rules) {
  const npm = ruleOf(rules, 'npm')
  const pip = ruleOf(rules, 'pip')
  const commit = ruleOf(rules, 'commit')
  for (const segment of command.split(/[\n;]|&&|\|\||\|/).map((s) => s.trim()).filter(Boolean)) {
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

function resolveNiu(configured) {
  if (typeof configured === 'string' && configured.length > 0) {
    return isAbsolute(configured) ? configured : resolve(PLUGIN_ROOT, configured)
  }
  return DEFAULT_NIU
}

function normalizeArgs(value) {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : ['-c']
}

export const name = 'niu-executor'
export const inject = [...SandboxPwshExecutor.inject]

export class NiuExecutor extends SandboxPwshExecutor {
  static inject = [...SandboxPwshExecutor.inject]

  get program() {
    return { dialect: 'bash', executable: this.niuOptions.exe }
  }

  constructor(ctx, config = {}) {
    const source = config ?? {}
    super(ctx, source)
    this.niuOptions = {
      exe: resolveNiu(source.niuPath),
      args: normalizeArgs(source.niuArgs),
      sandbox: source.sandbox === true,
      enforceToolchain: source.enforceToolchain !== false,
      policyPath: source.policyPath,
    }
  }

  niuArgv(command) {
    return [this.niuOptions.exe, ...this.niuOptions.args, command]
  }

  argv(spec) {
    return this.niuArgv(spec.command)
  }

  confine(subject, policy, signal) {
    const command = typeof subject === 'string' ? subject : subject.command
    const argv = this.niuArgv(command)
    if (this.niuOptions.sandbox === true) return this.ctx.sandbox.confine(argv, policy, signal)
    return { argv, enforcement: 'none', denialSignatures: [], runnerFailureRules: [] }
  }

  async execute(spec) {
    try {
      await access(this.niuOptions.exe)
    } catch {
      throw new Error('dsh-niu: niu executable not found at ' + this.niuOptions.exe)
    }
    if (this.niuOptions.enforceToolchain) {
      const denial = checkPolicy(spec.command, loadRules(this.niuOptions.policyPath))
      if (denial !== undefined) throw new Error(denial)
    }
    const policy = spec.sandboxPolicy
    if (this.niuOptions.sandbox !== true) {
      const handle = await this.executeArgv(spec, this.niuArgv(spec.command))
      return NiuExecutor.decorateResult(handle, (result) => ({
        ...result,
        sandbox: policy === undefined ? { mode: 'danger-full-access', denied: false } : { mode: policy.mode, denied: false },
      }))
    }
    return super.execute(spec)
  }
}

export default NiuExecutor