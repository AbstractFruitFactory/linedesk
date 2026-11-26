// One line per setting, as on Server admin › Features (LIN-810), also used by Call quality, Sign-up & access and
// Workspace settings › General (Calls, LIN-837): its name, what it does and its state, with Change opening its
// settings in place. The settings are the cards they always were, shown without their own title (CardInline). Billing's own page uses the same line as a link to a page of its
// own (`LinkLine`).
import { useT } from '@linedesk/i18n/react'
import { type ReactNode, useId, useState } from 'react'
import { CardInline, type HelpContent, HelpTip } from '../ui/form.tsx'
import { helpContent } from '../ui/HelpTip.tsx'
import { Badge, Button } from '../ui/kit.tsx'
import { Skeleton } from '../ui/LoadStates.tsx'

/**
 * A line's state in a word or two; null while it loads. `danger` for a state that needs the admin (sign-up closed),
 * `warning` for one that needs a look soon (bills owing money).
 */
export type LineState = { text: string; on: boolean; danger?: boolean; warning?: boolean } | null

const stateTone = (state: NonNullable<LineState>) =>
  state.danger ? 'danger' : state.warning ? 'warning' : state.on ? 'ok' : 'neutral'

type HeadProps = {
  title: string
  summary: string
  help?: HelpContent
  /** `undefined`: a line with no state of its own (no badge, no skeleton). */
  state: LineState | undefined
  action: ReactNode
}

/** The line itself: name and what it does, its state as a badge, and its button at the right. */
function LineHead({ title, summary, help, state, action }: HeadProps) {
  return (
    <div className="adm-feature-line">
      <div className="adm-feature-text">
        <b>
          {title}
          {help && <HelpTip {...helpContent(help)} />}
        </b>
        <span className="help">{summary}</span>
      </div>
      {state ? (
        <Badge tone={stateTone(state)}>{state.text}</Badge>
      ) : (
        state === null && <Skeleton width={72} height={20} className="sk-round" />
      )}
      {action}
    </div>
  )
}

type LineProps = {
  title: string
  summary: string
  help?: HelpContent
  /** `undefined`: a line with no state of its own (Export calls). */
  state: LineState | undefined
  open: boolean
  onToggle: () => void
  /** A line that only shows numbers (Reply delay, Flagged calls) opens with Show, not Change. */
  view?: boolean
  /** The button's word when it is neither Change nor Show (Export calls: Export…). */
  label?: string
  children: ReactNode
}

/** One line: its name, what it does and its state; Change (or Show) opens its settings under the line, Close folds them. */
export function FeatureLine({ title, summary, help, state, open, onToggle, view, label, children }: LineProps) {
  const t = useT()
  const bodyId = useId()
  return (
    <section className="k-card adm-feature" aria-label={title}>
      <LineHead
        title={title}
        summary={summary}
        help={help}
        state={state}
        action={
          <Button
            size="sm"
            variant={open ? 'ghost' : 'secondary'}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
          >
            {open
              ? t('admin.features.close')
              : (label ?? (view ? t('admin.features.show') : t('admin.features.change')))}
          </Button>
        }
      />
      {open && (
        <div id={bodyId} className="adm-feature-body">
          <CardInline.Provider value={true}>{children}</CardInline.Provider>
        </div>
      )}
    </section>
  )
}

type LinkLineProps = Omit<HeadProps, 'action'> & {
  /** The page the line opens (a hash link, so ⌘-click opens a new tab). */
  href: string
  /** The button's word: Open, or what the page is for (Connect, Change). */
  label: string
}

/** A line that opens a page of its own instead of settings in place (Billing's parts): its button is a link. */
export function LinkLine({ href, label, ...head }: LinkLineProps) {
  return (
    <section className="k-card adm-feature" aria-label={head.title}>
      <LineHead
        {...head}
        action={
          <a className="k-btn k-btn-secondary k-btn-sm" href={href}>
            <span>{label}</span>
          </a>
        }
      />
    </section>
  )
}

/** An area's heading above its lines (Phone, Voice, …). */
export const LineGroup = ({ children }: { children: ReactNode }) => <h3 className="adm-feature-group">{children}</h3>

/** Which lines of a page are open; `first` opens some on arrival (a link to one setting). */
export function useOpenLines<Id extends string>(first: readonly Id[] = []) {
  const [open, setOpen] = useState<ReadonlySet<Id>>(() => new Set(first))
  return (id: Id) => ({
    open: open.has(id),
    onToggle: () =>
      setOpen(prev => {
        const next = new Set(prev)
        if (!next.delete(id)) next.add(id)
        return next
      }),
  })
}

export const onOff = (on: boolean | undefined, t: ReturnType<typeof useT>): LineState =>
  on === undefined ? null : { text: on ? t('admin.features.on') : t('admin.features.off'), on }
