import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeOf, translate } from '../mirror/ids.mjs'
import { knownPresetIds, mapScheduleCwds, mapScheduleWorkspaces, mergeableWslPresets, mergeDeleteInactive, mergePresets, mergeScheduleCatalog, mergeScheduleList, placeSchedule, usesNewModeModel } from '../mirror/hostlists.mjs'

const S = 'session-11111111-2222-3333-4444-555555555555'
const task = (id, extra = {}) => ({ id, kind: 'after', title: 't', prompt: 'p', status: 'active', target: { kind: 'session', sessionId: S }, involvedSessionIds: [S], ...extra })

test('a WSL scheduled task gets the prefix, and calls naming it go back to WSL', () => {
  const page = translate([task('schedule-a', { lastDelivery: { targetSessionId: S, messageId: 'm1' } })], true)
  assert.equal(page[0].id, 'wsl:schedule-a')
  assert.equal(page[0].target.sessionId, `wsl:${S}`)
  assert.deepEqual(page[0].involvedSessionIds, [`wsl:${S}`])
  assert.equal(page[0].lastDelivery.targetSessionId, `wsl:${S}`)
  assert.equal(page[0].lastDelivery.messageId, 'm1')
  assert.equal(routeOf({ request: { id: 'wsl:schedule-a', action: 'delete' } }, 'schedule/edit'), 'wsl')
  assert.equal(routeOf({ request: { id: 'schedule-b' } }, 'schedule/view'), 'local')
  assert.deepEqual(translate({ request: { id: 'wsl:schedule-a', limit: 10 } }, false), { request: { id: 'schedule-a', limit: 10 } })
  // Other `id` fields are left alone.
  assert.deepEqual(translate({ id: 'deepseek-search-api' }, true), { id: 'deepseek-search-api' })
})

test('both Hosts\' scheduled tasks are listed', () => {
  assert.deepEqual(mergeScheduleCatalog([task('schedule-a')], [task('wsl:schedule-b')]).map((t) => t.id), ['schedule-a', 'wsl:schedule-b'])
  assert.deepEqual(mergeScheduleCatalog([task('schedule-a')], undefined).map((t) => t.id), ['schedule-a'])
  assert.deepEqual(mergeDeleteInactive({ deleted: 2 }, { deleted: 1 }), { deleted: 3 })
  assert.deepEqual(mergeDeleteInactive({ deleted: 2 }, undefined), { deleted: 2 })
})

test('a page of the merged list: active first, then the window the page asked for', () => {
  const { ask, combine } = mergeScheduleList({ limit: 2, offset: 1 })
  assert.deepEqual(ask, { limit: 3, offset: 0 })
  const mine = { items: [task('a1'), task('a2', { status: 'ended' })], total: 2 }
  const theirs = { items: [task('w1'), task('w2', { status: 'paused' })], total: 2 }
  const page = combine(mine, theirs)
  assert.deepEqual(page.items.map((t) => t.id), ['w1', 'a2'])  // a1, w1, a2, w2 → skip 1, take 2
  assert.deepEqual({ ...page, items: undefined }, { items: undefined, shown: 2, total: 4, limit: 2, offset: 1 })
  assert.deepEqual(mergeScheduleList({}).ask, { offset: 0, limit: 100 })
})

test('a task that creates its Session runs where that Session would', () => {
  const where = (cwd) => (cwd.startsWith('\\\\wsl.localhost\\') || cwd === 'D:\\wsl-run' ? 'wsl' : 'local')
  const whereWorkspace = (id) => (id === 'wsl:own' || id === 'D:\\wsl-run' ? 'wsl' : 'local')
  assert.equal(placeSchedule({ target: { kind: 'session', sessionId: `wsl:${S}` } }, where), 'by-id')
  assert.deepEqual(placeSchedule({ target: { kind: 'new', create: { cwd: '\\\\wsl.localhost\\Ubuntu\\home\\me\\p' } } }, where), { host: 'wsl' })
  assert.deepEqual(placeSchedule({ target: { kind: 'new_once', create: { cwd: 'D:\\wsl-run' } } }, where), { host: 'wsl' })
  assert.deepEqual(placeSchedule({ target: { kind: 'new', create: { cwd: 'D:\\here' } } }, where), { host: 'local' })
  assert.deepEqual(placeSchedule({ target: { kind: 'new' } }, where), { host: 'local' })
  assert.deepEqual(placeSchedule({}, where), { host: 'local' })
  // DSH 0.4 names a Workspace by id instead of setting create.cwd.
  assert.deepEqual(placeSchedule({ target: { kind: 'new', create: { workspaceId: 'wsl:own' } } }, where, whereWorkspace), { host: 'wsl' })
  assert.deepEqual(placeSchedule({ target: { kind: 'new_once', create: { workspaceId: 'D:\\wsl-run' } } }, where, whereWorkspace), { host: 'wsl' })
  assert.deepEqual(placeSchedule({ target: { kind: 'new', create: { workspaceId: 'local' } } }, where, whereWorkspace), { host: 'local' })
  // A Workspace takes precedence over cwd when both are present (DSH rejects both together, but placement stays stable).
  assert.deepEqual(placeSchedule({ target: { kind: 'new', create: { workspaceId: 'local', cwd: 'D:\\wsl-run' } } }, where, whereWorkspace), { host: 'local' })
})

