import { delimiter, isAbsolute, resolve as resolvePath } from 'node:path'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { ensureShims, GIT_HOOKS_ROOT, SHIM_ROOT } from './shim.js'
import { loadRules } from './policy.js'

export const Config = z.object({
  enableRunInBackground: z.boolean().default(true).description('Advertise run_in_background; the task is registered with ctx.jobs.'),
  outputLimitBytes: z.number().default(64000).description('DSH job output ring size.'),
  allowParallel: z.boolean().default(false).description('Whether calls may overlap sibling tool calls.'),
})

const DESCRIPTION = [
  'Execute a command with Niubash (`niu -c <command>`) and return stdout/stderr. The tool name is `niu-bash`, but the command language is GNU Bash 5.3 semantics via the native Windows Niubash engine (rubash), not PowerShell, CMD, WSL, Git Bash, or MSYS.',
  'Write Bash syntax, not PowerShell: use `$NAME` not `$env:NAME`, `&&`/`||`, `2>/dev/null`, `$(cmd)` and Bash quoting. Handing a command to another shell is refused.',
  'Each call runs in a fresh non-interactive process; `cd`, variables, aliases and exports do not persist between calls. Pass `workdir` instead of `cd` when you need a different directory, and let DSH resolve the session workspace when it is omitted.',
  'Load the `niubash` skill when you need the command inventory, path contract, WPM package management, or rc/plugin details. Common Unix tools are supplied by WinuxCmd; check an unfamiliar name with `command -v`.',
  'Use `run_in_background: true` for long commands; the task appears in DSH jobs and can be stopped with `job_kill`. Non-zero exits are reported as `[exit code: N]`; truncated output is saved to a spill path.',
  'Provide `description` before `command` in the arguments. Before any delete or move, verify the resolved absolute target path is the intended one; never run it against a computed path you have not checked.',
  'Exit codes are preserved: 0 success, 127 unknown program, and command failures are reported rather than refused.'
].join(' ')

const COMMAND_PARAM = 'The Bash command to execute. Niubash parses it with GNU Bash semantics on native Windows; do not use PowerShell or CMD syntax.'
const DESCRIPTION_PARAM = 'Short human-readable description of what this command does; shown in the tool call UI.'
const WORKDIR_PARAM = 'Working directory. Omit to use the current session workspace resolved by DSH; pass an absolute path only when overriding it.'
const TIMEOUT_PARAM = 'Optional cooperative timeout in milliseconds; the executor caps it.'
const BACKGROUND_PARAM = 'Run in the background and return a DSH job id immediately; collect with job_output and stop with job_kill.'

export const name = 'niu-bash-tool'
export const inject = ['tools', 'shell', 'jobs', 'workingDirectory']


function streamText(output) {
  if (!output.truncated) return output.text
  return output.text + '\n[output truncated; full output: ' + (output.spillPath ?? '(unavailable)') + ']'
}

function renderForeground(result) {
  const out = streamText(result.stdout)
  const err = streamText(result.stderr)
  let body = out
  if (err.length > 0) {
    if (body.length > 0 && !body.endsWith('\n')) body += '\n'
    body += '[stderr]\n' + err
  }
  if (body.length === 0) body = '(no output)'
  const markers = []
  if (result.sandbox?.denied) markers.push('[sandbox: file access denied under ' + result.sandbox.mode + ' mode]')
  if (result.timedOut) markers.push('[timed out after ' + result.timeoutMs + 'ms]')
  if (result.stopped !== undefined) markers.push('[stopped: ' + result.stopped + ']')
  if (result.signal !== null) markers.push('[killed by signal: ' + result.signal + ']')
  else if (result.exitCode !== 0) markers.push('[exit code: ' + result.exitCode + ']')
  if (markers.length === 0) return body
  if (!body.endsWith('\n')) body += '\n'
  return body + markers.join('\n')
}

