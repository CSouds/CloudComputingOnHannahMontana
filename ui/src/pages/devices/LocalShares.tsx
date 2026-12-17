import { useEffect, useState, type FormEvent } from 'react'
import { localAgent, type Share } from '../../services/lan'
import '../files/Lan.css'

export default function LocalShares() {
  const [shares, setShares] = useState<Share[] | null>(null)
  const [name, setName] = useState('')
  const [directory, setDirectory] = useState('')
  const [writable, setWritable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void localAgent<Share[]>('shares', {}, controller.signal).then(setShares).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load shares.')
    })
    return () => controller.abort()
  }, [])

  async function change(route: 'share' | 'unshare', body: object) {
    setBusy(true)
    setError(null)
    try {
      setShares(await localAgent<Share[]>(route, body))
      if (route === 'share') {
        setName('')
        setDirectory('')
        setWritable(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the share.')
    } finally {
      setBusy(false)
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void change('share', { name: name.trim(), directory: directory.trim(), writable })
  }

  return (
    <section className="lan-panel" aria-labelledby="local-shares">
      <h2 id="local-shares">Shared folders on this device</h2>
      {error && <p role="alert">{error}</p>}
      <form className="lan-toolbar" onSubmit={add}>
        <label>Share name <input required maxLength={128} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Absolute folder path <input required value={directory} onChange={(event) => setDirectory(event.target.value)} /></label>
        <label><input type="checkbox" checked={writable} onChange={(event) => setWritable(event.target.checked)} /> Allow writes</label>
        <button type="submit" disabled={busy}>Share folder</button>
      </form>
      <ul className="lan-list">
        {shares?.map((share) => (
          <li key={share.id}>
            <strong>{share.name}</strong>
            <span>{share.directory}</span>
            <span>{share.writable ? 'Read and write' : 'Read-only'}</span>
            <button type="button" disabled={busy} onClick={() => void change('unshare', { id: share.id })}>Unshare</button>
          </li>
        ))}
        {shares?.length === 0 && <li>No folders are shared.</li>}
      </ul>
    </section>
  )
}
