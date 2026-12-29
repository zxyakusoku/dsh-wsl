// Merging the two Hosts' Workspace and Session views for the page. Frames from the WSL Host have already had their
// identities prefixed (ids.mjs). Kept free of DSH imports so it can be unit-tested.
//
// A folder can be known to both Hosts: a Windows folder whose Sessions run in WSL has a twin Workspace on the WSL Host
// (D:\code\proj here, /mnt/d/code/proj there). The page shows one folder row; the twin's Sessions are listed in it.
// A folder only the WSL Host knows (\\wsl.localhost\Ubuntu\home\...) is a row of its own.

import { isWsl, toPage } from './ids.mjs'
import { toWindowsSpec, toWslSpec } from './paths.mjs'

const empty = () => ({ items: [], environments: [], archivedSessionIds: [], pinnedSessionIds: [] })

/** How the WSL Host names a path of this Host, and how this Host shows a WSL Host path. */
export function pathMapping(platform, distro) {
  const win = platform === 'win32'
  const unc = (path) => typeof path === 'string' && /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]/i.test(path)
  return {
    toWsl: (path) => (win || unc(path) ? toWslSpec(path) : path),
    toLocal: (path) => (win ? toWindowsSpec(path, distro) : path),
    /** A path naming a folder that lives in WSL (\\wsl.localhost\..., \\wsl$\...). */
    insideWsl: unc,
  }
}

/** Apply one `workspace/follow` frame to a source's state. */
export function applyWorkspaceFrame(state, frame) {
  const current = state ?? empty()
  switch (frame.type) {
    case 'baseline': case 'replace':
      // DSH 0.4 adds the default environment of every Workspace to the baseline/replace value.
      return { ...frame.value, items: [...frame.value.items], environments: [...(frame.value.environments ?? [])] }
    case 'upsert': return { ...current, items: [...current.items.filter((w) => w.workspaceId !== frame.workspace.workspaceId), frame.workspace] }
    case 'remove': return { ...current, items: current.items.filter((w) => w.workspaceId !== frame.workspaceId) }
    case 'order': return { ...current, items: [...current.items].sort((a, b) => frame.workspaceIds.indexOf(a.workspaceId) - frame.workspaceIds.indexOf(b.workspaceId)) }
    case 'archived': return { ...current, archivedSessionIds: frame.archivedSessionIds }
    case 'pinned': return { ...current, pinnedSessionIds: frame.pinnedSessionIds }
    case 'environment': {
      const list = current.environments ?? []
      const at = list.findIndex((environment) => environment.environmentId === frame.environment.environmentId)
      return { ...current, environments: at === -1 ? [...list, frame.environment] : list.map((environment, index) => (index === at ? frame.environment : environment)) }
    }
    case 'environmentRemoved':
      return { ...current, environments: (current.environments ?? []).filter((environment) => environment.environmentId !== frame.environmentId) }
    default: return current
  }
}

/** An environment as this Host's page shows it: WSL directory resources become Windows/WSL UNC paths. */
export function localizeEnvironment(environment, paths) {
  if (!environment || typeof environment !== 'object') return environment
  return {
    ...environment,
    resources: (environment.resources ?? []).map((resource) => (
      resource?.kind === 'dir' && typeof resource.path === 'string'
        ? { ...resource, path: paths.toLocal(resource.path) }
        : resource
    )),
  }
}

/**
 * The page's view of both Hosts' Workspaces. Returns the merged baseline and the twin pairs found
 * (local workspaceId → WSL workspaceId, both as the page names them).
 */
export function mergeWorkspaces(local = empty(), wsl = empty(), paths) {
  const mine = { ...empty(), ...(local ?? {}) }
  const theirs = { ...empty(), ...(wsl ?? {}) }
  // DSH 0.4 allows several Workspaces to start in one directory; only a path unique on both sides is treated as a twin.
  const countPaths = (items) => {
    const counts = new Map()
    for (const item of items) counts.set(item.path, (counts.get(item.path) ?? 0) + 1)
    return counts
  }
  const localCounts = countPaths(mine.items)
  const wslCounts = countPaths(theirs.items)
  const byWslPath = new Map(theirs.items.map((w) => [w.path, w]))
  const twins = new Map()
  const items = mine.items.map((w) => {
    if (localCounts.get(w.path) !== 1 || wslCounts.get(paths.toWsl(w.path)) !== 1) return w
    const twin = byWslPath.get(paths.toWsl(w.path))
    if (!twin) return w
    twins.set(w.workspaceId, twin.workspaceId)
    return { ...w, sessionIds: [...w.sessionIds, ...twin.sessionIds] }
  })
  const folded = new Set(twins.values())
  for (const w of theirs.items) if (!folded.has(w.workspaceId)) items.push({ ...w, path: paths.toLocal(w.path) })
  // Folded twin Workspaces are not shown as rows, so their environments are not shown either.
  const foldedEnvironments = new Set(theirs.items.filter((w) => folded.has(w.workspaceId)).map((w) => w.defaultEnvironmentId))
  const environments = [
    ...(mine.environments ?? []),
    ...(theirs.environments ?? []).filter((environment) => !foldedEnvironments.has(environment.environmentId)).map((environment) => localizeEnvironment(environment, paths)),
  ]
  return {
    value: {
      items,
      environments,
      archivedSessionIds: [...mine.archivedSessionIds, ...theirs.archivedSessionIds],
      pinnedSessionIds: [...mine.pinnedSessionIds, ...theirs.pinnedSessionIds],
    },
    twins,
  }
}