function canonicalResult(result, cwd, stopped) {
  const stream = (s) => ({
    text: s.text,
    truncated: s.truncated,
    ...(s.spillPath !== undefined ? { spillPath: s.spillPath } : {}),
  })
  return {
    kind: 'foreground',
    cwd,
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    aborted: result.aborted,
    ...(stopped !== undefined ? { stopped } : {}),
    timeoutMs: result.timeoutMs,
    stdout: stream(result.stdout),
    stderr: stream(result.stderr),
    ...(result.sandbox !== undefined
      ? { sandbox: {
          mode: result.sandbox.mode,
          denied: result.sandbox.denied,
          ...(result.sandbox.enforcement !== undefined ? { enforcement: result.sandbox.enforcement } : {}),
          ...(result.sandbox.runnerFailed !== undefined ? { runnerFailed: result.sandbox.runnerFailed } : {}),
        } }
      : {}),
  }
}

function resolveWorkdir(modelWorkdir, sessionCwd) {
  if (modelWorkdir === undefined) return sessionCwd
  if (sessionCwd !== undefined && !isAbsolute(modelWorkdir)) return resolvePath(sessionCwd, modelWorkdir)
  return modelWorkdir
}

function toolAborted() {
  const error = new Error('tool call aborted')
  error.name = 'AbortError'
  return error
}

function processSources(proc) {
  const source = (channel) => ({
    channel,
    read: (fromByte) => {
      const live = proc()
      return live === undefined ? { text: '', nextOffset: fromByte, lossy: false } : live.observed[channel].readFrom(fromByte)
    },
  })
  return [source('stdout'), source('stderr')]
}

function processOutcome(proc) {
  return proc.status === 'killed'
    ? { status: 'killed', detail: proc.signal !== null ? 'signal: ' + proc.signal : 'killed before exit' }
    : { status: 'completed', detail: 'exit code: ' + (proc.exitCode ?? 0), exitCode: proc.exitCode ?? 0 }
}

function processJob(start, outcome) {
  const controller = new AbortController()
  let process
  let failure
  const done = (async () => {
    try {
      process = await start(controller.signal)
      try {
        if (controller.signal.aborted) process.kill()
      } finally {
        await process.done
      }
      return outcome(process)
    } catch (error) {
      const killed = controller.signal.aborted && process === undefined
      if (!killed) failure = { error }
      return {
        status: killed ? 'killed' : 'failed',
        detail: error instanceof Error ? error.message : String(error),
      }
    }
  })()
  return {
    cancel: (reason) => {
      if (controller.signal.aborted) return
      controller.abort(reason)
      process?.kill()
    },
    done,
    failure: () => failure,
  }
}

