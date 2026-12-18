import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureShims, GIT_HOOKS_ROOT, SHIM_ROOT } from '../lib/shim.js'
import { loadRules } from '../lib/policy.js'

test('ensureShims writes npm/pip shims and the commit-msg hook', () => {
  ensureShims(loadRules())
  assert.ok(existsSync(join(SHIM_ROOT, 'npm')))
  assert.match(readFileSync(join(SHIM_ROOT, 'npm'), 'utf8'), /pnpm/)
  assert.ok(existsSync(join(SHIM_ROOT, 'pip')))
  assert.ok(existsSync(join(GIT_HOOKS_ROOT, 'commit-msg')))
})
