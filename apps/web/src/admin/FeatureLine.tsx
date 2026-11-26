// One line per setting, as on Server admin › Features (LIN-810), also used by Call quality and Sign-up & access: its
// name, what it does and its state, with Change opening its settings in place. The settings are the cards they always
// were, shown without their own title (CardInline).
import { useT } from '@linedesk/i18n/react'
import { type ReactNode, useId, useState } from 'react'
import { CardInline, type HelpContent, HelpTip } from '../ui/form.tsx'
import { helpContent } from '../ui/HelpTip.tsx'
import { Badge, Button } from '../ui/kit.tsx'
import { Skeleton } from '../ui/LoadStates.tsx'

/** A line's state in a word or two; null while it loads. `danger` for a state that needs the admin (sign-up closed). */
export type LineState = { text: string; on: boolean; danger?: boolean } | null

type LineProps = {
  title: string
  summary: string
  help?: HelpContent
  state: LineState
  open: boolean
  onToggle: () => void
  /** A line that only shows numbers (Reply delay, Flagged calls) opens with Show, not Change. */
  view?: boolean
  children: ReactNode
}

/** One line: its name, what it does and its state; Change (or Show) opens its settings under the line, Close folds them. */
export function FeatureLine({ title, summary, help, state, open, onToggle, view, children }: LineProps) {
  const t = useT()
  const bodyId = useId()
  return (
    <section className="k-card adm-feature" aria-label={title}>
      <div className="adm-feature-line">
        <div className="adm-feature-text">
          <b>
            {title}
            {help && <HelpTip {...helpContent(help)} />}
          </b>
          <span className="help">{summary}</span>
        </div>
        {state ? (
          <Badge tone={state.danger ? 'danger' : state.on ? 'ok' : 'neutral'}>{state.text}</Badge>
        ) : (
          <Skeleton width={72} height={20} className="sk-round" />
        )}
        <Button
          size="sm"
          variant={open ? 'ghost' : 'secondary'}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          {open ? t('admin.features.close') : view ? t('admin.features.show') : t('admin.features.change')}
        </Button>
      </div>
      {open && (
        <div id={bodyId} className="adm-feature-body">
          <CardInline.Provider value={true}>{children}</CardInline.Provider>
        </div>
      )}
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