export function apply(ctx, config = {}) {
  const backgroundEnabled = config.enableRunInBackground ?? true
  const allowParallel = config.allowParallel === true
  const outputLimitBytes = config.outputLimitBytes ?? 64000
  try { ensureShims(loadRules(ctx.get('shell')?.niuOptions?.policyPath)) } catch {}

  const niuBashTool = (jobs) => {
    const background = jobs !== undefined && backgroundEnabled

    const startJob = (registry, args, exec, spec) => {
      let proc
      let stopped
      let hooks
      const id = registry.start({
        kind: 'niu-bash',
        label: args.command,
        toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
        ...(exec.agent !== undefined ? { owner: exec.agent.id } : {}),
        outputLimitBytes,
        output: processSources(() => proc),
        run: () => {
          const job = processJob(
            async (signal) => {
              proc = await ctx.shell.execute({ ...spec, signal })
              return proc
            },
            (started) => processOutcome(started),
          )
          hooks = job
          return {
            done: job.done,
            cancel: (reason) => {
              stopped = reason
              job.cancel(reason)
            },
          }
        },
      })
      return { id, process: () => proc, stopped: () => stopped, failure: () => hooks?.failure() }
    }

    return defineTool({
      name: 'niu-bash',
      description: DESCRIPTION,
      parameters: {
        description: { type: 'string', required: true, description: DESCRIPTION_PARAM },
        command: { type: 'string', required: true, description: COMMAND_PARAM },
        timeoutMs: { type: 'number', description: TIMEOUT_PARAM },
        workdir: { type: 'string', description: WORKDIR_PARAM },
        ...(background ? { run_in_background: { type: 'boolean', description: BACKGROUND_PARAM } } : {}),
      },
      output: {
        schema: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', required: true, const: 'background' },
                jobId: { type: 'string', required: true },
                cwd: { type: 'string', required: true },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', required: true, const: 'foreground' },
                cwd: { type: 'string', required: true },
                exitCode: { required: true, oneOf: [{ type: 'integer' }, { type: 'null' }] },
                signal: { required: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
                timedOut: { type: 'boolean', required: true },
                aborted: { type: 'boolean', required: true },
                stopped: { type: 'string' },
                timeoutMs: { type: 'number', required: true },
                stdout: {
                  type: 'object',
                  additionalProperties: false,
                  required: true,
                  properties: {
                    text: { type: 'string', required: true },
                    truncated: { type: 'boolean', required: true },
                    spillPath: { type: 'string' },
                  },
                },
                stderr: {
                  type: 'object',
                  additionalProperties: false,
                  required: true,
                  properties: {
                    text: { type: 'string', required: true },
                    truncated: { type: 'boolean', required: true },
                    spillPath: { type: 'string' },
                  },
                },
                sandbox: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    mode: { type: 'string', required: true },
                    denied: { type: 'boolean', required: true },
                    enforcement: { type: 'string' },
                    runnerFailed: { type: 'boolean' },
                  },
                },
              },
            },
          ],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.kind === 'background'
            ? 'started background job ' + value.jobId
            : renderForeground(value),
        }],
        presentationMeta: (_args, value) => ({ cwd: value.cwd }),
      },
      ...(allowParallel ? { isConcurrencySafe: () => true } : {}),
      async execute(args, exec) {
        if (args.command.trim().length === 0) throw new ToolArgsError(['invalid command: expected a non-empty string'])
        if (args.description.trim().length === 0) throw new ToolArgsError(['invalid description: expected a non-empty string'])
        if (args.timeoutMs !== undefined && (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0)) {
          throw new ToolArgsError(['invalid timeoutMs: expected a positive number, got ' + JSON.stringify(args.timeoutMs)])
        }
        const sessionCwd = exec.agent === undefined ? undefined : await ctx.workingDirectory.ensure(exec.agent, exec.signal)
        const workdir = resolveWorkdir(args.workdir, sessionCwd)
        const shellEnv = ctx.get('shellEnv')
        const dshEnv = shellEnv !== undefined ? { ...shellEnv.collect(exec) } : {}
        const basePath = dshEnv.PATH ?? dshEnv.Path ?? process.env.PATH ?? process.env.Path ?? ''
        dshEnv.PATH = SHIM_ROOT + delimiter + basePath
        const gitCount = Number(dshEnv.GIT_CONFIG_COUNT ?? process.env.GIT_CONFIG_COUNT ?? 0)
        dshEnv.GIT_CONFIG_COUNT = String(gitCount + 1)
        dshEnv['GIT_CONFIG_KEY_' + gitCount] = 'core.hooksPath'
        dshEnv['GIT_CONFIG_VALUE_' + gitCount] = GIT_HOOKS_ROOT.split('\\').join('/')
        const request = {
          command: args.command,
          ...(workdir !== undefined ? { workdir } : {}),
          ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
          dshEnv,
        }
        if (args.run_in_background === true) {
          if (!background) {
            throw new ToolContextUnavailableError('background jobs unavailable: enableRunInBackground is false or ctx.jobs is missing')
          }
          if (exec.signal.aborted) throw toolAborted()
          const spec = ctx.shell.resolve({ ...request, onExpiry: 'none' })
          const attached = startJob(jobs, args, exec, spec)
          return { kind: 'background', jobId: attached.id, cwd: spec.workdir }
        }
        const spec = ctx.shell.resolve({ ...request, signal: exec.signal })
        const result = await (await ctx.shell.execute(spec)).result()
        if (result.aborted) throw toolAborted()
        return canonicalResult(result, spec.workdir)
      },
    })
  }

  ctx.tools.register(niuBashTool(ctx.get('jobs')))
}
