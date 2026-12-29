// DSH 0.4 replaced the unary `session/search` Remote with the streamed `session/searchStream` endpoint. The mirror
// merges both Hosts' streams into one page-facing stream: local matches first, then the WSL Host's matches, and one
// combined `done` frame. Kept free of DSH imports so it can be unit-tested.
import { isWsl, toWsl } from './ids.mjs'

/** One Host's share of a merged search request: `seen` contains only identities that Host owns (raw WSL ids there). */
export function searchRequestFor(request, side) {
  if (!request || typeof request !== 'object' || !Array.isArray(request.seen)) return request
  const seen = request.seen
    .filter((id) => typeof id === 'string' && (side === 'wsl' ? isWsl(id) : !isWsl(id)))
    .map((id) => (side === 'wsl' ? toWsl(id) : id))
  return { ...request, seen }
}

/** The wire payload for one side of a merged `session/searchStream` call. */
export function searchPayloadFor(payload, side) {
  const request = payload?.args?.request
  if (!request || typeof request !== 'object') return payload
  return { ...payload, args: { ...payload.args, request: searchRequestFor(request, side) } }
}

/**
 * Combine both Hosts' terminal search frames. A Host that could not be searched (undefined) contributes nothing:
 * the remaining Host's coverage still decides `complete`, so the page neither retries forever nor claims an index is
 * missing when one Host still answered.
 */
export function combineSearchDone(local, remote) {
  const hasLocal = local !== undefined && local !== null
  const hasRemote = remote !== undefined && remote !== null
  const complete = Boolean((hasLocal ? local.complete !== false : true) && (hasRemote ? remote.complete !== false : true))
  const indexing = local?.progress?.state === 'indexing' || remote?.progress?.state === 'indexing'
  const progress = !complete
    ? indexing
      ? { state: 'indexing' }
      : { state: local?.progress?.state ?? remote?.progress?.state ?? 'settled' }
    : undefined
  return {
    type: 'done',
    hasMore: Boolean(local?.hasMore || remote?.hasMore),
    available: Boolean(local?.available || remote?.available),
    complete,
    ...(progress === undefined ? {} : { progress }),
  }
}
