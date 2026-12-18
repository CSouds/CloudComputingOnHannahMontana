import { formatBytes, localAgent, type ShareLocation } from './lan'
import type { CompletedTransfer, TransferFile } from './transfers.types'
export type { CompletedTransfer, TransferFile } from './transfers.types'

export interface TransferJob {
  id: string
  name: string
  source: string
  destination: string
  sourceLocation: ShareLocation
  destinationLocation?: ShareLocation
  state: 'queued' | 'active' | 'completed' | 'failed' | 'canceled'
  // Incoming jobs are copies another device is pushing here; their ids start with "in-".
  direction?: 'incoming' | 'outgoing'
  synced?: boolean
  received: number
  total: number
  completedAt?: number
  folder?: boolean
  savedAs?: string
  error?: string
}

interface TransferSnapshot {
  paused: boolean
  jobs: TransferJob[]
}

export interface CopyRequest {
  name: string
  folder: boolean
  source: string
  destination: string
  size: number
  operation: {
    source: string
    sourceShare: string
    sourcePath: string
    destination: string
    destinationShare: string
    destinationPath: string
  }
}

export type ClearScope = 'completed' | 'unsuccessful' | 'all'

const CLEARED_STORAGE_KEY = 'cross-device.cleared-transfers'

let rawSnapshot: TransferSnapshot | null = null
let snapshot: TransferSnapshot | null = null
let error: string | null = null
let version = 0
let timer: ReturnType<typeof setTimeout> | undefined
let reading = false
const listeners = new Set<() => void>()
const clearedSignatures = loadClearedSignatures()

function isFinished(job: TransferJob) {
  return job.state === 'completed' || job.state === 'failed' || job.state === 'canceled'
}

function matchesScope(job: TransferJob, scope: ClearScope) {
  if (scope === 'completed') return job.state === 'completed'
  if (scope === 'unsuccessful') return job.state === 'failed' || job.state === 'canceled'
  return isFinished(job)
}

function jobSignature(job: TransferJob) {
  return `${job.id}:${job.state}:${job.completedAt ?? ''}:${job.name}`
}

function loadClearedSignatures(): Set<string> {
  try {
    const raw = window.localStorage.getItem(CLEARED_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set()
  } catch {
    return new Set()
  }
}

function saveClearedSignatures() {
  try {
    if (clearedSignatures.size === 0) {
      window.localStorage.removeItem(CLEARED_STORAGE_KEY)
    } else {
      window.localStorage.setItem(CLEARED_STORAGE_KEY, JSON.stringify([...clearedSignatures]))
    }
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

function schedulePoll() {
  clearTimeout(timer)
  if (listeners.size === 0) return
  const busy = snapshot?.jobs.some((job) => job.state === 'active' || job.state === 'queued')
  timer = setTimeout(() => void refresh(), busy ? 400 : 1000)
}

function notify() {
  listeners.forEach((listener) => listener())
}

function accept(next: TransferSnapshot) {
  rawSnapshot = next
  if (clearedSignatures.size > 0) {
    const activeSignatures = new Set(next.jobs.filter(isFinished).map(jobSignature))
    let pruned = false
    for (const sig of clearedSignatures) {
      if (!activeSignatures.has(sig)) {
        clearedSignatures.delete(sig)
        pruned = true
      }
    }
    if (pruned) saveClearedSignatures()
  }

  snapshot = clearedSignatures.size === 0
    ? next
    : {
      ...next,
      jobs: next.jobs.filter((job) => !(isFinished(job) && clearedSignatures.has(jobSignature(job)))),
    }
  error = null
  notify()
}

async function refresh() {
  if (reading) return
  reading = true
  const started = version
  try {
    const next = await localAgent<TransferSnapshot>('queue')
    if (started === version) accept(next)
  } catch (err) {
    if (started === version) {
      error = err instanceof Error ? err.message : 'Could not load transfers.'
      notify()
    }
  } finally {
    reading = false
    schedulePoll()
  }
}

export function subscribeTransfers(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refresh()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) clearTimeout(timer)
  }
}

export const getTransfers = () => snapshot
export const getTransferError = () => error

function file(job: TransferJob): TransferFile {
  return {
    id: job.id, name: job.savedAs ?? job.name, type: job.folder ? 'folder' : 'file', size: formatBytes(job.total),
    source: job.source, destination: job.destination, sourceLocation: job.sourceLocation,
    destinationLocation: job.destinationLocation, direction: job.direction,
  }
}

export function completedTransfers(state: TransferSnapshot): CompletedTransfer[] {
  return state.jobs.filter((job) => job.state === 'completed' && job.completedAt !== undefined)
    .sort((a, b) => b.completedAt! - a.completedAt!)
    .map((job) => ({ ...file(job), completedAt: new Date(job.completedAt!).toISOString() }))
}

async function mutate(route: string, body: object) {
  // A poll that began before this command must not replace the command's newer response.
  version++
  const next = await localAgent<TransferSnapshot>(route, body)
  version++
  accept(next)
  return next
}

export async function copyItem(job: CopyRequest) {
  // The controller appends the new job to its response under the same lock.
  const next = await mutate('enqueue', job)
  return next.jobs[next.jobs.length - 1].id
}

export const copyNext = (id: string) => mutate('command', { action: 'start', id })
export const cancelCopy = (id: string) => mutate('command', { action: 'cancel', id })
export const pauseTransfers = (paused: boolean) => mutate('command', { action: 'pause', paused })
export const retryTransfer = (id: string) => mutate('command', { action: 'retry', id })

function markClearedLocally(jobs: TransferJob[]) {
  for (const job of jobs) {
    if (isFinished(job)) clearedSignatures.add(jobSignature(job))
  }
  saveClearedSignatures()
  version++
  if (rawSnapshot) accept(rawSnapshot)
}

export async function clearTransfer(id: string) {
  try {
    return await mutate('command', { action: 'clear', id })
  } catch (err) {
    // Fall back to client-side filtering if the local agent binary has not been rebuilt with clear support yet.
    if (err instanceof Error && err.message === 'That action is unavailable for this transfer.' && rawSnapshot) {
      const target = rawSnapshot.jobs.find((job) => job.id === id)
      if (target && isFinished(target)) {
        markClearedLocally([target])
        return snapshot!
      }
    }
    throw err
  }
}

export async function clearTransfers(scope: ClearScope = 'all') {
  try {
    return await mutate('command', { action: 'clear', scope })
  } catch (err) {
    if (err instanceof Error && err.message === 'Invalid LAN request.' && rawSnapshot) {
      markClearedLocally(rawSnapshot.jobs.filter((job) => matchesScope(job, scope)))
      return snapshot!
    }
    throw err
  }
}