test('the folder of a task that creates its Session is shown in this Host\'s form', () => {
  const up = (p) => p.toUpperCase()
  const value = [{ id: 'x', target: { kind: 'new_once', create: { cwd: '/home/me/p', agentPreset: 'tuned' } } }, { id: 'y', target: { kind: 'session', sessionId: S } }, { id: 'z', target: { kind: 'new', create: {} } }]
  assert.deepEqual(mapScheduleCwds(value, up), [{ id: 'x', target: { kind: 'new_once', create: { cwd: '/HOME/ME/P', agentPreset: 'tuned' } } }, value[1], value[2]])
  assert.deepEqual(mapScheduleCwds({ request: { target: { kind: 'new', create: { cwd: 'a' } } } }, up), { request: { target: { kind: 'new', create: { cwd: 'A' } } } })
})

test('the Workspace of a task that creates its Session is mapped through a folded twin', () => {
  const rewrite = (id) => (id === 'local' ? 'wsl:twin' : id)
  const value = [
    { id: 'x', target: { kind: 'new_once', create: { workspaceId: 'local', agentPreset: 'tuned' } } },
    { id: 'y', target: { kind: 'new', create: { workspaceId: 'wsl:own' } } },
    { id: 'z', target: { kind: 'session', sessionId: S } },
  ]
  assert.deepEqual(mapScheduleWorkspaces(value, rewrite), [
    { id: 'x', target: { kind: 'new_once', create: { workspaceId: 'wsl:twin', agentPreset: 'tuned' } } },
    { id: 'y', target: { kind: 'new', create: { workspaceId: 'wsl:own' } } },
    value[2],
  ])
  assert.deepEqual(mapScheduleWorkspaces({ request: { patch: { target: { kind: 'new', create: { workspaceId: 'local' } } } } }, rewrite), { request: { patch: { target: { kind: 'new', create: { workspaceId: 'wsl:twin' } } } } })
})

test('DSH 0.4.1 mode roster: an older WSL side does not bring the four official modes back', () => {
  const local = {
    presets: [{ id: 'ptc', isDefault: true }, { id: 'chat' }],
    legacyIds: ['standard', 'cordis'],
    legacyEnabled: false,
    unavailable: { standard: { id: 'standard' }, minimal: { id: 'minimal' }, cordis: { id: 'standard' } },
  }
  const oldWsl = [
    { id: 'standard', isDefault: true }, { id: 'ptc' }, { id: 'minimal' }, { id: 'cordis' }, { id: 'chat' },
    { id: 'tuned', name: 'Tuned', description: 't' },
  ]
  assert.equal(usesNewModeModel(local), true)
  assert.equal(usesNewModeModel({ presets: [{ id: 'standard' }] }), false)
  assert.deepEqual([...knownPresetIds(local)], ['ptc', 'chat', 'standard', 'minimal', 'cordis'])
  // Old official modes the local Host no longer offers are dropped; the default Agent mode and a custom WSL preset stay.
  assert.deepEqual(mergeableWslPresets(local, oldWsl).map((preset) => preset.id), ['ptc', 'chat', 'tuned'])
  const text = { label: (name) => `${name} · WSL`, name: (row) => row.name ?? row.id, windowsUses: (name) => `Windows: ${name}`, wslUses: (name) => `WSL: ${name}` }
  const rows = mergePresets(local.presets, mergeableWslPresets(local, oldWsl), { text })
  assert.deepEqual(rows.map((row) => [row.id, row.isDefault, row.name]), [['ptc', true, undefined], ['chat', false, undefined], ['tuned', false, 'Tuned · WSL']])
  // DSH 0.4.0 and older keep the old merge.
  const oldLocal = { presets: [{ id: 'standard', isDefault: true }, { id: 'ptc' }] }
  assert.equal(mergeableWslPresets(oldLocal, oldWsl), oldWsl)
})