/** Projection values whose working directory is a local path (not an execution host's own directory). */
function localizeWorkingDirectory(values, paths) {
  if (!values || typeof values !== 'object') return values
  if (values.workingDirectoryHost && typeof values.workingDirectoryHost === 'object') return values
  if (typeof values.workingDirectory !== 'string') return values
  return { ...values, workingDirectory: paths.toLocal(values.workingDirectory) }
}

/** Session summaries from the WSL Host, with paths as this Host shows them. */
export const localizeSessions = (items, paths) => items.map((session) => {
  if (!session || typeof session !== 'object') return session
  let out = session
  if (typeof session.cwd === 'string') out = { ...out, cwd: paths.toLocal(session.cwd) }
  if (session.projections?.values) {
    const values = localizeWorkingDirectory(session.projections.values, paths)
    if (values !== session.projections.values) out = { ...out, projections: { ...session.projections, values } }
  }
  if (session.projectionValues) {
    const values = localizeWorkingDirectory(session.projectionValues, paths)
    if (values !== session.projectionValues) out = { ...out, projectionValues: values }
  }
  return out
})

/** A `session/control` baseline as live projection frames, one per Session (for a baseline that arrives late). */
export const baselineFrames = (baseline) => Object.entries(baseline.projections ?? {}).map(([sessionId, block]) => ({
  type: 'projection',
  sessionId,
  seq: block.asOfSeq ?? 0,
  changes: Object.entries(block.values ?? {}).map(([key, val]) => ({ key, val })),
}))

/** `session/control` baseline from the WSL Host: its projections are keyed by Session id, and local paths localized. */
export const prefixProjections = (baseline, paths, hosts) => ({
  ...baseline,
  projections: Object.fromEntries(Object.entries(baseline.projections ?? {}).map(([id, block]) => {
    const values = paths ? localizeWorkingDirectory(block?.values, paths) : block?.values
    if (hosts) hosts.set(toPage(id), block?.values?.workingDirectoryHost ?? null)
    return [toPage(id), values === block?.values ? block : { ...block, values }]
  })),
})

/** One live WSL control frame: localize `workingDirectory` when that Session is not following an execution host. */
export function localizeControlFrame(frame, paths, hosts = new Map()) {
  if (!frame || frame.type !== 'projection' || !Array.isArray(frame.changes)) return frame
  const hostChange = frame.changes.find((change) => change.key === 'workingDirectoryHost')
  if (hostChange) hosts.set(frame.sessionId, hostChange.val)
  const activeHost = hosts.get(frame.sessionId)
  let changed = false
  const changes = frame.changes.map((change) => {
    if (change.key === 'workingDirectory' && typeof change.val === 'string' && !activeHost) {
      changed = true
      return { ...change, val: paths.toLocal(change.val) }
    }
    return change
  })
  return changed ? { ...frame, changes } : frame
}

/** One `$events` frame from the WSL Host: `api-session/*` events name their Session as the first argument. */
export function prefixEvent(frame) {
  if (frame.type === 'emit' && /^api-session\//.test(frame.event)) {
    const [first, ...rest] = frame.args ?? []
    if (typeof first === 'string' && !isWsl(first)) return { ...frame, args: [toPage(first), ...rest] }
    // api-session/added carries a SessionSummary object rather than a bare Session id.
    if (first && typeof first === 'object' && typeof first.sessionId === 'string' && !isWsl(first.sessionId)) {
      return {
        ...frame,
        args: [{
          ...first,
          sessionId: toPage(first.sessionId),
          ...(typeof first.parentSessionId === 'string' && !isWsl(first.parentSessionId) ? { parentSessionId: toPage(first.parentSessionId) } : {}),
        }, ...rest],
      }
    }
  }
  return frame
}

/**
 * Where a new Session goes. `target` is the run location chosen for the folder ('wsl' or 'local'); `twin` is the WSL
 * Host's Workspace for a local folder, if it has one. Returns the Host and the request to send there (identities as
 * the page names them; the caller strips the prefix for the WSL Host), or `needsTwin` when the WSL Host must first
 * adopt the folder.
 */
export function placeSession(request, { target, twin }) {
  const { workspaceId, sessionId, ...rest } = request
  if (workspaceId === undefined) return { host: 'local', request }
  if (isWsl(workspaceId)) return { host: 'wsl', request: { ...rest, workspaceId, ...(isWsl(sessionId) ? { sessionId } : {}) } }
  if (target !== 'wsl') return { host: 'local', request: { ...rest, workspaceId, ...(sessionId !== undefined && !isWsl(sessionId) ? { sessionId } : {}) } }
  if (twin === undefined) return { host: 'wsl', needsTwin: true, request: { ...rest, ...(isWsl(sessionId) ? { sessionId } : {}) } }
  return { host: 'wsl', request: { ...rest, workspaceId: twin, ...(isWsl(sessionId) ? { sessionId } : {}) } }
}
