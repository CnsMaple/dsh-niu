# dsh-niu 维护者笔记

给要改 `dsh-niu` 的 agent。面向用户的说明看 [README.md](README.md)；这里只记读代码看不出来、踩过才知道的事。

## 地图

- `cordis.patch.yml` 有 4 个 insert 行：`niu-executor`（`lib/executor.js`，`ctx.shell` 的 provider）、`niu-bash-tool`（`lib/niu-bash.js`，模型工具 `niu-bash`）、`niu-skill`（`lib/niu-skill.js`，内嵌 `niubash` skill）、`niu-tool-restrict`（`lib/niu-tool-restrict.js`，按 agent 遮 `pwsh`/`bash`）。同 patch 还禁用 `bash-sandbox` / `pwsh-sandbox` / `tool-bash` / `tool-pwsh`，启用 `tool-jobs`。
- `lib/executor.js`：`NiuExecutor extends SandboxPwshExecutor`；argv 是 `[niuPath, ...niuArgs, command]`（默认 `niu -c <command>`）；`enforceToolchain` 时 `checkPolicy` 读 `policy.json`。
- `lib/policy.js`：`checkPolicy` / `loadRules`（纯函数，无 DSH 依赖，`node:test` 可直接测）。
- `lib/shim.js`：`ensureShims(rules)` 写 `%LOCALAPPDATA%\dsh-niu\shim\` 的 PATH 垫片（npm/pip/python -m pip）和 `git-hooks/commit-msg`；`niu-bash` apply 时调一次，`dshEnv.PATH` 前置 shim、`GIT_CONFIG_*` 设 `core.hooksPath`。
- `lib/niu-bash.js`：`defineTool` 的 `niu-bash`，`ctx.tools.register` 注册。前台 `ctx.shell.resolve → execute → result`；后台 `ctx.jobs.start({ kind: 'niu-bash' })`。`workdir` 省略时用 `ctx.workingDirectory.ensure(exec.agent, exec.signal)` 拿会话工作区。
- `lib/niu-skill.js`：每次 activate 先跑 `niu skill install --target dir:<%LOCALAPPDATA%\dsh-niu\skill>`（`refreshSkillDir`），读取回的 `SKILL.md` frontmatter 并 `ctx.skills.register()`；`resourceBase` 指向取到的目录 —— **skill 内容跟已安装 niu 的版本走**，升级 niu 后重激活 `include:niu-skill` 就刷新。失败才回退仓库里的 `skill/niubash/` 快照。
- `skill/niubash/`：快照兜底（niu 1.5.6），不要手改；正常路径用 niu 自己吐的 bundle。
- `locale/en.json` + `locale/zh.json`、`icon.svg`：`meta.title` / `meta.description` 和图标，DSH 的 package-meta 不激活就通过 `./locale/*.json`、`./icon` 导出读取。改完要保留这些 exports 和 `files` 条目。
- `policy.json`：每条命令重新 `readFileSync`，改完即生效，不用 reload。
- `test/*.test.mjs`：`npm test`（11 条，node --test）：`plugin.test.mjs` 覆 policy/skill/metadata，`niu-tool-restrict.test.mjs` 用假 ctx 覆 restrict/guard。改对应文件就重跑。

装好后 desktop profile 有四个 entry：`include:niu-executor`、`include:niu-bash-tool`、`include:niu-skill`、`include:niu-tool-restrict`。

## 改完要走的闭环（做完才算完）

1. 改完先跑 `npm test`。
2. 只改 `lib/*.js` → `plugin_manager({ action: 'set_plugin', target: 'include:<id>', enabled: true })` 重新 import。返回 `changed:false` 时先 `enabled:false` 再 `enabled:true`。
3. 改 `cordis.patch.yml`（加/删 row）→ `plugin_manager({ action: 'set_bundle', target: 'dsh-niu', enabled: true })`，新 row 才会出现。
4. 换过 shell provider 后，`include:permission` 可能停在 failed 并报 “does not confine (no sandboxMode)”。把它 `enabled:false → true` 一次即可恢复。
5. 验收：`plugin_manager list_plugins` 里四个 niu entry 的 `fiberPhase === 'active'`、所有 enabled entry 无 failed；`run_code` 里 `await tools['niu-bash']({ description: 'smoke', command: 'echo ok; pwd; echo $BASH_VERSION' })` 得 `exitCode:0`、`cwd:D:\czy_temp`、`BASH=5.3.20(1)-release`，结果 `sandbox:{mode:'danger-full-access',denied:false,enforcement:'none'}`。

## 坑（都踩过）

- **依赖解析**：profile 安装的插件要 import 一个包，得把它写进 `peerDependencies`（DSH 的 runtime resolver 按 profile 的声明放行）。现在 peers 有 `@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-pwsh-sandbox`、`@deepseek-ai/dsh-shell`、`@deepseek-ai/dsh-jobs`、`@deepseek-ai/schemastery`。没声明的 `@deepseek-ai/dsh-llm` 会 `ERR_MODULE_NOT_FOUND`（所以别 import HarnessError，普通 Error 即可）。新增 import 前先把它加进 peerDependencies。
- **不许 override `sandboxMode`**：`SandboxPwshExecutor` 的 `get sandboxMode()` 返回 `this.mode`（来自 `ctx.sandboxPolicy.defaultMode`）。写回 undefined 会让 `@deepseek-ai/dsh-permission-presets` 在 activate 时抛 “the mounted bash executor does not confine (no sandboxMode)”。
- **不要 override `confine`**（它是 base 的 TS private）。base 的 `confine` 用 `this.argv(spec)`，我们 override `argv`/`niuArgv` 就够了；`sandbox:true` 走 `super.execute`。
- **注入了哪些服务**：`NiuExecutor.inject` 继承 `['subprocess','sandbox','sandboxPolicy']`——即使 `sandbox:false` 也要求它们在场。`niu-bash-tool` 是 `['tools','shell','jobs','workingDirectory']`，`niu-skill` 是 `['skills']`，`niu-tool-restrict` 是 `['agents','tools']`。
- **配置 schema 是原生 schemastery**：`lib/executor.js` 的 `Config = z.object(...)` 逐字复刻 PwshLocalExecutor.Config 的 7 个字段（含 `.volatile()`/default），再加 5 个 niu 字段（`niuPath` string、`niuArgs` string[] 默认 `['-c']`、`sandbox` 默认 true、`enforceToolchain` 默认 true、`policyPath` 默认 `'./policy.json'`，都带 `.description(...)`）。`static Config = Config`；有 `dict`，`Config.listConfigs` 能看到字段列表/标签。
- **`sandbox` 默认 true（已实测）**：`execute` 走 `super.execute(spec)` → `SandboxPwshExecutor.execute`。当前 profile 的 sandboxPolicy 是 `danger-full-access` → 再走 `super.execute`，结果 `sandbox:{mode:'danger-full-access',denied:false}`；把 policy 设成 `workspace-write`（我临时 probe 过 `ctx.sandboxPolicy.resolve({mode:'workspace-write'})`）会经 `this.confine`=`ctx.sandbox.confine(this.argv(spec),...)`，得 `{mode:'workspace-write',denied:false,enforcement:'partial'}`。`sandbox:false` 仍保留：走 `executeArgv`，结果 `enforcement:'none'`。
- **`get program()`** 返回 `{ dialect: 'bash', executable: this.niuOptions.exe }`，能力声明才是 bash/niu。
- **`lib/index.js` 是 barrel**；bundle 加载只看 `cordis.patch.yml` 的 row，不会 import 包根。
- **ptc agent preset 自带 tool-pwsh**：`@deepseek-ai/dsh-sdk-preset` 的 `ptc.patch.yml` 在 `preset-ptc.config.plugins` 里塞了 `@deepseek-ai/dsh-tool-pwsh`（win32 启用）和一个 win32 禁用的 tool-bash。这是 preset 嵌套的 row，顶层 cordis.patch 的 `- id: tool-pwsh disabled:true` 管不到；新会话（agentPreset: ptc）的 tool list 就同时出现 `pwsh` 和 `niu-bash`。照抄 fastsh 的解法：`lib/niu-tool-restrict.js` 遍历 `ctx.agents.list()`，并对 `agent/created` / `agent/disposed` 事件 `agent.ctx.tools.restrict({ deny: ['pwsh','bash'] })` 做 mask；再用 `ctx.tools.guard`（name==='pwsh'||'bash' → 一句提示）兜底。验过：`Object.keys(tools)` 里没有 pwsh/bash 了。
- **`checkPolicy` 只是文本先检，运行时另有硬拦**：文本层按 `; | && || 换行` 拆段，并递归看 `bash -c '...'`、`$(...)`、反引号（depth ≤ 3）；变量/间接引用仍可能骗过文本。`lib/shim.js` 的 PATH 垫片（`dshEnv.PATH` 前置）拦 npm/pip/python -m pip 的实际执行，`GIT_CONFIG_*` core.hooksPath 的 commit-msg hook 拦 `git commit`（连 `-F` 也拦）；正常命令不受影响（只是 PATH 多查一个目录）。

## 待办 / 缺口

- 无已知待办。性能确认够用，不再做直连 spawn 之类的优化。
