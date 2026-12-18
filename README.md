# dsh-niu

> Maintaining this bundle? Read [AGENTS.md](AGENTS.md) first (reload loop, traps, latency numbers).

A Niubash-only DeepSeek Harness bundle. Unlike the earlier `ctx.shell`-only version, this bundle now registers a **self-describing model tool named `niu-bash`** and removes system-prompt injection entirely.

## What changes

- Disables first-party `bash-sandbox`, `pwsh-sandbox`, `tool-bash`, `tool-pwsh`.
- Enables `tool-jobs` so background tasks appear in DSH's job UI.
- Inserts `niu-executor` as the single `ctx.shell` provider: every command runs as `niu -c <command>`.
- Inserts `niu-bash` via `ctx.tools.register(defineTool(...))` with no `guidance` section.
- Pulls niu's own `niubash` skill out of the installed niu at activation (`niu skill install --target dir:<LOCALAPPDATA>/dsh-niu/skill`) and registers it via `ctx.skills.register()` (`niu-skill` row, injects `skills`). It follows the niu version; `skill/niubash/` is only a fallback snapshot.
- Ships display metadata (`locale/en.json`, `locale/zh.json` → `meta.title` / `meta.description`) and `icon.svg` through the `./locale/*.json` and `./icon` exports.

The model-facing tool is `niu-bash`; built-in `bash` and `pwsh` tools are disabled. The ptc agent preset mounts its own nested `tool-pwsh`; `niu-tool-restrict` masks `pwsh`/`bash` per agent (ctx.agents + `agent.ctx.tools.restrict`) and guards calls.

## Files

| File | Purpose |
| --- | --- |
| `cordis.patch.yml` | Disables first-party shell tools/providers, inserts the executor and custom tool. |
| `lib/executor.js` | `ctx.shell` provider that executes `niu -c <command>`; wraps the inherited `sandboxMode`-based Config with its niu options. |
| `lib/policy.js` | `checkPolicy` / `loadRules` (pure, node:test-able): npm→pnpm, pip→uv, Conventional Commits. |
| `lib/shim.js` | Runtime enforcement: PATH shims (`%LOCALAPPDATA%\dsh-niu\shim\npm|pip|python`) via `dshEnv.PATH`, and a `commit-msg` hook via `GIT_CONFIG_* core.hooksPath`. |
| `lib/niu-bash.js` | Registered `niu-bash` tool with schema, description, foreground/background execution. |
| `lib/niu-skill.js` | Refreshes the skill from the installed niu (`niu skill install` → `%LOCALAPPDATA%\dsh-niu\skill`) and registers it via `ctx.skills.register()`; falls back to `skill/niubash/`. |
| `lib/niu-tool-restrict.js` | Masks the preset's nested `pwsh`/`bash` tools per agent (`agent.ctx.tools.restrict`) and adds a `ctx.tools.guard` backstop. |
| `skill/niubash/` | Fallback snapshot of the niubash skill (SKILL.md + references) from niu 1.5.6. |
| `policy.json` | Editable pnpm / uv / Conventional Commits rules and messages. |
| `locale/en.json`, `locale/zh.json` | `meta.title` / `meta.description` display metadata. |
| `icon.svg` | Bundle icon (terminal glyph, 36×36 SVG). |
| `test/plugin.test.mjs`, `test/niu-tool-restrict.test.mjs` | `npm test` — node:test suites: policy, skill parsing, metadata; restrict/guard with a stub ctx. |
| `README.md` | This document. |
| `AGENTS.md` | Agent-facing maintenance notes: reload loop, dependency-resolution traps. |

## Executor configuration

Configured on the `niu-executor` row:

| Option | Default | Meaning |
| --- | --- | --- |
| `niuPath` | installed `niu.exe` | Niubash executable; no download or bundling. |
| `niuArgs` | `['-c']` | Argv prefix; the command is appended last. |
| `sandbox` | `true` | Whether `ctx.sandbox` confines commands (default on; `danger-full-access` policy passes through, `workspace-write`/`read-only` confine via `ctx.sandbox.confine`). |
| `enforceToolchain` | `true` | Enable policy checks before spawning. |
| `policyPath` | `./policy.json` | Path to the rule file; absolute or relative to the bundle root. |

The inherited first-party executor budgets (`timeoutMs`, `maxTimeoutMs`, `maxOutputBytes`, `maxSpillBytes`, `graceMs`) still apply. All options are declared in the native Schemastery `Config` (with descriptions), so they appear in the Settings field list.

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

The text check (`checkPolicy`) is only the fast pre-check. For bypasses through variable indirection, `lib/shim.js` adds runtime enforcement: PATH shims for `npm`/`pip`/`python -m pip` (prepended to `dshEnv.PATH`) and a `commit-msg` hook via `GIT_CONFIG_*` `core.hooksPath` (also catches `git commit -F`, which the text parser skips). Normal commands are unaffected (one extra PATH directory lookup only).

## Skill

The bundle pulls the `niubash` skill from the installed niu at activation: the `niu-skill` row runs `niu skill install --target dir:<%LOCALAPPDATA%>/dsh-niu/skill`, reads the refreshed `SKILL.md` + `references/` from there, and registers it with `ctx.skills.register()` (that directory is `resourceBase`, so relative references resolve). The skill follows the niu version — after upgrading niu, reload `include:niu-skill`. If the niu call fails, it falls back to the `skill/niubash/` snapshot. The tool description tells the model to load the `niubash` skill for details. No system prompt section is registered by this bundle.

## Install / update

Install this bundle from its repository with the DSH plugin manager. Uses the already-installed niu; does not download or bundle an executable.

Repository: https://github.com/CnsMaple/dsh-niu

## Version

Bundle `0.7.0`; requires DSH `^0.3.0-rc.4` (`engines.dsh`); target Niubash uses the installed `niu.exe`.
