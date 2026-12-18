import { ArrowLeft, ArrowUp, Copy, CornerLeftUp, FolderPlus, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router'
import { getDeviceShares, listSharedDirectory, type FileEntry, type Share } from '../../services/files'
import { localAgent } from '../../services/lan'
import type { FileClipboard } from '../../services/files.types'
import { copyItem, getTransfers, getTransferError, subscribeTransfers } from '../../services/transfers'
import { useGroupDevices } from '../../services/useGroupDevices'
import getTransferIcon from '../transfers/getTransferIcon'
import { extensionOf, fileTypeLabel, formatBytes } from './fileInfo'
import './FilesPage.css'

// Where the browser is: the virtual ~/ root listing devices, a device's list of shares,
// or a folder inside one share (`path` is relative to the share).
interface Place {
  deviceId: string | null
  share: Share | null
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

interface Listing {
  key: string
  entries: FileEntry[]
  shares?: Share[] // set when listing a device's shares
  error?: string
}

const rootPlace: Place = { deviceId: null, share: null, path: [] }
const deviceRoot = (deviceId: string): Place => ({ deviceId, share: null, path: [] })
const placeKey = (place: Place) => `${place.deviceId ?? ''}|${place.share?.id ?? ''}|${place.path.join('/')}`
const commandKey = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl+'

function parentOf(place: Place): Place | null {
  if (place.deviceId === null) return null
  if (!place.share) return rootPlace
  if (place.path.length === 0) return deviceRoot(place.deviceId)
  return { ...place, path: place.path.slice(0, -1) }
}

// One explorer across every device: ~/ lists devices, ~/<device>/ lists what that device shares.
export default function FilesPage() {
  const { result, error } = useGroupDevices()
  const [params] = useSearchParams()
  const [place, setPlace] = useState<Place>(rootPlace)
  const [backStack, setBackStack] = useState<Place[]>([])
  const [listing, setListing] = useState<Listing | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [clipboard, setClipboard] = useOutletContext<[FileClipboard | null, (next: FileClipboard | null) => void]>()
  const transfers = useSyncExternalStore(subscribeTransfers, getTransfers)
  const transferError = useSyncExternalStore(subscribeTransfers, getTransferError)
  const [batch, setBatch] = useState<{ destination: string; ids: string[] } | null>(null)
  const [notice, setNotice] = useState<ReactNode>(null)
  const [folderName, setFolderName] = useState<string | null>(null) // null while the new-folder field is closed
  const [pending, setPending] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const openedRequest = useRef(false)

  const devices = result?.devices
  const currentDevice = devices?.find((device) => device.id === place.deviceId)
  const online = currentDevice?.online ?? false
  const key = placeKey(place)
  const relativePath = place.path.join('/')
  const copiesHere = transfers?.jobs.filter((job) => {
    const target = job.destinationLocation
    return job.state === 'completed' && target && target.device === place.deviceId
      && target.share === place.share?.id && target.path === relativePath
  }).length
  const jobs = batch?.destination === key ? transfers?.jobs.filter((job) => batch.ids.includes(job.id)) ?? [] : []
  const completed = jobs.filter((job) => job.state === 'completed')
  const inProgress = jobs.some((job) => job.state === 'active' || job.state === 'queued')
  const problem = jobs.find((job) => job.state === 'failed' || job.state === 'canceled')
  const destinationId = params.get('deviceId')
  const shareId = params.get('shareId')
  const destinationPath = params.get('path') ?? ''

  // Resolve the current share by ID so renamed devices and permission changes are respected.
  useEffect(() => {
    if (!destinationId || !shareId || !devices || openedRequest.current) return
    const match = devices.find((device) => device.id === destinationId)
    if (!match?.online) {
      setNotice('The destination is offline or no longer in this group.')
      openedRequest.current = true
      return
    }
    const controller = new AbortController()
    getDeviceShares(destinationId, controller.signal)
      .then((shares) => {
        if (controller.signal.aborted || openedRequest.current) return
        openedRequest.current = true
        const share = shares.find((item) => item.id === shareId)
        if (share) setPlace({ deviceId: destinationId, share, path: destinationPath.split('/').filter(Boolean) })
        else setNotice('The destination folder is no longer shared.')
      })
      .catch((err) => {
        if (controller.signal.aborted || openedRequest.current) return
        openedRequest.current = true
        setNotice(err instanceof Error ? err.message : 'Could not open the destination.')
      })
    return () => controller.abort()
  }, [destinationId, shareId, destinationPath, devices])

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

  // While choosing a destination, pick up permission changes from the owner
  // on the next device refresh, even if this folder is already open.
  useEffect(() => {
    const { deviceId, share } = place
    if (!online || !deviceId || !share || !clipboard || clipboard.deviceId === deviceId) return
    const controller = new AbortController()
    getDeviceShares(deviceId, controller.signal).then((shares) => {
      if (controller.signal.aborted) return
      const updated = shares.find((item) => item.id === share.id)
      if (!updated) {
        setPlace(deviceRoot(deviceId))
        setNotice('This folder is no longer shared.')
      } else if (updated.writable !== share.writable) {
        setPlace({ ...place, share: updated })
        if (!updated.writable) setFolderName(null)
      }
    }).catch(() => {
      // A transient refresh failure leaves the existing listing in place.
    })
    return () => controller.abort()
  }, [clipboard, devices, online, place])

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
    rows = currentListing.shares
      ? currentListing.shares.map((share): Row => ({
        key: share.id,
        name: share.name,
        kind: 'folder',
        sizeBytes: null,
        typeLabel: share.writable ? 'Shared folder' : 'Shared folder · Read-only',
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
  // Items can only be pasted into a writable shared folder on another device that is awake.
  const writable = !!place.share?.writable && !!currentListing && !currentListing.error
  const canPaste = clipboard !== null && writable && online && clipboard.deviceId !== place.deviceId
  const pasteHint = !clipboard || canPaste ? undefined
    : clipboard.deviceId === place.deviceId ? 'Open a shared folder on a different device to paste into it'
      : 'Open a writable shared folder on an online device to paste into it'

  const ClipboardIcon = clipboard && getTransferIcon(clipboard.items[0].name, clipboard.items[0].kind)

  function navigate(next: Place) {
    openedRequest.current = true
    setBackStack((stack) => [...stack, place])
    setPlace(next)
    setSelected([])
    setNotice(null)
    setFolderName(null)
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
    if (row.kind !== 'folder' || row.offline) return
    if (place.deviceId === null) navigate(deviceRoot(row.key))
    else if (!place.share) {
      const share = currentListing?.shares?.find((candidate) => candidate.id === row.key)
      if (share) navigate({ deviceId: place.deviceId, share, path: [] })
    } else navigate({ ...place, path: [...place.path, row.name] })
  }

  function selectRow(row: Row, event: MouseEvent) {
    const toggle = event.metaKey || event.ctrlKey
    setSelected((current) => {
      if (!toggle) return [row.key]
      return current.includes(row.key) ? current.filter((item) => item !== row.key) : [...current, row.key]
    })
  }

  function copySelection() {
    if (!currentDevice || !canCopy) return
    const share = place.share
    setClipboard({
      deviceId: currentDevice.id,
      deviceName: currentDevice.displayName,
      location: [currentDevice.displayName, ...(share ? [share.name, ...place.path] : [])],
      items: selectedRows.map(({ key, name, sizeBytes, kind }) => ({
        name, sizeBytes, kind,
        shareId: share?.id ?? key,
        // A share itself is a folder. Its display name isn't a path inside it.
        sourcePath: share ? [...place.path, name].join('/') : '.',
      })),
    })
    setNotice(null)
    setBatch(null)
  }

  async function paste() {
    if (pending || !clipboard || !currentDevice || !place.share || !canPaste) return
    setPending(true)
    setNotice(null)
    const ids: string[] = []
    try {
      for (const item of clipboard.items) {
        const id = await copyItem({
          name: item.name,
          folder: item.kind === 'folder',
          source: clipboard.deviceName,
          destination: currentDevice.displayName,
          size: item.sizeBytes ?? 0,
          operation: {
            source: clipboard.deviceId,
            sourceShare: item.shareId,
            sourcePath: item.sourcePath,
            destination: currentDevice.id,
            destinationShare: place.share.id,
            destinationPath: place.path.join('/'),
          },
        })
        ids.push(id)
        setBatch({ destination: key, ids: [...ids] })
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not start the copy.')
    } finally {
      setPending(false)
    }
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = folderName?.trim() ?? ''
    if (!place.deviceId || !place.share) return
    if (!name || name.includes('/') || name.includes('\\')) {
      setNotice('Enter one folder name.')
      return
    }
    setPending(true)
    try {
      await localAgent('mkdir', { device: place.deviceId, share: place.share.id, path: [...place.path, name].join('/') })
      setFolderName(null)
      setNotice(null)
      setRefresh((value) => value + 1)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not create the folder.')
    } finally {
      setPending(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const command = event.metaKey || event.ctrlKey
    if (event.target !== event.currentTarget) return // leave keys alone while typing a folder name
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
              <button type="button" onClick={() => place.deviceId && navigate(deviceRoot(place.deviceId))} disabled={!place.share}>
                {currentDevice?.displayName ?? '…'}
              </button>
            </>
          )}
          {place.share && (
            <>
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => navigate({ ...place, path: [] })} disabled={place.path.length === 0}>
                {place.share.name}
              </button>
            </>
          )}
          {place.path.map((segment, index) => (
            <Fragment key={index}>
              <span aria-hidden="true">/</span>
              <button
                type="button"
                onClick={() => navigate({ ...place, path: place.path.slice(0, index + 1) })}
                disabled={index === place.path.length - 1}
              >
                {segment}
              </button>
            </Fragment>
          ))}
          <span aria-hidden="true">/</span>
        </nav>
        {writable && online && (
          <button type="button" className="files-copy" onClick={() => setFolderName(folderName === null ? '' : null)} disabled={pending}>
            <FolderPlus size={16} aria-hidden="true" /> New folder
          </button>
        )}
        <button type="button" className="files-copy" onClick={copySelection} disabled={!canCopy}>
          <Copy size={16} aria-hidden="true" /> Copy
        </button>
      </div>

      {folderName !== null && (
        <form className="files-newfolder" onSubmit={(event) => void createFolder(event)}>
          <label>
            Folder name
            <input autoFocus required value={folderName} onChange={(event) => setFolderName(event.target.value)}
              onKeyDown={(event) => event.key === 'Escape' && setFolderName(null)} />
          </label>
          <button type="submit" className="files-paste" disabled={pending}>Create</button>
          <button type="button" className="files-icon-button" onClick={() => setFolderName(null)} aria-label="Cancel" title="Cancel">
            <X size={20} aria-hidden="true" />
          </button>
        </form>
      )}

      {clipboard && ClipboardIcon && (
        <div className="files-clipboard">
          <ClipboardIcon size={28} strokeWidth={1.5} aria-hidden="true" />
          <div className="files-clipboard-text">
            <strong>
              {clipboard.items[0].name}
              {clipboard.items.length > 1 && ' and ' + (clipboard.items.length - 1) + ' more'}
            </strong>
            <span>Copied from {clipboard.location.join(' / ')}</span>
            {place.share && !place.share.writable && place.deviceId !== clipboard.deviceId && (
              <span>Read only. Turn off Read only for this folder on {currentDevice?.displayName} in Devices.</span>
            )}
          </div>
          <button
            type="button"
            className="files-paste"
            disabled={!canPaste || pending}
            title={pasteHint}
            onClick={() => void paste()}
          >
            Paste here
          </button>
          <button type="button" className="files-icon-button" onClick={() => setClipboard(null)} aria-label="Clear copied items" title="Clear">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      )}

      <p className="files-notice" role="status">
        {notice ?? (jobs.length > 0 && (
          problem ? <>{problem.error || 'Copy canceled.'} <Link to="/transfers">View transfers</Link></>
          : inProgress && transferError ? transferError
          : inProgress && transfers?.paused ? <Link to="/transfers">Transfers paused. Resume transfers</Link>
          : inProgress || pending ? <>Copying… <Link to="/transfers">View progress</Link></>
          : completed.length === 1 ? <>Saved as {completed[0].savedAs ?? completed[0].name}</>
          : <>Copied {completed.length} items.</>
        ))}
      </p>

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
