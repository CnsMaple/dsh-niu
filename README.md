# dsh-niu

> Maintaining this bundle? Read [AGENTS.md](AGENTS.md) first (reload loop, traps, latency numbers).

A Niubash-only DeepSeek Harness bundle. Unlike the earlier `ctx.shell`-only version, this bundle now registers a **self-describing model tool named `niu-bash`** and removes system-prompt injection entirely.

## What changes

- Disables first-party `bash-sandbox`, `pwsh-sandbox`, `tool-bash`, `tool-pwsh`.
- Enables `tool-jobs` so background tasks appear in DSH's job UI.
- Inserts `niu-executor` as the single `ctx.shell` provider: every command runs as `niu -c <command>`.
- Inserts `niu-bash` via `ctx.tools.register(defineTool(...))` with no `guidance` section.
- Bundles niu's own `niubash` skill (the `niu skill install` bundle) under `skill/niubash/` and registers it at runtime via `ctx.skills.register()` (`niu-skill` row, injects `skills`).
- Ships display metadata (`locale/en.json`, `locale/zh.json` → `meta.title` / `meta.description`) and `icon.svg` through the `./locale/*.json` and `./icon` exports.

The model-facing tool is `niu-bash`; built-in `bash` and `pwsh` tools are disabled.

## Files

| File | Purpose |
| --- | --- |
| `cordis.patch.yml` | Disables first-party shell tools/providers, inserts the executor and custom tool. |
| `lib/executor.js` | `ctx.shell` provider that executes `niu -c <command>`; wraps the inherited `sandboxMode`-based Config with its niu options. |
| `lib/policy.js` | `checkPolicy` / `loadRules` (pure, node:test-able): npm→pnpm, pip→uv, Conventional Commits. |
| `lib/niu-bash.js` | Registered `niu-bash` tool with schema, description, foreground/background execution. |
| `lib/niu-skill.js` | Registers the bundled `niubash` skill from `skill/niubash/SKILL.md` via `ctx.skills.register()`. |
| `skill/niubash/` | The niubash skill bundle (SKILL.md + references) from `niu skill install`. |
| `policy.json` | Editable pnpm / uv / Conventional Commits rules and messages. |
| `locale/en.json`, `locale/zh.json` | `meta.title` / `meta.description` display metadata. |
| `icon.svg` | Bundle icon (terminal glyph, 36×36 SVG). |
| `test/plugin.test.mjs` | `npm test` — node:test suite for policy, skill parsing, metadata. |
| `README.md` | This document. |
| `AGENTS.md` | Agent-facing maintenance notes: reload loop, dependency-resolution traps, measured latency. |

## Executor configuration

Configured on the `niu-executor` row:

| Option | Default | Meaning |
| --- | --- | --- |
| `niuPath` | installed `niu.exe` | Niubash executable; no download or bundling. |
| `niuArgs` | `['-c']` | Argv prefix; the command is appended last. |
| `sandbox` | `false` | Whether `ctx.sandbox` confines commands. Off means direct host execution. |
| `enforceToolchain` | `true` | Enable policy checks before spawning. |
| `policyPath` | `./policy.json` | Path to the rule file; absolute or relative to the bundle root. |

The inherited first-party executor budgets (`timeoutMs`, `maxTimeoutMs`, `maxOutputBytes`, `maxSpillBytes`, `graceMs`) still apply.

## `niu-bash` tool configuration

Configured on the `niu-bash-tool` row:

| Option | Default | Meaning |
| --- | --- | --- |
| `enableRunInBackground` | `true` | Advertise `run_in_background`; when true the task is registered with `ctx.jobs`. |
| `outputLimitBytes` | `64000` | DSH job output ring size. |
| `allowParallel` | `false` | Whether calls may overlap sibling tool calls. Shell commands are exclusive by default. |

## Tool parameters

| Parameter | Required | Meaning |
| --- | --- | --- |
| `description` | yes | Short human-readable description shown in the tool-call UI. |
| `command` | yes | Bash command executed by Niubash. |
| `workdir` | no | Absolute working directory; omitted uses the current session workspace resolved by DSH. |
| `timeoutMs` | no | Cooperative timeout, capped by the executor. |
| `run_in_background` | no | Return immediately with a DSH job id instead of waiting. |

## Background tasks

When `run_in_background: true`, the tool starts a `ctx.jobs` job of kind `niu-bash`, pumps process output into the job ring, and maps `job_kill` to the process's `kill()`. Use `job_output` to collect output and `job_kill` to stop it.

## Policy rules

`policy.json` is read on each command, so edits take effect immediately without reload:

```json
{
  "version": 1,
  "rules": {
    "npm": { "enabled": true, "commands": ["npm"], "message": "..." },
    "pip": { "enabled": true, "commands": ["pip", "pip3"], "moduleCommands": [{ "commands": ["python", "python3", "py"], "argument": "pip" }], "message": "..." },
    "commit": { "enabled": true, "types": ["feat", "fix"], "requireEnglish": true, "message": "..." }
  }
}
```

Set `enforceToolchain: false` on the executor row to disable all three checks without deleting the file.

## Skill

The bundle ships the `niubash` skill (same content as `niu skill install`, from the installed niu 1.5.6) in `skill/niubash/` — `SKILL.md` plus `references/`. The `niu-skill` row registers it at runtime with `ctx.skills.register()`; `resourceBase` is the `skill/niubash/` directory so its relative references resolve. The tool description tells the model to load the `niubash` skill for details. No system prompt section is registered by this bundle.

## Install / update

Install this bundle from its repository with the DSH plugin manager. Uses the already-installed niu; does not download or bundle an executable.

Repository: https://github.com/CnsMaple/dsh-niu

## Version

Bundle `0.6.1`; requires DSH `^0.3.0-rc.4` (`engines.dsh`); target Niubash uses the installed `niu.exe`.
