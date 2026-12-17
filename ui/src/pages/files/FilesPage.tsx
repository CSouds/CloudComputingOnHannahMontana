import { ArrowLeft, ArrowUp, Copy, CornerLeftUp, File as FileIcon, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { listSharedDirectory, type FileEntry } from '../../services/files'
import { enqueueTransfer } from '../../services/transfers'
import { useGroupDevices } from '../../services/useGroupDevices'
import getTransferIcon from '../transfers/getTransferIcon'
import { extensionOf, fileTypeLabel, formatBytes } from './fileInfo'
import './FilesPage.css'

// Where the browser is: the virtual ~/ root listing devices, or a folder inside one device's shares.
interface Place {
  deviceId: string | null
  path: string[]
}

interface Row {
  key: string
  name: string
  kind: 'folder' | 'file'
  sizeBytes: number | null
  typeLabel: string
  offline?: boolean
}

interface Clipboard {
  deviceId: string
  deviceName: string
  path: string[]
  files: { name: string; sizeBytes: number }[]
}

interface Listing {
  key: string
  entries: FileEntry[]
  error?: string
}

const rootPlace: Place = { deviceId: null, path: [] }
const placeKey = (place: Place) => `${place.deviceId ?? ''}|${place.path.join('/')}`
const commandKey = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl+'

function parentOf(place: Place): Place | null {
  if (place.deviceId === null) return null
  return place.path.length === 0 ? rootPlace : { deviceId: place.deviceId, path: place.path.slice(0, -1) }
}

// One explorer across every device: ~/ lists devices, ~/<device>/ lists what that device shares.
export default function FilesPage() {
  const { result, error } = useGroupDevices()
  const [params] = useSearchParams()
  const [place, setPlace] = useState<Place>(rootPlace)
  const [backStack, setBackStack] = useState<Place[]>([])
  const [listing, setListing] = useState<Listing | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [clipboard, setClipboard] = useState<Clipboard | null>(null)
  const [notice, setNotice] = useState<ReactNode>(null)
  const openedRequest = useRef(false)

  const devices = result?.devices
  const currentDevice = devices?.find((device) => device.id === place.deviceId)
  const online = currentDevice?.online ?? false
  const key = placeKey(place)
  const requestedDevice = params.get('device')
  const requestedFile = params.get('file')

  // "Show source in Files" links name a device; open it once the device list is known.
  useEffect(() => {
    if (openedRequest.current || !devices || !requestedDevice) return
    openedRequest.current = true
    const match = devices.find((device) => device.displayName === requestedDevice)
    if (!match) {
      setNotice(`${requestedDevice} is no longer in this group.`)
      return
    }
    setPlace({ deviceId: match.id, path: [] })
    if (requestedFile) setNotice(`Open ${match.displayName}'s shared folders to find ${requestedFile}.`)
  }, [devices, requestedDevice, requestedFile])

  useEffect(() => {
    if (place.deviceId === null || !online) return
    const controller = new AbortController()
    listSharedDirectory(place.deviceId, place.path, controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) setListing({ key, entries })
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setListing({ key, entries: [], error: err instanceof Error ? err.message : 'Could not list this folder.' })
      })
    return () => controller.abort()
  }, [place, key, online])

  const atRoot = place.deviceId === null
  const parent = parentOf(place)
  const currentListing = listing?.key === key ? listing : null

  let rows: Row[] = []
  let message: ReactNode = null
  if (atRoot) {
    rows = (devices ?? []).map((device): Row => ({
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
    rows = currentListing.entries.map((entry): Row => ({
      key: entry.name,
      name: entry.name,
      kind: entry.kind,
      sizeBytes: entry.sizeBytes,
      typeLabel: entry.kind === 'folder' ? 'Folder' : fileTypeLabel(entry.name),
    }))
    if (rows.length === 0) {
      message = place.path.length === 0
        ? <>Nothing is shared from this device yet. Choose folders in <Link to="/devices">Devices</Link>.</>
        : 'This folder is empty.'
    }
  }

  const selectedRows = rows.filter((row) => selected.includes(row.key))
  const canCopy = selectedRows.some((row) => row.kind === 'file')
  // Files can only be pasted inside a shared folder on a device that is awake.
  const canPaste = clipboard !== null && place.deviceId !== null && place.path.length > 0 && online

  function navigate(next: Place) {
    setBackStack((stack) => [...stack, place])
    setPlace(next)
    setSelected([])
    setNotice(null)
  }

  function goBack() {
    const previous = backStack[backStack.length - 1]
    if (!previous) return
    setBackStack(backStack.slice(0, -1))
    setPlace(previous)
    setSelected([])
    setNotice(null)
  }

  function goUp() {
    if (parent) navigate(parent)
  }

  function open(row: Row) {
    if (row.kind !== 'folder') return
    navigate(
      place.deviceId === null
        ? { deviceId: row.key, path: [] }
        : { deviceId: place.deviceId, path: [...place.path, row.name] },
    )
  }

  function selectRow(row: Row, event: MouseEvent) {
    const toggle = event.metaKey || event.ctrlKey
    setSelected((current) => {
      if (!toggle) return [row.key]
      return current.includes(row.key) ? current.filter((item) => item !== row.key) : [...current, row.key]
    })
  }

  function copySelection() {
    const files = selectedRows.filter((row) => row.kind === 'file')
    if (place.deviceId === null || !currentDevice || files.length === 0) {
      setNotice("Select one or more files to copy. Folders can't be copied yet.")
      return
    }
    setClipboard({
      deviceId: place.deviceId,
      deviceName: currentDevice.displayName,
      path: place.path,
      files: files.map((row) => ({ name: row.name, sizeBytes: row.sizeBytes ?? 0 })),
    })
    setNotice(null)
  }

  // Pasting queues the transfer; copying alone never moves any bytes.
  async function paste() {
    if (!clipboard || !currentDevice || !canPaste) return
    if (clipboard.deviceId === place.deviceId && clipboard.path.join('/') === place.path.join('/')) {
      setNotice('Choose a different folder to paste into.')
      return
    }
    try {
      for (const file of clipboard.files) {
        await enqueueTransfer({
          name: file.name,
          type: extensionOf(file.name),
          size: formatBytes(file.sizeBytes),
          source: clipboard.deviceName,
          destination: currentDevice.displayName,
        })
      }
      const count = clipboard.files.length
      setNotice(
        <>Queued {count} {count === 1 ? 'file' : 'files'} for {currentDevice.displayName}. <Link to="/transfers">View queue</Link></>,
      )
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not queue the transfer.')
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const command = event.metaKey || event.ctrlKey
    if (command && event.key.toLowerCase() === 'c') {
      event.preventDefault()
      copySelection()
    } else if (command && event.key.toLowerCase() === 'v') {
      event.preventDefault()
      void paste()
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

  if (!devices) return error ? <p className="files-error">{error}</p> : null

  const itemCount = rows.length
  const footerText = atRoot
    ? `${itemCount} ${itemCount === 1 ? 'device' : 'devices'}`
    : `${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${currentDevice?.displayName ?? ''}`

  return (
    <section className="files">
      {error && <p className="files-error">{error}</p>}

      <div className="files-pathbar">
        <button type="button" className="files-icon-button" onClick={goBack} disabled={backStack.length === 0} aria-label="Back" title="Back">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <button type="button" className="files-icon-button" onClick={goUp} disabled={!parent} aria-label="Up one folder" title="Up one folder">
          <ArrowUp size={20} aria-hidden="true" />
        </button>
        <nav className="files-breadcrumb" aria-label="Current location">
          <button type="button" onClick={() => navigate(rootPlace)} disabled={atRoot}>~</button>
          {place.deviceId !== null && (
            <>
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => navigate({ deviceId: place.deviceId, path: [] })} disabled={place.path.length === 0}>
                {currentDevice?.displayName ?? '…'}
              </button>
            </>
          )}
          {place.path.map((segment, index) => (
            <Fragment key={index}>
              <span aria-hidden="true">/</span>
              <button
                type="button"
                onClick={() => navigate({ deviceId: place.deviceId, path: place.path.slice(0, index + 1) })}
                disabled={index === place.path.length - 1}
              >
                {segment}
              </button>
            </Fragment>
          ))}
          <span aria-hidden="true">/</span>
        </nav>
        <button type="button" className="files-copy" onClick={copySelection} disabled={!canCopy}>
          <Copy size={16} aria-hidden="true" /> Copy
        </button>
      </div>

      {clipboard && (
        <div className="files-clipboard">
          <FileIcon size={28} strokeWidth={1.5} aria-hidden="true" />
          <div className="files-clipboard-text">
            <strong>
              {clipboard.files.length} {clipboard.files.length === 1 ? 'file' : 'files'} copied · {clipboard.files[0].name}
              {clipboard.files.length > 1 ? ` and ${clipboard.files.length - 1} more` : ''}
            </strong>
            <span>From {[clipboard.deviceName, ...clipboard.path].join(' / ')}</span>
          </div>
          <button
            type="button"
            className="files-paste"
            disabled={!canPaste}
            title={canPaste ? undefined : 'Open a shared folder on an online device to paste into it'}
            onClick={() => void paste()}
          >
            Paste here
          </button>
          <button type="button" className="files-icon-button" onClick={() => setClipboard(null)} aria-label="Clear copied files" title="Clear">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      )}

      {notice && <p className="files-notice" role="status">{notice}</p>}

      {/* Keyboard shortcuts work while the list has focus; clicking a row focuses it. */}
      <div
        className="files-list"
        role="group"
        tabIndex={0}
        aria-label="Files. Arrow keys select, Enter opens, Backspace goes up."
        onKeyDown={onKeyDown}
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
                    <CornerLeftUp size={22} strokeWidth={1.5} aria-hidden="true" />..
                  </span>
                </td>
                <td className="files-muted">—</td>
                <td>Parent directory</td>
              </tr>
            )}
            {rows.map((row) => {
              const Icon = getTransferIcon(row.name, row.kind === 'folder' ? 'folder' : extensionOf(row.name))
              const isSelected = selected.includes(row.key)
              return (
                <tr
                  key={row.key}
                  className={`files-row${isSelected ? ' files-row--selected' : ''}${row.offline ? ' files-row--offline' : ''}`}
                  aria-selected={isSelected}
                  onClick={(event) => selectRow(row, event)}
                  onDoubleClick={() => open(row)}
                >
                  <td>
                    <span className="files-name">
                      <Icon size={22} strokeWidth={1.5} aria-hidden="true" />
                      {row.name}
                    </span>
                  </td>
                  <td className="files-muted">{row.sizeBytes === null ? '—' : formatBytes(row.sizeBytes)}</td>
                  <td>{row.typeLabel}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {message && <p className="files-message">{message}</p>}
      </div>

      <footer className="files-footer">
        <span>{footerText}</span>
        <span className="files-shortcuts" aria-hidden="true">
          <span><kbd>Enter</kbd> Open</span>
          <span><kbd>Backspace</kbd> Up</span>
          <span><kbd>{commandKey}C</kbd> Copy</span>
          <span><kbd>{commandKey}V</kbd> Paste</span>
        </span>
      </footer>
    </section>
  )
}
