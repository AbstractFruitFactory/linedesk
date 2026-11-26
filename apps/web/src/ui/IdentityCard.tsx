// The one identity card on top of Workspace settings › General and User settings › Profile (LIN-837): the mark (the
// workspace's square or the person's round picture, both 48px), the name large, one grey line, and Edit at the right,
// which opens the fields under a hairline. Styles in identity-card.css.
import { useT } from '@linedesk/i18n/react'
import type { ReactNode } from 'react'
import { CardInline } from './form.tsx'
import { Button } from './kit.tsx'
import { Skeleton } from './LoadStates.tsx'
import './identity-card.css'

/** The marks' one size: a workspace's square and a person's picture are as large as each other. */
export const IDENTITY_MARK = 48 as const

type Props = {
  /** What the card is, for screen readers ("General", "Profile"). */
  label: string
  /** The 48px mark (WorkspaceMark size "lg", Avatar size IDENTITY_MARK). */
  mark: ReactNode
  name: ReactNode
  /** One grey line under the name. */
  line: ReactNode
  /** The button's word while the fields are closed (Edit, Details); open, it is Close, as on every line. */
  editLabel: string
  open: boolean
  onToggle: () => void
  /** The id of the fields' area (the button's aria-controls). */
  bodyId: string
  /** The fields, shown under a hairline while open; their cards show without their own title (CardInline). */
  children: ReactNode
  /** The fields are their own cards (CardInline off). */
  cardsInside?: boolean
}

export function IdentityCard({
  label,
  mark,
  name,
  line,
  editLabel,
  open,
  onToggle,
  bodyId,
  children,
  cardsInside,
}: Props) {
  const t = useT()
  return (
    <section className="k-card k-identity" aria-label={label}>
      <div className="k-identity-head">
        {mark}
        <div className="k-identity-text">
          <h2>{name}</h2>
          {line}
        </div>
        <Button
          size="sm"
          variant={open ? 'ghost' : 'secondary'}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          {open ? t('admin.features.close') : editLabel}
        </Button>
      </div>
      {open && (
        <div id={bodyId} className="k-feature-body">
          {cardsInside ? children : <CardInline.Provider value={true}>{children}</CardInline.Provider>}
        </div>
      )}
    </section>
  )
}

/** The card while its name is not known yet: the mark, the name and line as grey bars, the button's shape. */
export function SkeletonIdentityCard({ round }: { round?: boolean }) {
  return (
    <div className="k-identity-head">
      <Skeleton width={IDENTITY_MARK} height={IDENTITY_MARK} className={round ? 'sk-round' : undefined} />
      <div className="k-identity-text">
        <Skeleton shape="text" width={160} />
        <Skeleton shape="text" width={200} />
      </div>
      <Skeleton width={52} height={28} />
    </div>
  )
}
