import { ArrowLeft, ArrowUp, ClipboardPaste, Copy, CornerLeftUp, FolderPlus, X } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore, type DragEvent, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { pushTransferError } from '../../layout/transferBars'
import type { Device } from '../../services/devices'
import { getDeviceShares, listSharedDirectory, type FileEntry, type Share } from '../../services/files'
import type { FileClipboard } from '../../services/files.types'
import { localAgent } from '../../services/lan'
import { getTransfers, subscribeTransfers } from '../../services/transfers'
import getTransferIcon from '../transfers/getTransferIcon'
import { extensionOf, fileTypeLabel, formatBytes } from './fileInfo'
import { rootPlace, type PaneState, type Place } from './filesState'

export type { Place } from './filesState'

interface Row {
  key: string
  name: string
  kind: 'folder' | 'file'
  sizeBytes: number | null
  typeLabel: string
  offline?: boolean
  writableShare?: boolean
}

interface Listing {
  key: string
  entries: FileEntry[]
  shares?: Share[]
  error?: string
}

const deviceRoot = (deviceId: string): Place => ({ deviceId, share: null, path: [] })
const placeKey = (place: Place) => `${place.deviceId ?? ''}|${place.share?.id ?? ''}|${place.path.join('/')}`
const DRAG_MIME = 'application/x-cross-device-files'

function parentOf(place: Place): Place | null {
  if (place.deviceId === null) return null
  if (!place.share) return rootPlace
  if (place.path.length === 0) return deviceRoot(place.deviceId)
  return { ...place, path: place.path.slice(0, -1) }
}

interface FilePaneProps {
  paneId: 'left' | 'right'
  label: string
  active: boolean
  devices: Device[]
  paneState: PaneState
  onPaneStateChange: (updater: (prev: PaneState) => PaneState) => void
  clipboard: FileClipboard | null
  onCopy: (next: FileClipboard) => void
  dragPayload: FileClipboard | null
  onDragPayload: (next: FileClipboard | null) => void
  onEnqueueCopy: (items: FileClipboard, targetDevice: Device, targetShareId: string, targetPath: string[]) => Promise<void>
  onNotice: (message: string | null) => void
  pending: boolean
  setPending: (next: boolean) => void
  onActivate: () => void
}

