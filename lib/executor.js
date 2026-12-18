import { SandboxPwshExecutor } from '@deepseek-ai/dsh-pwsh-sandbox'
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

const BaseConfig = SandboxPwshExecutor.Config

function validateNiuConfig(input) {
  const base = BaseConfig['~standard'].validate(input ?? {})
  if (base.issues) return base
  const value = { ...base.value }
  const issues = []
  if (value.niuPath !== undefined && typeof value.niuPath !== 'string') issues.push({ message: 'niuPath must be a string' })
  if (value.niuArgs !== undefined && !(Array.isArray(value.niuArgs) && value.niuArgs.every((x) => typeof x === 'string'))) issues.push({ message: 'niuArgs must be an array of strings' })
  if (value.sandbox !== undefined && typeof value.sandbox !== 'boolean') issues.push({ message: 'sandbox must be a boolean' })
  if (value.enforceToolchain !== undefined && typeof value.enforceToolchain !== 'boolean') issues.push({ message: 'enforceToolchain must be a boolean' })
  if (value.policyPath !== undefined && typeof value.policyPath !== 'string') issues.push({ message: 'policyPath must be a string' })
  if (issues.length > 0) return { issues }
  return {
    value: {
      ...value,
      niuArgs: value.niuArgs ?? ['-c'],
      sandbox: value.sandbox === true,
      enforceToolchain: value.enforceToolchain !== false,
      policyPath: typeof value.policyPath === 'string' ? value.policyPath : './policy.json',
    },
  }
}

export const Config = {
  '~standard': { version: 1, vendor: 'dsh-niu', validate: validateNiuConfig },
}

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