import { getTransfers, subscribeTransfers, type TransferJob } from '../services/transfers'

export const MAX_TRANSFER_BARS = 5
export const COMPLETED_LINGER_MS = 5000
const EXIT_ANIMATION_MS = 220

export interface TransferBarItem {
  key: string
  jobId?: string
  name: string
  folder?: boolean
  route?: string
  direction?: 'incoming' | 'outgoing'
  state: 'queued' | 'active' | 'completed' | 'failed' | 'canceled'
  received: number
  total: number
  error?: string
  closing?: boolean
}

let bars: TransferBarItem[] = []
let initialized = false
let errorSeq = 0
const retiredJobIds = new Set<string>()
const prevJobStates = new Map<string, TransferJob['state']>()
const completionTimers = new Map<string, ReturnType<typeof setTimeout>>()
const exitTimers = new Map<string, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function clearTimers(key: string) {
  const completion = completionTimers.get(key)
  if (completion) {
    clearTimeout(completion)
    completionTimers.delete(key)
  }
  const exit = exitTimers.get(key)
  if (exit) {
    clearTimeout(exit)
    exitTimers.delete(key)
  }
}

function scheduleRemoval(key: string, delayMs: number, jobId?: string) {
  if (completionTimers.has(key) || exitTimers.has(key)) return
  const timer = setTimeout(() => {
    completionTimers.delete(key)
    startExit(key, jobId)
  }, delayMs)
  completionTimers.set(key, timer)
}

function startExit(key: string, jobId?: string) {
  if (exitTimers.has(key)) return
  if (jobId) retiredJobIds.add(jobId)
  let changed = false
  bars = bars.map((bar) => {
    if (bar.key === key && !bar.closing) {
      changed = true
      return { ...bar, closing: true }
    }
    return bar
  })
  if (changed) emit()
  const timer = setTimeout(() => {
    exitTimers.delete(key)
    bars = bars.filter((bar) => bar.key !== key)
    emit()
  }, EXIT_ANIMATION_MS)
  exitTimers.set(key, timer)
}

function enforceLimit() {
  const activeCount = () => bars.filter((bar) => !bar.closing).length
  while (activeCount() > MAX_TRANSFER_BARS) {
    const oldest = bars.find((bar) => !bar.closing)
    if (!oldest) break
    clearTimers(oldest.key)
    if (oldest.jobId) retiredJobIds.add(oldest.jobId)
    // Remove the oldest bar immediately so the stack stays capped at 5 without blocking new bars.
    bars = bars.filter((bar) => bar.key !== oldest.key)
  }
}

function formatError(job: TransferJob): string {
  const base = job.error || (job.state === 'canceled' ? 'Transfer canceled.' : 'Transfer failed.')
  if (job.folder && base.includes('HTTP 404')) {
    return `${base} Rebuild or update both agents for folder transfers.`
  }
  return base
}

function syncFromJobs() {
  const snapshot = getTransfers()
  if (!snapshot) return

  if (!initialized) {
    initialized = true
    for (const job of snapshot.jobs) {
      prevJobStates.set(job.id, job.state)
      if (job.state === 'completed' || job.state === 'failed' || job.state === 'canceled') {
        retiredJobIds.add(job.id)
      }
    }
  }

  for (const job of snapshot.jobs) {
    if (job.synced) continue
    const key = `job-${job.id}`
    const prevState = prevJobStates.get(job.id)
    prevJobStates.set(job.id, job.state)
    const isTerminal = job.state === 'completed' || job.state === 'failed' || job.state === 'canceled'

    // Only re-show a retired job if a failed transfer was explicitly retried.
    if ((prevState === 'failed' || prevState === 'canceled') && !isTerminal) {
      retiredJobIds.delete(job.id)
    }
    if (retiredJobIds.has(job.id)) continue

    const route = `${job.source} → ${job.destination}`
    const nextItem: TransferBarItem = {
      key,
      jobId: job.id,
      name: job.savedAs ?? job.name,
      folder: job.folder,
      route,
      direction: job.direction,
      state: job.state,
      received: job.received,
      total: job.total,
      error: (job.state === 'failed' || job.state === 'canceled') ? formatError(job) : undefined,
    }

    const index = bars.findIndex((bar) => bar.key === key)
    if (index === -1) {
      bars = [...bars, nextItem]
    } else {
      bars = bars.map((bar, i) => (i === index ? { ...nextItem, closing: bar.closing } : bar))
    }

    if (job.state === 'completed') {
      scheduleRemoval(key, COMPLETED_LINGER_MS, job.id)
    }
  }

  enforceLimit()
  emit()
}

let refCount = 0
let unsubscribeQueue: (() => void) | null = null

export function subscribeTransferBars(listener: () => void) {
  listeners.add(listener)
  refCount++
  if (refCount === 1) {
    unsubscribeQueue = subscribeTransfers(syncFromJobs)
    syncFromJobs()
  }
  return () => {
    listeners.delete(listener)
    refCount--
    if (refCount === 0 && unsubscribeQueue) {
      unsubscribeQueue()
      unsubscribeQueue = null
    }
  }
}

export const getTransferBars = () => bars

export function pushTransferError(name: string, message: string, route?: string) {
  const key = `err-${++errorSeq}`
  bars = [
    ...bars,
    {
      key,
      name,
      route,
      state: 'failed',
      received: 0,
      total: 0,
      error: message,
    },
  ]
  enforceLimit()
  emit()
}

export function dismissTransferBar(key: string) {
  const target = bars.find((bar) => bar.key === key)
  if (!target) return
  clearTimers(key)
  startExit(key, target.jobId)
}
