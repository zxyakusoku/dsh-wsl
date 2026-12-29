import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeOf, translate } from '../mirror/ids.mjs'
import { applyWorkspaceFrame, localizeControlFrame, localizeEnvironment, localizeSessions, mergeWorkspaces, pathMapping, placeSession, prefixEvent, prefixProjections } from '../mirror/sessions.mjs'

test('identities get the prefix coming in and lose it going out', () => {
  const wire = {
    workspace: { workspaceId: 'w1', path: '/home/s/p', defaultEnvironmentId: 'env1', sessionIds: ['s1', 's2'] },
    environments: [{ environmentId: 'env1', resources: [{ kind: 'dir', path: '/home/s/p' }] }],
    ref: { kind: 'session', id: 's3' }, title: 's1',
  }
  const page = translate(wire, true)
  assert.deepEqual(page.workspace.sessionIds, ['wsl:s1', 'wsl:s2'])
  assert.equal(page.workspace.workspaceId, 'wsl:w1')
  assert.equal(page.workspace.defaultEnvironmentId, 'wsl:env1')
  assert.equal(page.environments[0].environmentId, 'wsl:env1')
  assert.equal(page.ref.id, 'wsl:s3')
  assert.equal(page.title, 's1')
  assert.equal(page.workspace.path, '/home/s/p')
  assert.deepEqual(translate(page, false), wire)
})

test('a call goes where its identities live', () => {
  assert.equal(routeOf({ request: { sessionId: 'wsl:a' } }), 'wsl')
  assert.equal(routeOf({ request: { sessionId: 'a' } }), 'local')
  assert.equal(routeOf({}), 'local')
  assert.equal(routeOf({ agentId: 'wsl:a', query: 'x' }), 'wsl')
  assert.equal(routeOf({ request: { environmentId: 'wsl:env1' } }, 'workspace/updateEnvironment'), 'wsl')
  assert.equal(routeOf({ request: { environmentId: 'env1' } }, 'workspace/updateEnvironment'), 'local')
  assert.throws(() => routeOf({ request: { workspaceId: 'w', sessionId: 'wsl:a' } }), /mixes/)
  assert.equal(routeOf({ request: { workspaceId: 'wsl:w', sessionId: 'blank' } }, 'session/create'), 'wsl')
})

const linux = pathMapping('linux')
const win = pathMapping('win32', 'Ubuntu')

test('Windows paths and WSL paths', () => {
  assert.equal(win.toWsl('D:\\code\\proj'), '/mnt/d/code/proj')
  assert.equal(win.toLocal('/mnt/d/code/proj'), 'D:\\code\\proj')
  assert.equal(win.toLocal('/home/s/proj'), '\\\\wsl.localhost\\Ubuntu\\home\\s\\proj')
  assert.equal(win.toWsl('\\\\wsl.localhost\\Ubuntu\\home\\s\\proj'), '/home/s/proj')
  assert.ok(win.insideWsl('\\\\wsl.localhost\\Ubuntu\\home\\s\\proj'))
  assert.ok(!win.insideWsl('D:\\code'))
})

test('a Windows folder with a WSL twin is one row holding both sides\' Sessions', () => {
  const local = {
    items: [{ workspaceId: 'a', path: 'D:\\code\\proj', defaultEnvironmentId: 'e-local', sessionIds: ['s1'] }],
    environments: [{ environmentId: 'e-local', resources: [{ kind: 'dir', path: 'D:\\code\\proj' }] }],
    archivedSessionIds: ['s9'], pinnedSessionIds: [],
  }
  const wsl = translate({ items: [
    { workspaceId: 'tw', path: '/mnt/d/code/proj', defaultEnvironmentId: 'e-twin', sessionIds: ['t1'] },
    { workspaceId: 'own', path: '/home/s/x', defaultEnvironmentId: 'e-own', sessionIds: ['t2'] },
  ], environments: [
    { environmentId: 'e-twin', resources: [{ kind: 'dir', path: '/mnt/d/code/proj' }] },
    { environmentId: 'e-own', resources: [{ kind: 'dir', path: '/home/s/x' }] },
  ], archivedSessionIds: [], pinnedSessionIds: ['t1'] }, true)
  const { value, twins } = mergeWorkspaces(local, wsl, win)
  assert.deepEqual(value.items.map((w) => [w.workspaceId, w.path, w.sessionIds]), [
    ['a', 'D:\\code\\proj', ['s1', 'wsl:t1']],
    ['wsl:own', '\\\\wsl.localhost\\Ubuntu\\home\\s\\x', ['wsl:t2']],
  ])
  assert.equal(twins.get('a'), 'wsl:tw')
  assert.deepEqual(value.environments, [
    { environmentId: 'e-local', resources: [{ kind: 'dir', path: 'D:\\code\\proj' }] },
    { environmentId: 'wsl:e-own', resources: [{ kind: 'dir', path: '\\\\wsl.localhost\\Ubuntu\\home\\s\\x' }] },
  ])
  assert.deepEqual(value.pinnedSessionIds, ['wsl:t1'])
  assert.deepEqual(value.archivedSessionIds, ['s9'])
  assert.deepEqual(localizeEnvironment({ environmentId: 'e', resources: [{ kind: 'dir', path: '/mnt/d/p' }, { kind: 'dir', path: '/home/s/p' }] }, win).resources, [
    { kind: 'dir', path: 'D:\\p' }, { kind: 'dir', path: '\\\\wsl.localhost\\Ubuntu\\home\\s\\p' },
  ])
})

