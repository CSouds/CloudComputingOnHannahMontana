import type { ShareLocation } from "./lan"

// Share the queue contract between service implementations and UI without importing components.
export interface TransferFile {
  id: string
  name: string
  type: string
  size: string
  source: string
  destination: string
  sourceLocation?: ShareLocation
  destinationLocation?: ShareLocation
  direction?: 'incoming' | 'outgoing'
}

export interface CompletedTransfer extends TransferFile {
  completedAt: string
}
