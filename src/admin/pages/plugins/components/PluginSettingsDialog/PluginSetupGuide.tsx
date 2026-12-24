/**
 * The setup steps a plugin declares (`setupSteps` in its manifest), shown in
 * its settings window, and the information button that opens them.
 */
import { useRef, useState } from 'react'
import { Button } from '@ui/components/Button'
import { Input } from '@ui/components/Input'
import type { PluginSetupSteps } from '@core/persistence'
import { CircleAlertSolidIcon } from 'pixel-art-icons/icons/circle-alert-solid'
import { CopySolidIcon } from 'pixel-art-icons/icons/copy-solid'
import { ExternalLinkSolidIcon } from 'pixel-art-icons/icons/external-link-solid'
import styles from './PluginSetupGuide.module.css'

interface PluginSetupGuideButtonProps {
  open: boolean
  /** The id of the guide this button shows. */
  controls: string
  onToggle: () => void
}

export function PluginSetupGuideButton({ open, controls, onToggle }: PluginSetupGuideButtonProps) {
  return (
    <Button
      variant="ghost"
      size="xs"
      iconOnly
      type="button"
      active={open}
      aria-label="Setup steps"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      // No `tooltip`: with `aria-expanded` it remounts the button, which loses focus.
      onClick={onToggle}
    >
      {/* The set has no "i" in a circle; its "!" upside down is one. */}
      <CircleAlertSolidIcon size={16} className={styles.infoIcon} aria-hidden="true" />
    </Button>
  )
}

export function PluginSetupGuide({ id, steps }: { id: string; steps: PluginSetupSteps }) {
  return (
    <section id={id} className={styles.guide} aria-label="Setup steps">
      <ol className={styles.steps}>
        {steps.map((step, index) => (
          <li key={index} className={styles.step}>
            <span className={styles.number} aria-hidden="true">{index + 1}</span>
            <div className={styles.content}>
              <p className={styles.title}>{step.title}</p>
              {step.text && <p className={styles.text}>{step.text}</p>}
              {step.copy && <CopyRow label={step.title} value={step.copy} />}
              {step.link && (
                <a className={styles.link} href={step.link.url} target="_blank" rel="noopener noreferrer">
                  {step.link.label}
                  <ExternalLinkSolidIcon size={12} aria-hidden="true" />
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch (_err) {
      // Clipboard access can be blocked; the value is selected so it can be copied by hand.
      inputRef.current?.select()
    }
  }

  return (
    <div className={styles.copyRow}>
      <Input
        ref={inputRef}
        fieldSize="sm"
        value={value}
        readOnly
        spellCheck={false}
        aria-label={label}
        onFocus={(event) => event.currentTarget.select()}
      />
      <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
        <CopySolidIcon size={12} aria-hidden="true" />
        <span role="status">{copied ? 'Copied' : 'Copy'}</span>
      </Button>
    </div>
  )
}
