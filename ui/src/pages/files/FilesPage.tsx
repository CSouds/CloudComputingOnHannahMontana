import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext, useSearchParams } from 'react-router'
import AppNotice from '../../layout/AppNotice'
import type { Device } from '../../services/devices'
import { getDeviceShares } from '../../services/files'
import type { FileClipboard } from '../../services/files.types'
import { copyItem } from '../../services/transfers'
import { useGroupDevices } from '../../services/useGroupDevices'
import FilePane, { rootPlace, type Place } from './FilePane'
import './FilesPage.css'

const commandKey = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl+'

// Dual-pane explorer across every device: browse or drag and drop between either side.
export default function FilesPage() {
  const { result, error } = useGroupDevices()
  const [params] = useSearchParams()
  const [leftPlace, setLeftPlace] = useState<Place>(rootPlace)
  const [rightPlace, setRightPlace] = useState<Place>(rootPlace)
  const [activePane, setActivePane] = useState<'left' | 'right'>('left')
  const [clipboard, setClipboard] = useOutletContext<[FileClipboard | null, (next: FileClipboard | null) => void]>()
  const [dragPayload, setDragPayload] = useState<FileClipboard | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const openedRequest = useRef(false)

  const devices = result?.devices
  const destinationId = params.get('deviceId')
  const shareId = params.get('shareId')
  const destinationPath = params.get('path') ?? ''

  // Resolve a "Go to Files" link into the left pane when opened from Transfers or Home.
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
        if (share) setLeftPlace({ deviceId: destinationId, share, path: destinationPath.split('/').filter(Boolean) })
        else setNotice('The destination folder is no longer shared.')
      })
      .catch((err) => {
        if (controller.signal.aborted || openedRequest.current) return
        openedRequest.current = true
        setNotice(err instanceof Error ? err.message : 'Could not open the destination.')
      })
    return () => controller.abort()
  }, [destinationId, shareId, destinationPath, devices])

  const enqueueCopy = useCallback(async (
    payload: FileClipboard,
    targetDevice: Device,
    targetShareId: string,
    targetPath: string[],
  ) => {
    if (pending) return
    setPending(true)
    setNotice(null)
    try {
      const destPath = targetPath.join('/')
      for (const item of payload.items) {
        await copyItem({
          name: item.name,
          folder: item.kind === 'folder',
          source: payload.deviceName,
          destination: targetDevice.displayName,
          size: item.sizeBytes ?? 0,
          operation: {
            source: payload.deviceId,
            sourceShare: item.shareId,
            sourcePath: item.sourcePath,
            destination: targetDevice.id,
            destinationShare: targetShareId,
            destinationPath: destPath,
          },
        })
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not start the copy.')
    } finally {
      setPending(false)
    }
  }, [pending])

  if (!devices) return <AppNotice>{error}</AppNotice>

  return (
    <section className="files">
      {(notice ?? error) && <AppNotice>{notice ?? error}</AppNotice>}

      <div className="files-panes">
        <FilePane
          paneId="left"
          label="Left"
          active={activePane === 'left'}
          devices={devices}
          place={leftPlace}
          onPlaceChange={setLeftPlace}
          clipboard={clipboard}
          onCopy={setClipboard}
          dragPayload={dragPayload}
          onDragPayload={setDragPayload}
          onEnqueueCopy={enqueueCopy}
          onNotice={setNotice}
          pending={pending}
          setPending={setPending}
          onActivate={() => setActivePane('left')}
        />
        <FilePane
          paneId="right"
          label="Right"
          active={activePane === 'right'}
          devices={devices}
          place={rightPlace}
          onPlaceChange={setRightPlace}
          clipboard={clipboard}
          onCopy={setClipboard}
          dragPayload={dragPayload}
          onDragPayload={setDragPayload}
          onEnqueueCopy={enqueueCopy}
          onNotice={setNotice}
          pending={pending}
          setPending={setPending}
          onActivate={() => setActivePane('right')}
        />
      </div>

      <footer className="files-footer">
        <span>Drag items between panes, or copy in one pane and paste in the other.</span>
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
