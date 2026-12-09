import { defineTool } from '@deepseek-ai/dsh-tools'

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
export const inject = ['tools', 'shell', 'jobs']