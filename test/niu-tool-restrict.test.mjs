import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/niu-tool-restrict.js'

function setup() {
  const restrictCalls = []
  const handlers = new Map()
  let guard
  const mkAgent = () => ({ ctx: { tools: { restrict: (arg) => { restrictCalls.push(arg); return () => {} } } } })
  const a1 = mkAgent()
  const a2 = mkAgent()
  const ctx = {
    agents: { list: () => [a1] },
    tools: { guard: (fn) => { guard = fn } },
    on: (ev, cb) => { handlers.set(ev, cb) },
    effect: (fn) => fn(),
    logger: { warn() {} },
  }
  apply(ctx)
  return { restrictCalls, handlers, guard: () => guard, a2 }
}

test('niu-tool-restrict masks pwsh and bash for existing and new agents', () => {
  const { restrictCalls, handlers, a2 } = setup()
  assert.equal(restrictCalls.length, 1)
  assert.deepEqual(restrictCalls[0], { deny: ['pwsh', 'bash'] })
  handlers.get('agent/created')({ agent: a2 })
  assert.equal(restrictCalls.length, 2)
})

test('niu-tool-restrict guard blocks pwsh/bash and lets niu-bash through', () => {
  const { guard } = setup()
  const g = guard()
  assert.equal(typeof g({ name: 'pwsh' }), 'string')
  assert.equal(typeof g({ name: 'bash' }), 'string')
  assert.equal(g({ name: 'niu-bash' }), undefined)
  assert.equal(g({ name: 'read' }), undefined)
})
