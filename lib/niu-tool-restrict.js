export const name = 'niu-tool-restrict'
export const inject = ['agents', 'tools']

// The ptc agent preset mounts its own @deepseek-ai/dsh-tool-pwsh (@deepseek-ai/dsh-tool-bash on POSIX).
// A bundle patch id cannot reach that nested preset row, so mask the names per agent instead.
const DENY = ['pwsh', 'bash']

export function apply(ctx) {
  ctx.tools.guard((exec) => (exec?.name === 'pwsh' || exec?.name === 'bash') ? '内置 shell 工具已禁用，请使用 niu-bash。' : undefined)
  const masks = new Map()
  const attach = (agent) => {
    if (!agent || masks.has(agent)) return
    try {
      masks.set(agent, agent.ctx.tools.restrict({ deny: DENY }))
    } catch (error) {
      ctx.logger?.warn?.('niu tool restrict: ' + String(error))
    }
  }
  for (const agent of ctx.agents.list()) attach(agent)
  ctx.on('agent/created', ({ agent }) => attach(agent), { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    const dispose = masks.get(agent)
    if (dispose) { masks.delete(agent); dispose() }
  }, { global: true })
  ctx.effect(() => () => { for (const dispose of masks.values()) dispose(); masks.clear() }, 'niu: tool restriction masks')
}