export default function FilePane({
  paneId,
  label,
  active,
  devices,
  paneState,
  onPaneStateChange,
  clipboard,
  onCopy,
  dragPayload,
  onDragPayload,
  onEnqueueCopy,
  onNotice,
  pending,
  setPending,
  onActivate,
}: FilePaneProps) {
  const { place, backStack, selected } = paneState
  const [listing, setListing] = useState<Listing | null>(null)
  const [draftPath, setDraftPath] = useState<string | null>(null)
  const [folderName, setFolderName] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [dropHover, setDropHover] = useState<string | null>(null) // 'pane' or row.key
  const transfers = useSyncExternalStore(subscribeTransfers, getTransfers)

  const currentDevice = devices.find((device) => device.id === place.deviceId)
  const online = currentDevice?.online ?? false
  const key = placeKey(place)
  const relativePath = place.path.join('/')
  const copiesHere = transfers?.jobs.filter((job) => {
    const target = job.destinationLocation
    return job.state === 'completed' && target && target.device === place.deviceId
      && target.share === place.share?.id && target.path === relativePath
  }).length ?? 0

  const shareRefresh = !place.share && clipboard ? devices : null
  useEffect(() => {
    if (place.deviceId === null || !online) return
    const controller = new AbortController()
    const request = place.share
      ? listSharedDirectory(place.deviceId, place.share.id, place.path, controller.signal).then((entries) => ({ key, entries }))
      : getDeviceShares(place.deviceId, controller.signal).then((shares): Listing => ({
        key,
        shares,
        entries: [],
      }))
    request
      .then((next) => {
        if (!controller.signal.aborted) setListing(next)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setListing({ key, entries: [], error: err instanceof Error ? err.message : 'Could not list this folder.' })
      })
    return () => controller.abort()
  }, [place, key, online, refresh, copiesHere, shareRefresh])

  // Pick up permission changes or unsharing while a folder is open.
  useEffect(() => {
    const { deviceId, share } = place
    if (!online || !deviceId || !share) return
    const controller = new AbortController()
    getDeviceShares(deviceId, controller.signal).then((shares) => {
      if (controller.signal.aborted) return
      const updated = shares.find((item) => item.id === share.id)
      if (!updated) {
        onPaneStateChange((prev) => ({ ...prev, place: deviceRoot(deviceId), selected: [] }))
        onNotice('This folder is no longer shared.')
      } else if (updated.writable !== share.writable) {
        onPaneStateChange((prev) => ({ ...prev, place: { ...prev.place, share: updated } }))
        if (!updated.writable) setFolderName(null)
      }
    }).catch(() => {
      // Transient refresh failure leaves the existing listing in place.
    })
    return () => controller.abort()
  }, [devices, online, place, onPaneStateChange, onNotice])

  const atRoot = place.deviceId === null
  const parent = parentOf(place)
  const currentListing = listing?.key === key ? listing : null

  let rows: Row[] = []
  let message: ReactNode = null
  if (atRoot) {
    rows = devices.map((device): Row => ({
      key: device.id,
      name: device.displayName,
      kind: 'folder',
      sizeBytes: null,
      typeLabel: device.online ? 'Device' : 'Device · Offline',
      offline: !device.online,
    }))
  } else if (!currentDevice) {
    message = 'This device is no longer in the group.'
  } else if (!currentDevice.online) {
    message = `${currentDevice.displayName} is offline, so its files can't be browsed.`
  } else if (!currentListing) {
    message = 'Loading…'
  } else if (currentListing.error) {
    message = currentListing.error
  } else {
    rows = currentListing.shares
      ? currentListing.shares.map((share): Row => ({
        key: share.id,
        name: share.name,
        kind: 'folder',
        sizeBytes: null,
        typeLabel: share.writable ? 'Shared folder' : 'Shared folder · Read-only',
        writableShare: share.writable,
      }))
      : currentListing.entries.map((entry): Row => ({
        key: entry.name,
        name: entry.name,
        kind: entry.kind,
        sizeBytes: entry.sizeBytes,
        typeLabel: entry.kind === 'folder' ? 'Folder' : fileTypeLabel(entry.name),
      }))
    if (rows.length === 0) {
      message = !place.share
        ? <>Nothing is shared from this device yet. Choose folders in <Link to="/devices">Devices</Link>.</>
        : 'This folder is empty.'
    }
  }

  const selectedRows = rows.filter((row) => selected.includes(row.key))
  const canCopy = !atRoot && selectedRows.length > 0
  const writable = !!place.share?.writable && !!currentListing && !currentListing.error
  const canPaste = clipboard !== null && writable && online && clipboard.deviceId !== place.deviceId
  const pasteHint = !clipboard ? 'Copy items from the other pane first'
    : clipboard.deviceId === place.deviceId ? 'Open a writable shared folder on a different device to paste'
      : !writable || !online ? 'Open a writable shared folder on an online device to paste'
        : 'Paste copied items here'

  function formattedLocation(): string {
    if (place.deviceId === null) return '~/'
    const parts = [currentDevice?.displayName ?? place.deviceId]
    if (place.share) parts.push(place.share.name, ...place.path)
    return `~/${parts.join('/')}/`
  }

  function setSelected(updater: string[] | ((prev: string[]) => string[])) {
    onPaneStateChange((prev) => ({
      ...prev,
      selected: typeof updater === 'function' ? updater(prev.selected) : updater,
    }))
  }

  function navigate(next: Place) {
    onPaneStateChange((prev) => ({
      place: next,
      backStack: [...prev.backStack, prev.place],
      selected: [],
    }))
    setFolderName(null)
    onNotice(null)
  }

  function goBack() {
    if (backStack.length === 0) return
    onPaneStateChange((prev) => {
      const previous = prev.backStack[prev.backStack.length - 1]
      if (!previous) return prev
      return {
        place: previous,
        backStack: prev.backStack.slice(0, -1),
        selected: [],
      }
    })
    setFolderName(null)
    onNotice(null)
  }

  function goUp() {
    if (parent) navigate(parent)
  }

  function open(row: Row) {
    if (row.kind !== 'folder' || row.offline) return
    if (place.deviceId === null) navigate(deviceRoot(row.key))
    else if (!place.share) {
      const share = currentListing?.shares?.find((candidate) => candidate.id === row.key)
      if (share) navigate({ deviceId: place.deviceId, share, path: [] })
    } else navigate({ ...place, path: [...place.path, row.name] })
  }

  async function navigateTypedPath(raw: string) {
    const cleaned = raw.trim().replace(/^~[\\/]?/, '').replace(/^[\\/]+|[\\/]+$/g, '')
    if (!cleaned) {
      navigate(rootPlace)
      return
    }
    const segments = cleaned.split(/[\\/]+/).filter(Boolean)
    const targetDevice = devices.find(
      (device) => device.displayName.toLowerCase() === segments[0].toLowerCase() || device.id === segments[0],
    )
    if (!targetDevice) {
      onNotice(`Device "${segments[0]}" was not found.`)
      return
    }
    if (segments.length === 1) {
      navigate(deviceRoot(targetDevice.id))
      return
    }
    if (!targetDevice.online) {
      onNotice(`${targetDevice.displayName} is offline, so its files can't be browsed.`)
      return
    }
    try {
      const shares = targetDevice.id === place.deviceId && currentListing?.shares
        ? currentListing.shares
        : await getDeviceShares(targetDevice.id)
      const targetShare = shares.find(
        (share) => share.name.toLowerCase() === segments[1].toLowerCase() || share.id === segments[1],
      )
      if (!targetShare) {
        onNotice(`Shared folder "${segments[1]}" was not found on ${targetDevice.displayName}.`)
        return
      }
      navigate({ deviceId: targetDevice.id, share: targetShare, path: segments.slice(2) })
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Could not open that path.')
    }
  }

  function selectRow(row: Row, event: MouseEvent) {
    onActivate()
    const toggle = event.metaKey || event.ctrlKey
    setSelected((current) => {
      if (!toggle) return [row.key]
      return current.includes(row.key) ? current.filter((item) => item !== row.key) : [...current, row.key]
    })
  }

  function buildPayload(sourceRows: Row[]): FileClipboard | null {
    if (!currentDevice || sourceRows.length === 0) return null
    const share = place.share
    return {
      deviceId: currentDevice.id,
      deviceName: currentDevice.displayName,
      location: [currentDevice.displayName, ...(share ? [share.name, ...place.path] : [])],
      items: sourceRows.map(({ key: rowKey, name, sizeBytes, kind }) => ({
        name,
        sizeBytes,
        kind,
        shareId: share?.id ?? rowKey,
        sourcePath: share ? [...place.path, name].join('/') : '.',
      })),
    }
  }

  function copySelection() {
    if (!canCopy) return
    const payload = buildPayload(selectedRows)
    if (!payload) return
    // Store copied selection silently with no banner or layout movement.
    onCopy(payload)
  }

  async function pasteSelection() {
    if (!clipboard || !currentDevice || !place.share || !canPaste) return
    await onEnqueueCopy(clipboard, currentDevice, place.share.id, place.path)
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = folderName?.trim() ?? ''
    if (!place.deviceId || !place.share) return
    if (!name || name.includes('/') || name.includes('\\')) {
      onNotice('Enter one folder name.')
      return
    }
    setPending(true)
    try {
      await localAgent('mkdir', { device: place.deviceId, share: place.share.id, path: [...place.path, name].join('/') })
      setFolderName(null)
      onNotice(null)
      setRefresh((value) => value + 1)
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Could not create the folder.')
    } finally {
      setPending(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const command = event.metaKey || event.ctrlKey
    if (event.target !== event.currentTarget) return
    if (command && event.key.toLowerCase() === 'c') {
      event.preventDefault()
      copySelection()
    } else if (command && event.key.toLowerCase() === 'v') {
      event.preventDefault()
      void pasteSelection()
    } else if (event.key === 'Enter') {
      if (selectedRows.length === 1) open(selectedRows[0])
    } else if (event.key === 'Backspace') {
      event.preventDefault()
      goUp()
    } else if (event.key === 'Escape') {
      setSelected([])
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rows.length > 0) {
      event.preventDefault()
      const cursor = rows.findIndex((row) => row.key === selected[selected.length - 1])
      const next = event.key === 'ArrowDown' ? Math.min(rows.length - 1, cursor + 1) : Math.max(0, cursor < 0 ? 0 : cursor - 1)
      setSelected([rows[next].key])
    }
  }

  function canDropOnPane(payload: FileClipboard | null): boolean {
    return !!payload && !!currentDevice && online && writable && payload.deviceId !== currentDevice.id
  }

  function canDropOnRow(row: Row, payload: FileClipboard | null): boolean {
    if (!payload || !currentDevice || !online || payload.deviceId === currentDevice.id) return false
    if (!place.share) return !!row.writableShare
    return row.kind === 'folder' && writable
  }

  function readPayload(event: DragEvent): FileClipboard | null {
    if (dragPayload) return dragPayload
    const raw = event.dataTransfer.getData(DRAG_MIME)
    if (!raw) return null
    try {
      return JSON.parse(raw) as FileClipboard
    } catch {
      return null
    }
  }

  function reportDropError(payload: FileClipboard, messageText: string) {
    const labelName = payload.items.length === 1
      ? payload.items[0].name
      : `${payload.items[0].name} +${payload.items.length - 1}`
    const route = currentDevice ? `${payload.deviceName} → ${currentDevice.displayName}` : payload.deviceName
    pushTransferError(labelName, messageText, route)
  }

  function handleRowDragStart(row: Row, event: DragEvent<HTMLTableRowElement>) {
    if (atRoot || row.offline) {
      event.preventDefault()
      return
    }
    onActivate()
    const dragRows = selected.includes(row.key) ? selectedRows : [row]
    if (!selected.includes(row.key)) setSelected([row.key])
    const payload = buildPayload(dragRows)
    if (!payload) {
      event.preventDefault()
      return
    }
    onDragPayload(payload)
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload))
    event.dataTransfer.setData('text/plain', payload.items.map((item) => item.name).join(', '))
  }

  function handleRowDragOver(row: Row, event: DragEvent<HTMLTableRowElement>) {
    const payload = readPayload(event)
    if (!canDropOnRow(row, payload)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    if (dropHover !== row.key) setDropHover(row.key)
  }

  async function handleRowDrop(row: Row, event: DragEvent<HTMLTableRowElement>) {
    const payload = readPayload(event)
    if (!payload) return
    // Dropping on a file row inside an open folder falls through to the pane's current folder.
    if (place.share && row.kind !== 'folder') return

    event.preventDefault()
    event.stopPropagation()
    setDropHover(null)
    onDragPayload(null)
    if (!currentDevice || !online || payload.deviceId === currentDevice.id) {
      reportDropError(payload, 'Drop onto a writable shared folder on a different online device.')
      return
    }
    if (!place.share) {
      if (!row.writableShare) {
        reportDropError(payload, `"${row.name}" is read-only. Turn off Read only in Devices to drop items here.`)
        return
      }
      await onEnqueueCopy(payload, currentDevice, row.key, [])
      return
    }
    if (!writable) {
      reportDropError(payload, `Read only. Turn off Read only for this folder on ${currentDevice.displayName} in Devices.`)
      return
    }
    await onEnqueueCopy(payload, currentDevice, place.share.id, [...place.path, row.name])
  }

  function handlePaneDragOver(event: DragEvent<HTMLDivElement>) {
    const payload = readPayload(event)
    if (!canDropOnPane(payload)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (dropHover !== 'pane') setDropHover('pane')
  }

  async function handlePaneDrop(event: DragEvent<HTMLDivElement>) {
    const payload = readPayload(event)
    if (!payload) return
    event.preventDefault()
    setDropHover(null)
    onDragPayload(null)
    if (!currentDevice || !online || !place.share || payload.deviceId === currentDevice.id) {
      reportDropError(payload, 'Open a writable shared folder on a different online device to drop items here.')
      return
    }
    if (!writable) {
      reportDropError(payload, `Read only. Turn off Read only for this folder on ${currentDevice.displayName} in Devices.`)
      return
    }
    await onEnqueueCopy(payload, currentDevice, place.share.id, place.path)
  }

  const itemCount = rows.length
  const footerText = atRoot
    ? `${itemCount} ${itemCount === 1 ? 'device' : 'devices'}`
    : `${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${currentDevice?.displayName ?? ''}`
  const paneDropReady = dropHover === 'pane' && canDropOnPane(dragPayload)

  return (
    <section
      className={`files-pane${active ? ' files-pane--active' : ''}${paneDropReady ? ' files-pane--drop-valid' : ''}`}
      aria-label={`${label} files pane`}
      onMouseDown={onActivate}
      onFocus={onActivate}
      data-pane={paneId}
    >
      <div className="files-pathbar">
        <button type="button" className="files-icon-button" onClick={goBack} disabled={backStack.length === 0} aria-label="Back" title="Back">
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <button type="button" className="files-icon-button" onClick={goUp} disabled={!parent} aria-label="Up one folder" title="Up one folder">
          <ArrowUp size={18} aria-hidden="true" />
        </button>
        <input
          className="files-path"
          aria-label={`${label} folder path`}
          spellCheck={false}
          autoComplete="off"
          placeholder="~/"
          value={draftPath ?? formattedLocation()}
          onFocus={(event) => {
            setDraftPath(event.target.value)
            event.target.select()
          }}
          onChange={(event) => setDraftPath(event.target.value)}
          onBlur={() => setDraftPath(null)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && draftPath !== null) {
              event.preventDefault()
              const value = draftPath
              setDraftPath(null)
              event.currentTarget.blur()
              void navigateTypedPath(value)
            } else if (event.key === 'Escape') {
              setDraftPath(null)
              event.currentTarget.blur()
            }
          }}
        />
        <button
          type="button"
          className="files-icon-button"
          onClick={() => setFolderName(folderName === null ? '' : null)}
          disabled={!writable || !online || pending}
          aria-label="New folder"
          title="New folder"
        >
          <FolderPlus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="files-icon-button"
          onClick={copySelection}
          disabled={!canCopy}
          aria-label="Copy selected"
          title="Copy selected"
        >
          <Copy size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="files-icon-button"
          onClick={() => void pasteSelection()}
          disabled={!canPaste}
          aria-label="Paste here"
          title={pasteHint}
        >
          <ClipboardPaste size={18} aria-hidden="true" />
        </button>
      </div>

      {/* Reserved fixed-height slot so opening New folder never teleports the file list down. */}
      <div className="files-subbar">
        {folderName !== null ? (
          <form className="files-newfolder" onSubmit={(event) => void createFolder(event)}>
            <label>
              Folder name
              <input
                autoFocus
                required
                value={folderName}
                onChange={(event) => setFolderName(event.target.value)}
                onKeyDown={(event) => event.key === 'Escape' && setFolderName(null)}
              />
            </label>
            <button type="submit" className="files-paste" disabled={pending}>Create</button>
            <button type="button" className="files-icon-button" onClick={() => setFolderName(null)} aria-label="Cancel" title="Cancel">
              <X size={16} aria-hidden="true" />
            </button>
          </form>
        ) : (
          <span className="files-subbar-hint">
            {dragPayload && canDropOnPane(dragPayload)
              ? 'Drop here to copy into this folder'
              : writable
                ? 'Writable folder · Drag items here or paste'
                : atRoot
                  ? 'Select a device to browse shared folders'
                  : 'Drag items to a writable folder on another device'}
          </span>
        )}
      </div>

      <div
        className="files-list"
        role="group"
        tabIndex={0}
        aria-label={`${label} files. Arrow keys select, Enter opens, Backspace goes up.`}
        onKeyDown={onKeyDown}
        onDragOver={handlePaneDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropHover(null)
        }}
        onDrop={(event) => void handlePaneDrop(event)}
      >
        <table className="files-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Size</th>
              <th>Type</th>
            </tr>
          </thead>
          <tbody>
            {parent && (
              <tr className="files-row files-row--parent" onClick={goUp}>
                <td>
                  <span className="files-name">
                    <CornerLeftUp size={20} strokeWidth={1.5} aria-hidden="true" />
                    <span className="files-name-text">..</span>
                  </span>
                </td>
                <td className="files-muted">—</td>
                <td />
              </tr>
            )}
            {rows.map((row) => {
              const Icon = getTransferIcon(row.name, row.kind === 'folder' ? 'folder' : extensionOf(row.name))
              const isSelected = selected.includes(row.key)
              const rowDropValid = dropHover === row.key && canDropOnRow(row, dragPayload)
              return (
                <tr
                  key={row.key}
                  className={`files-row${isSelected ? ' files-row--selected' : ''}${row.offline ? ' files-row--offline' : ''}${rowDropValid ? ' files-row--drop-valid' : ''}`}
                  aria-selected={isSelected}
                  draggable={!atRoot && !row.offline}
                  onDragStart={(event) => handleRowDragStart(row, event)}
                  onDragEnd={() => {
                    onDragPayload(null)
                    setDropHover(null)
                  }}
                  onDragOver={(event) => handleRowDragOver(row, event)}
                  onDragLeave={(event) => {
                    if (dropHover === row.key && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDropHover(null)
                    }
                  }}
                  onDrop={(event) => void handleRowDrop(row, event)}
                  onClick={(event) => selectRow(row, event)}
                  onDoubleClick={() => open(row)}
                >
                  <td>
                    <span className="files-name">
                      <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
                      <span className="files-name-text">{row.name}</span>
                    </span>
                  </td>
                  <td className="files-muted">{row.sizeBytes === null ? '—' : formatBytes(row.sizeBytes)}</td>
                  <td className="files-type">{row.typeLabel}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {message && <p className="files-message">{message}</p>}
      </div>

      <footer className="files-pane-footer">
        <span>{footerText}</span>
      </footer>
    </section>
  )
}
