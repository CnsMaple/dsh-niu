# dsh-niu 维护者笔记

给要改 `dsh-niu` 的 agent。面向用户的说明看 [README.md](README.md)；这里只记读代码看不出来、踩过才知道的事。

## 地图

- `cordis.patch.yml` 有 3 个 insert 行：`niu-executor`（`lib/executor.js`，`ctx.shell` 的 provider）、`niu-bash-tool`（`lib/niu-bash.js`，模型工具 `niu-bash`）、`niu-skill`（`lib/niu-skill.js`，内嵌 `niubash` skill）。同 patch 还禁用 `bash-sandbox` / `pwsh-sandbox` / `tool-bash` / `tool-pwsh`，启用 `tool-jobs`。
- `lib/executor.js`：`NiuExecutor extends SandboxPwshExecutor`；argv 是 `[niuPath, ...niuArgs, command]`（默认 `niu -c <command>`）；`enforceToolchain` 时 `checkPolicy` 读 `policy.json`。
- `lib/policy.js`：`checkPolicy` / `loadRules`（纯函数，无 DSH 依赖，`node:test` 可直接测）。
- `lib/niu-bash.js`：`defineTool` 的 `niu-bash`，`ctx.tools.register` 注册。前台 `ctx.shell.resolve → execute → result`；后台 `ctx.jobs.start({ kind: 'niu-bash' })`。`workdir` 省略时用 `ctx.workingDirectory.ensure(exec.agent, exec.signal)` 拿会话工作区。
- `lib/niu-skill.js`：读 `skill/niubash/SKILL.md` 的 frontmatter，`ctx.skills.register()`；`resourceBase` 指向 `skill/niubash/` 让 references 能解析。
- `skill/niubash/`：从 `niu skill install`（niu 1.5.6）原样拷来；升级 niu 就再拷一次，不要手改。
- `locale/en.json` + `locale/zh.json`、`icon.svg`：`meta.title` / `meta.description` 和图标，DSH 的 package-meta 不激活就通过 `./locale/*.json`、`./icon` 导出读取。改完要保留这些 exports 和 `files` 条目。
- `policy.json`：每条命令重新 `readFileSync`，改完即生效，不用 reload。
- `test/plugin.test.mjs`：`npm test`（7 条，node --test）；改了 policy / skill / metadata 就重跑。

装好后 desktop profile 有三个 entry：`include:niu-executor`、`include:niu-bash-tool`、`include:niu-skill`。

## 改完要走的闭环（做完才算完）

1. 改完先跑 `npm test`（`node --test test/plugin.test.mjs`）。
2. 只改 `lib/*.js` → `plugin_manager({ action: 'set_plugin', target: 'include:<id>', enabled: true })` 重新 import。返回 `changed:false` 时先 `enabled:false` 再 `enabled:true`。
3. 改 `cordis.patch.yml`（加/删 row）→ `plugin_manager({ action: 'set_bundle', target: 'dsh-niu', enabled: true })`，新 row 才会出现。
4. 换过 shell provider 后，`include:permission` 可能停在 failed 并报 “does not confine (no sandboxMode)”。把它 `enabled:false → true` 一次即可恢复。
5. 验收：`plugin_manager list_plugins` 里三个 niu entry 的 `fiberPhase === 'active'`、所有 enabled entry 无 failed；`run_code` 里 `await tools['niu-bash']({ description: 'smoke', command: 'echo ok; pwd; echo $BASH_VERSION' })` 得 `exitCode:0`、`cwd:D:\czy_temp`、`BASH=5.3.20(1)-release`，结果 `sandbox:{mode:'danger-full-access',denied:false,enforcement:'none'}`。

## 坑（都踩过）

- **依赖解析**：profile 安装的插件只能 import peerDependencies 里声明过的 `@deepseek-ai/dsh-*`。`@deepseek-ai/schemastery`、`@deepseek-ai/dsh-llm` 会 `ERR_MODULE_NOT_FOUND`。所以别 `import z` —— Config 用标准 schema 包一层：`SandboxPwshExecutor.Config['~standard'].validate` 的结果（含 volatile）再补我们的字段和默认，`static Config = Config`（见 `lib/executor.js` 的 `validateNiuConfig`）。也别 import `HarnessError`，普通 Error 即可。
- **不许 override `sandboxMode`**：`SandboxPwshExecutor` 的 `get sandboxMode()` 返回 `this.mode`（来自 `ctx.sandboxPolicy.defaultMode`）。写回 undefined 会让 `@deepseek-ai/dsh-permission-presets` 在 activate 时抛 “the mounted bash executor does not confine (no sandboxMode)”。
- **不要 override `confine`**（它是 base 的 TS private）。base 的 `confine` 用 `this.argv(spec)`，我们 override `argv`/`niuArgv` 就够了；`sandbox:true` 走 `super.execute`。
- **注入了哪些服务**：`NiuExecutor.inject` 继承 `['subprocess','sandbox','sandboxPolicy']`——即使 `sandbox:false` 也要求它们在场。`niu-bash-tool` 是 `['tools','shell','jobs','workingDirectory']`，`niu-skill` 是 `['skills']`。
- **配置 schema 是包装的**：`validateNiuConfig` 校验 `niuPath` (string) / `niuArgs` (string[]) / `sandbox` / `enforceToolchain` (boolean) / `policyPath` (string)，并补默认 `['-c']`/false/true/`'./policy.json'`。它不是 schemastery Schema（没有 `dict`），所以设置 UI 的字段列表/标签看不见这些新字段。
- **`sandbox:false` 的路径**：`execute` 走 `this.executeArgv(spec, this.niuArgv(spec.command))`，结果固定 `sandbox:{mode:'danger-full-access', denied:false, enforcement:'none'}`（不再冒用 `policy.mode`）。
- **`get program()`** 返回 `{ dialect: 'bash', executable: this.niuOptions.exe }`，能力声明才是 bash/niu。
- **`lib/index.js` 是 barrel**；bundle 加载只看 `cordis.patch.yml` 的 row，不会 import 包根。
- **`checkPolicy` 是启发式**：除了按 `; | && || 换行` 拆段，还会递归看 `bash -c '...'`、`$(...)`、反引号里的文本（depth ≤ 3）；但不是完整 parser，仍可绕过。

## 性能（已测，别重复测）

- `niu-bash` 每次调用 310–350ms（session-7b825587 的 10 次：ls 734→429ms 递减，echo 318–358ms）；第一次 734ms 是冷启动。
- 直连 `niu -c 'echo true'` 只要 41–51ms（async spawn 44–76ms）。
- 差额 ~250–300ms 来自 `dsh-subprocess-local` 的 Windows Job runner：每次 spawn 都起一个 `ELECTRON_RUN_AS_NODE` 的 Electron-as-node 进程并 import runner（实测 207–349ms，见其 `lib/runner.js`），为的是 Job Object containment。
- 想突破：插件内绕开 `ctx.subprocess`、改 `child_process.spawn` 直连（实测 ~45–76ms，估整条 ~60–90ms；代价：丢 Job Object containment 和 spill）——还没做；或 DSH 核心改持久 runner；小处只能省个位数 ms（cache policy.json 等）。

## 待办 / 缺口

- 直连 spawn 的 fast path 未实现（见上）。
- `niubash` skill 是 niu 1.5.6 的快照，跟 niu 版本走。
- 只在 desktop profile 安装；其他 profile 没装。
