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

let snapshot: TransferSnapshot | null = null
let error: string | null = null
let version = 0
let interval: ReturnType<typeof setInterval> | undefined
let reading = false
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach((listener) => listener())
}

function accept(next: TransferSnapshot) {
  snapshot = next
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
  }
}

export function subscribeTransfers(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refresh()
    interval = setInterval(() => void refresh(), 1000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) clearInterval(interval)
  }
}

export const getTransfers = () => snapshot
export const getTransferError = () => error
export const getActiveTransfer = () => snapshot?.jobs.find((job) => job.state === 'active') ?? null
export const subscribeActiveTransfer = subscribeTransfers

function file(job: TransferJob): TransferFile {
  return {
    id: job.id, name: job.savedAs ?? job.name, type: job.folder ? 'folder' : 'file', size: formatBytes(job.total),
    source: job.source, destination: job.destination, sourceLocation: job.sourceLocation,
    destinationLocation: job.destinationLocation,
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