test('workspace frames apply in order', () => {
  let s = applyWorkspaceFrame(undefined, { type: 'baseline', value: { items: [{ workspaceId: 'a', defaultEnvironmentId: 'e1' }, { workspaceId: 'b' }], environments: [{ environmentId: 'e1', resources: [] }], archivedSessionIds: [], pinnedSessionIds: [] } })
  s = applyWorkspaceFrame(s, { type: 'upsert', workspace: { workspaceId: 'c' } })
  s = applyWorkspaceFrame(s, { type: 'order', workspaceIds: ['c', 'b', 'a'] })
  s = applyWorkspaceFrame(s, { type: 'environment', environment: { environmentId: 'e1', resources: [{ kind: 'dir', path: '/new' }] } })
  s = applyWorkspaceFrame(s, { type: 'environment', environment: { environmentId: 'e2', resources: [] } })
  s = applyWorkspaceFrame(s, { type: 'environmentRemoved', environmentId: 'e1' })
  s = applyWorkspaceFrame(s, { type: 'remove', workspaceId: 'b' })
  assert.deepEqual(s.items.map((w) => w.workspaceId), ['c', 'a'])
  assert.deepEqual(s.environments, [{ environmentId: 'e2', resources: [] }])
})

test('where a new Session goes', () => {
  assert.deepEqual(placeSession({ workspaceId: 'a', sessionId: 'blank' }, { target: 'local' }), { host: 'local', request: { workspaceId: 'a', sessionId: 'blank' } })
  // The page offers a WSL blank for reuse but the folder runs here: the blank is not reused.
  assert.deepEqual(placeSession({ workspaceId: 'a', sessionId: 'wsl:b' }, { target: 'local' }), { host: 'local', request: { workspaceId: 'a' } })
  assert.deepEqual(placeSession({ workspaceId: 'a', sessionId: 'blank' }, { target: 'wsl', twin: 'wsl:tw' }), { host: 'wsl', request: { workspaceId: 'wsl:tw' } })
  assert.deepEqual(placeSession({ workspaceId: 'a', sessionId: 'wsl:b', agentPreset: 'x' }, { target: 'wsl', twin: 'wsl:tw' }), { host: 'wsl', request: { agentPreset: 'x', workspaceId: 'wsl:tw', sessionId: 'wsl:b' } })
  assert.deepEqual(placeSession({ workspaceId: 'a' }, { target: 'wsl' }), { host: 'wsl', needsTwin: true, request: {} })
  assert.deepEqual(placeSession({ workspaceId: 'wsl:own' }, { target: 'local' }), { host: 'wsl', request: { workspaceId: 'wsl:own' } })
  assert.equal(placeSession({ cwd: '/x' }, { target: 'wsl' }).host, 'local')
  assert.equal(linux.toWsl('/home/s/p'), '/home/s/p')
})

test('Session control baselines and session events from WSL are prefixed', () => {
  assert.deepEqual(prefixProjections({ projections: { s1: { a: 1 } } }), { projections: { 'wsl:s1': { a: 1 } } })
  assert.deepEqual(prefixEvent({ type: 'emit', event: 'api-session/changed', args: ['s1', 2] }).args, ['wsl:s1', 2])
  assert.deepEqual(prefixEvent({ type: 'emit', event: 'other', args: ['s1'] }).args, ['s1'])
  assert.deepEqual(prefixEvent({ type: 'emit', event: 'api-session/added', args: [{ sessionId: 's1', parentSessionId: 's0', cwd: '/home/s/p' }] }).args, [{ sessionId: 'wsl:s1', parentSessionId: 'wsl:s0', cwd: '/home/s/p' }])
})

