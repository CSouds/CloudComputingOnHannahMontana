import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useGroupDevices } from '../../services/useGroupDevices'
import { browse, formatBytes, localAgent, type Share, type ShareEntry } from '../../services/lan'
import { queueCopy } from '../../services/transfers'
import './Lan.css'

interface SelectedFile {
  device: string
  deviceName: string
  share: string
  path: string
  file: ShareEntry
}

export default function FilesPage() {
  const { result: group, error: deviceError } = useGroupDevices()
  const [params, setParams] = useSearchParams()
  const deviceId = params.get('device') ?? ''
  const shareId = params.get('share')
  const selectedPath = params.get('path') ?? ''
  const device = group?.devices.find((candidate) => candidate.id === deviceId)
  const [listing, setListing] = useState<{ shares?: Share[]; entries?: ShareEntry[] } | null>(null)
  const [writable, setWritable] = useState(false)
  const [clipboard, setClipboard] = useState<SelectedFile | null>(null)
  const [folderName, setFolderName] = useState('')
  const [pending, setPending] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setListing(null)
    setWritable(false)
    setError(null)
    if (deviceId) {
      void Promise.all([
        browse({ device: deviceId, share: shareId, path: selectedPath }, signal),
        shareId ? browse({ device: deviceId, share: null, path: '' }, signal) : null,
      ]).then(([directory, shares]) => {
        if (signal.aborted) return
        setListing(directory)
        setWritable(shares?.shares?.some((share) => share.id === shareId && share.writable) ?? false)
      }).catch((err) => {
        if (!signal.aborted) setError(err instanceof Error ? err.message : 'Could not load this folder.')
      })
    }
    return () => controller.abort()
  }, [deviceId, shareId, selectedPath, refresh])

  function open(device: string, share?: string, path = '') {
    setListing(null)
    setWritable(false)
    setError(null)
    setNotice('')
    setFolderName('')
    const next = new URLSearchParams()
    if (device) next.set('device', device)
    if (share) next.set('share', share)
    if (path) next.set('path', path)
    setParams(next)
  }

  function up() {
    if (selectedPath && shareId) open(deviceId, shareId, selectedPath.split('/').slice(0, -1).join('/'))
    else if (shareId) open(deviceId)
    else open('')
  }

  function inside(name: string) {
    return selectedPath ? `${selectedPath}/${name}` : name
  }

  async function newFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = folderName.trim()
    if (!name || name.includes('/') || name.includes('\\')) {
      setError('Enter one folder name.')
      return
    }
    setError(null)
    setPending(true)
    try {
      await localAgent('mkdir', { device: deviceId, share: shareId, path: inside(name) })
      setFolderName('')
      setRefresh((value) => value + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the folder.')
    } finally {
      setPending(false)
    }
  }

  async function paste() {
    if (!clipboard || !device || !shareId) return
    setError(null)
    setPending(true)
    try {
      await queueCopy({
        source: clipboard.deviceName,
        destination: device.displayName,
        size: clipboard.file.size,
        operation: {
          source: clipboard.device, sourceShare: clipboard.share, sourcePath: clipboard.path,
          destination: device.id, destinationShare: shareId, destinationPath: selectedPath,
        },
      })
      setNotice(`Queued ${clipboard.file.name}.`)
      setClipboard(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not queue this file.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="lan-panel">
      <div className="lan-toolbar">
        {deviceId && <button type="button" disabled={pending} onClick={up}>Up</button>}
        <h2>{device?.displayName ?? 'Shared folders'}{selectedPath && ` / ${selectedPath}`}</h2>
        {deviceId && (
          <button type="button" onClick={() => {
            setError(null)
            setRefresh((value) => value + 1)
          }}>Refresh</button>
        )}
      </div>
      {clipboard && (
        <div className="lan-toolbar">
          <strong>Copied {clipboard.file.name}</strong>
          <button type="button" disabled={pending || !writable || clipboard.device === deviceId} onClick={() => void paste()}>
            Paste here
          </button>
          <button type="button" onClick={() => setClipboard(null)}>Clear</button>
        </div>
      )}
      {(error ?? deviceError) && <p role="alert">{error ?? deviceError}</p>}
      {notice && <p role="status">{notice} <Link to="/transfers">View transfers</Link></p>}
      {!deviceId && (
        <ul className="lan-list">
          {group?.devices.map((peer) => (
            <li key={peer.id}>
              <button type="button" disabled={!peer.online} onClick={() => open(peer.id)}>
                {peer.displayName}
              </button>
              {!peer.online && <span>Offline</span>}
            </li>
          ))}
        </ul>
      )}
      {deviceId && !listing && !error && <p role="status">Loading shared folders…</p>}
      {listing?.shares && (
        <ul className="lan-list">
          {listing.shares.map((share) => (
            <li key={share.id}>
              <button type="button" onClick={() => open(deviceId, share.id)}>{share.name}</button>
              <span>{share.writable ? 'Read and write' : 'Read-only'}</span>
            </li>
          ))}
          {listing.shares.length === 0 && <li>This device has no shared folders.</li>}
        </ul>
      )}
      {writable && (
        <form className="lan-toolbar" onSubmit={(event) => void newFolder(event)}>
          <label>Folder name <input required value={folderName} onChange={(event) => setFolderName(event.target.value)} /></label>
          <button type="submit" disabled={pending}>Create folder</button>
        </form>
      )}
      {listing?.entries && (
        <ul className="lan-list">
          {listing.entries.map((entry) => (
            <li key={entry.name}>
              {entry.directory && shareId ? (
                <button type="button" onClick={() => open(deviceId, shareId, inside(entry.name))}>{entry.name}</button>
              ) : (
                <>
                  <span>{entry.name}</span>
                  <span>{formatBytes(entry.size)}</span>
                  <button type="button" disabled={!shareId || !device} onClick={() => {
                    if (shareId && device) {
                      setClipboard({ device: deviceId, deviceName: device.displayName, share: shareId, path: inside(entry.name), file: entry })
                      setNotice('')
                    }
                  }}>Copy</button>
                </>
              )}
            </li>
          ))}
          {listing.entries.length === 0 && <li>This folder is empty.</li>}
        </ul>
      )}
    </div>
  )
}
