import { Check, Copy, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createInvitation, type Invitation } from '../services/devices'

// Issues an invitation token for registering another device and shows it until dismissed.
export default function RegisterButton() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [invitation, setInvitation] = useState<Invitation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // Close the popover when the user presses anywhere outside it.
  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // Each press makes a fresh single-use token; an old one is never shown again.
  async function register() {
    setOpen(true)
    setLoading(true)
    setInvitation(null)
    setError(null)
    setCopied(false)
    try {
      setInvitation(await createInvitation())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not create an invitation.')
    } finally {
      setLoading(false)
    }
  }

  async function copy() {
    if (!invitation) return
    await navigator.clipboard.writeText(invitation.invitationToken)
    setCopied(true)
  }

  return (
    <div className="register" ref={rootRef}>
      <button className="register-button" type="button" onClick={register} disabled={loading}>
        <Plus size={18} aria-hidden="true" />
        Register
      </button>
      {open && (
        <div className="register-popover" role="dialog" aria-label="Register a device">
          {loading && <p className="register-hint">Creating invitation…</p>}
          {error && <p className="register-error">{error}</p>}
          {invitation && (
            <>
              <p className="register-hint">Paste this when the new device runs <code>FileTransfer register</code>.</p>
              <div className="register-token">
                <code>{invitation.invitationToken}</code>
                <button type="button" onClick={copy} aria-label="Copy invitation token" title="Copy">
                  {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                </button>
              </div>
              <p className="register-hint">
                Works once. Expires at {new Date(invitation.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