test('plugin bodies: WSL Session and Workspace ids are prefixed by value, and stripped going back', async () => {
  const { translateLoose } = await import('../mirror/ids.mjs')
  const { eventStreamRewriter } = await import('../mirror/routes.mjs')
  const s = 'session-3aab89ac-6225-4966-99f6-325343be682a'
  const w = '6d235852-2c8e-400a-bf81-a18d1669841e'
  const other = '11111111-2222-3333-4444-555555555555'
  const value = { mainBotIds: [s], agentOf: { [s]: 'bot-1' }, workspaceId: w, botId: other, text: 'wsl: hello' }
  const page = translateLoose(value, true, new Set([w]))
  assert.deepEqual(page, { mainBotIds: [`wsl:${s}`], agentOf: { [`wsl:${s}`]: 'bot-1' }, workspaceId: `wsl:${w}`, botId: other, text: 'wsl: hello' })
  assert.deepEqual(translateLoose(page, false), value)
  const sse = eventStreamRewriter((v) => translateLoose(v, true))
  const out = Buffer.concat([sse(Buffer.from(`event: message\ndata: {"sessionId":"${s.slice(0, 10)}`)), sse(Buffer.from(`${s.slice(10)}"}\n\n`))]).toString()
  assert.equal(out, `event: message\ndata: {"sessionId":"wsl:${s}"}\n\n`)
})

test('a late control baseline becomes one projection frame per Session', async () => {
  const { baselineFrames } = await import('../mirror/sessions.mjs')
  const frames = baselineFrames(prefixProjections({ projections: { s1: { asOfSeq: 7, values: { title: 'T', subagentCatalog: [] } } } }))
  assert.deepEqual(frames, [{ type: 'projection', sessionId: 'wsl:s1', seq: 7, changes: [{ key: 'title', val: 'T' }, { key: 'subagentCatalog', val: [] }] }])
})

test('working directories in DSH 0.4 Session projections are localized unless an execution host owns them', () => {
  const session = {
    cwd: '/home/s/p',
    projections: { values: { workingDirectory: '/home/s/p', title: 'T' } },
    projectionValues: { workingDirectory: '/mnt/d/p', title: 'T' },
  }
  const page = localizeSessions([session], win)[0]
  assert.equal(page.cwd, '\\\\wsl.localhost\\Ubuntu\\home\\s\\p')
  assert.equal(page.projections.values.workingDirectory, '\\\\wsl.localhost\\Ubuntu\\home\\s\\p')
  assert.equal(page.projectionValues.workingDirectory, 'D:\\p')
  const remoteHost = localizeSessions([{ projections: { values: { workingDirectory: '/srv/p', workingDirectoryHost: { id: 'h1', cwd: '/srv/p' } } } }], win)[0]
  assert.equal(remoteHost.projections.values.workingDirectory, '/srv/p')
  const hosts = new Map()
  const localized = prefixProjections({ projections: { s1: { asOfSeq: 1, values: { workingDirectory: '/home/s/p', workingDirectoryHost: null } } } }, win, hosts)
  assert.equal(localized.projections['wsl:s1'].values.workingDirectory, '\\\\wsl.localhost\\Ubuntu\\home\\s\\p')
  assert.equal(hosts.get('wsl:s1'), null)
  const live = localizeControlFrame({ type: 'projection', sessionId: 'wsl:s1', seq: 2, changes: [{ key: 'workingDirectory', val: '/home/s/q' }] }, win, hosts)
  assert.equal(live.changes[0].val, '\\\\wsl.localhost\\Ubuntu\\home\\s\\q')
  hosts.set('wsl:s1', { id: 'h1', cwd: '/srv/p' })
  assert.equal(localizeControlFrame({ type: 'projection', sessionId: 'wsl:s1', seq: 3, changes: [{ key: 'workingDirectory', val: '/srv/p' }] }, win, hosts).changes[0].val, '/srv/p')
})

test('multiple DSH 0.4 Workspaces starting in one directory are not folded into one twin', () => {
  const local = {
    items: [{ workspaceId: 'a', path: 'D:\\code', defaultEnvironmentId: 'e1', sessionIds: [] }, { workspaceId: 'b', path: 'D:\\code', defaultEnvironmentId: 'e2', sessionIds: [] }],
    environments: [{ environmentId: 'e1', resources: [] }, { environmentId: 'e2', resources: [] }], archivedSessionIds: [], pinnedSessionIds: [],
  }
  const wsl = translate({ items: [{ workspaceId: 't', path: '/mnt/d/code', defaultEnvironmentId: 'et', sessionIds: [] }], environments: [{ environmentId: 'et', resources: [] }], archivedSessionIds: [], pinnedSessionIds: [] }, true)
  const { value, twins } = mergeWorkspaces(local, wsl, win)
  assert.equal(twins.size, 0)
  assert.equal(value.items.length, 3)
})
