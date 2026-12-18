import { SandboxPwshExecutor } from '@deepseek-ai/dsh-pwsh-sandbox'
import z from '@deepseek-ai/schemastery'
import { checkPolicy, loadRules } from './policy.js'
import { homedir } from 'node:os'
import { access } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_NIU = process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'Niubash', 'niu.exe')
  : 'niu'

function resolveNiu(configured) {
  if (typeof configured === 'string' && configured.length > 0) {
    return isAbsolute(configured) ? configured : resolve(PLUGIN_ROOT, configured)
  }
  return DEFAULT_NIU
}

function normalizeArgs(value) {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : ['-c']
}

export const Config = z.object({
  cwd: z.string().volatile(),
  timeoutMs: z.number().default(120_000).volatile(),
  maxTimeoutMs: z.number().default(600_000).volatile(),
  maxOutputBytes: z.number().default(64_000).volatile(),
  maxSpillBytes: z.number().default(64 * 1024 * 1024).volatile(),
  graceMs: z.number().default(3_000).volatile(),
  pwshPath: z.string().volatile(),
  niuPath: z.string().description('Path to niu.exe; default: %LOCALAPPDATA%\\Programs\\Niubash\\niu.exe'),
  niuArgs: z.array(z.string()).default(['-c']).description('Arguments placed before the command (default: -c)'),
  sandbox: z.boolean().default(false).description('Confine commands through ctx.sandbox (same as pwsh-sandbox)'),
  enforceToolchain: z.boolean().default(true).description('Check the command against policy.json before running'),
  policyPath: z.string().default('./policy.json').description('Path to the policy rules file; relative to the bundle root'),
})

export const name = 'niu-executor'
export const inject = [...SandboxPwshExecutor.inject]

export class NiuExecutor extends SandboxPwshExecutor {
  static inject = [...SandboxPwshExecutor.inject]
  static Config = Config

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
    if (this.niuOptions.sandbox !== true) {
      const handle = await this.executeArgv(spec, this.niuArgv(spec.command))
      return NiuExecutor.decorateResult(handle, (result) => ({
        ...result,
        sandbox: { mode: 'danger-full-access', denied: false, enforcement: 'none' },
      }))
    }
    return super.execute(spec)
  }
}

export default NiuExecutor