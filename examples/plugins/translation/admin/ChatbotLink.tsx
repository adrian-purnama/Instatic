import { Alert, Button } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useRef, useState } from 'react'
import { Info } from './Info'

/** The address the owner gives their own chatbot, such as Claude, to translate with. */
export function ChatbotLink({ call }: { call(path: string, body?: unknown): Promise<unknown> }) {
  /** Undefined until known, or when this user may not manage it. */
  const [secret, setSecret] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  const asked = useRef(false)
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    call('assistant').then((answer) => setSecret((answer as { secret: string }).secret), () => undefined)
  }, [call])

  async function change(next: string) {
    setCopied(false)
    setError('')
    try {
      await call('assistant', { secret: next })
      setSecret(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.')
    }
  }
  const create = () => change([...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, '0')).join(''))

  if (secret === undefined) return null
  const link = `${location.origin}/_instatic/plugins/fedier.translation/mcp?key=${secret}`
  return (
    <div className="setting">
      <span>
        Chatbot link (MCP){' '}
        <Info about="the chatbot link">
          Add this link as a custom connector in Claude or another chatbot, then ask: “Translate my website to Japanese.” Keep it private:
          anyone with it can change your translations, and nothing else.
        </Info>
      </span>
      <span className="codes">
        {secret ? (
          <>
            <Button
              variant="secondary"
              onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setError(`Copy it yourself: ${link}`))}
            >
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <Button variant="ghost" onClick={() => void create()}>Replace</Button>
            <Button variant="ghost" onClick={() => void change('')}>Turn off</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => void create()}>Create link</Button>
        )}
      </span>
      {error && <Alert tone="danger" title="That did not work">{error}</Alert>}
    </div>
  )
}
