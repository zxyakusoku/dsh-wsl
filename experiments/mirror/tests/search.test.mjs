import { test } from 'node:test'
import assert from 'node:assert/strict'
import { combineSearchDone, searchPayloadFor, searchRequestFor } from '../mirror/search.mjs'

const S = 'session-11111111-2222-3333-4444-555555555555'

test('DSH 0.4 search requests give each Host only its own seen identities', () => {
  const request = { query: 'fix', archived: 'include', expanded: true, seen: [S, `wsl:${S}`, 'session-other'] }
  assert.deepEqual(searchRequestFor(request, 'local').seen, [S, 'session-other'])
  assert.deepEqual(searchRequestFor(request, 'wsl').seen, [S])
  assert.equal(searchRequestFor({ query: 'fix' }, 'local').seen, undefined)
  const payload = { args: { request } }
  assert.deepEqual(searchPayloadFor(payload, 'wsl'), { args: { request: { ...request, seen: [S] } } })
  assert.deepEqual(searchPayloadFor({ args: {} }, 'wsl'), { args: {} })
})

test('DSH 0.4 merged search done frames combine coverage and more-results flags', () => {
  assert.deepEqual(combineSearchDone(
    { type: 'done', hasMore: false, available: true, complete: true },
    { type: 'done', hasMore: true, available: true, complete: true },
  ), { type: 'done', hasMore: true, available: true, complete: true })
  // One Host without a full-text index still lets the other Host's results show.
  assert.deepEqual(combineSearchDone(
    { type: 'done', hasMore: false, available: true, complete: true },
    { type: 'done', hasMore: false, available: false, complete: true },
  ), { type: 'done', hasMore: false, available: true, complete: true })
  // A missing WSL answer leaves the local answer usable without a forever-retrying incomplete state.
  assert.deepEqual(combineSearchDone({ type: 'done', hasMore: false, available: true, complete: true }, undefined),
    { type: 'done', hasMore: false, available: true, complete: true })
  assert.deepEqual(combineSearchDone({ type: 'done', hasMore: false, available: false, complete: false, progress: { state: 'indexing' } }, undefined),
    { type: 'done', hasMore: false, available: false, complete: false, progress: { state: 'indexing' } })
  assert.deepEqual(combineSearchDone(
    { type: 'done', hasMore: false, available: true, complete: false, progress: { state: 'indexing' } },
    { type: 'done', hasMore: false, available: true, complete: true },
  ), { type: 'done', hasMore: false, available: true, complete: false, progress: { state: 'indexing' } })
  assert.deepEqual(combineSearchDone(
    { type: 'done', hasMore: false, available: true, complete: false, progress: { state: 'failed' } },
    { type: 'done', hasMore: false, available: true, complete: true },
  ), { type: 'done', hasMore: false, available: true, complete: false, progress: { state: 'failed' } })
})
