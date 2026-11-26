// Workspace settings › General › Recordings (a line under Calls, LIN-837): how long call recordings are kept. Older
// recordings are deleted by a daily job on the server; the call itself, its transcript and summary stay. With recording
// off on the server (no recording store) the choice stays as saved but greyed out: nothing is recorded until recording
// is turned on. The notice the assistant says after the greeting is each assistant's own (Assistant › Rules, LIN-710).

import { inEeaOrUk, RECORDINGS_NOT_KEPT, recordingRetentionChoices } from '@linedesk/actions'
import { T, useT } from '@linedesk/i18n/react'
import { providerAudience } from '../providerAudience.ts'
import { useRun } from '../store.tsx'
import { appLink } from '../ui/AppLink.tsx'
import { Select, type SelectOption } from '../ui/controls.tsx'
import type { LineState } from '../ui/FeatureLine.tsx'
import { Note } from '../ui/kit.tsx'
import { Loading, Skeleton } from '../ui/LoadStates.tsx'
import { ReadOnlyNote } from './fields.tsx'
import { patchWorkspaceSettings, useWorkspaceSettings } from './settings-api.ts'
import { FormField } from '../ui/form.tsx'

type Days = (typeof recordingRetentionChoices)[number]
type Choice = `${Days}` | 'forever'

/** The retention choices, in the active language. */
function retentionOptions(t: ReturnType<typeof useT>): SelectOption<Choice>[] {
  return [
    ...recordingRetentionChoices.map(days => ({
      value: `${days}` as Choice,
      label:
        days === RECORDINGS_NOT_KEPT
          ? t('settings.recordings.dontKeep')
          : days === 365
            ? t('settings.recordings.oneYear')
            : t('settings.recordings.days', { days }),
    })),
    { value: 'forever', label: t('settings.recordings.forever') },
  ]
}
const choiceOf = (days: number | null): Choice => (days === null ? 'forever' : (`${days}` as Choice))
const daysOf = (choice: Choice): Days | null => (choice === 'forever' ? null : (Number(choice) as Days))

/**
 * Recording is off on this server: what turns it on. Server admins get the place (Server admin › Providers, Recording
 * storage); everyone else is told to ask (providerAudience.ts, as in MissingProviderNote).
 */
export function RecordingOffNote() {
  const t = useT()
  return (
    <Note tone="warning" title={t('settings.recordings.offOnServer')}>
      {providerAudience() === 'admin' ? (
        <T
          k="settings.recordings.offAdmin"
          values={{
            link: appLink('#admin/providers/recording'),
          }}
        />
      ) : (
        t('settings.recordings.offAsk')
      )}
    </Note>
  )
}

/** A retention longer than this (or forever) gets the hint to keep recordings only as long as they are needed. */
const LONG_RETENTION_DAYS = 90

export function Recordings({ canEdit, toast }: { canEdit: boolean; toast: (text: string) => void }) {
  const t = useT()
  const run = useRun()
  const settings = useWorkspaceSettings()
  const days = settings.data?.recordingRetentionDays
  const recordingOn = settings.data?.recordingOn ?? true
  const error = settings.data ? null : settings.error
  // Recording off on the server: the saved choices are shown but cannot change, they apply once it is on.
  const editable = canEdit && recordingOn
  // The law hints (legal review 2026-11-17, A4, A5): only warnings, the owner decides. By the workspace's country.
  const eu = inEeaOrUk(settings.data?.resolvedCountry)
  const recorded = recordingOn && days !== undefined && days !== RECORDINGS_NOT_KEPT
  const lawHints = [
    recorded && eu ? t('settings.recordings.lawConsentEu') : null,
    recorded && (days === null || days > LONG_RETENTION_DAYS) ? t('settings.recordings.lawLongRetention') : null,
  ].filter(Boolean)

  function change(choice: Choice) {
    const next = daysOf(choice)
    patchWorkspaceSettings({ recordingRetentionDays: next })
    void run('workspace.updateSettings', { recordingRetentionDays: next })
    toast(
      next === null
        ? t('settings.recordings.keptForever')
        : next === RECORDINGS_NOT_KEPT
          ? t('settings.recordings.notRecorded')
          : next === 365
            ? t('settings.recordings.keptOneYear')
            : t('settings.recordings.keptDays', { days: next }),
    )
  }

  return (
    <>
      {/* Members: why nothing here can change, once at the top, as on General's fields (also with recording off). */}
      {!canEdit && <ReadOnlyNote />}
      {settings.data && !recordingOn && <RecordingOffNote />}
      <Loading
        what={t('settings.recordings.loadWhat')}
        loading={days === undefined}
        error={error}
        onRetry={() => void settings.reload()}
        skeleton={
          <FormField label={t('settings.recordings.keepFor')}>
            <Skeleton shape="field" width={260} />
          </FormField>
        }
      >
        {days !== undefined && (
          <FormField
            id="st-retention"
            label={t('settings.recordings.keepFor')}
            description={lawHints.join(' ') || undefined}
          >
            <div>
              <Select
                id="st-retention"
                value={choiceOf(days)}
                options={retentionOptions(t)}
                onChange={change}
                label={t('settings.recordings.keepFor')}
                disabled={!editable}
              />
            </div>
          </FormField>
        )}
      </Loading>
    </>
  )
}

/**
 * The Recordings line's state: how long recordings are kept, "Not recorded" with Don't keep, a warning while recording
 * is off on the server; null while it loads.
 */
export function useRecordingState(): LineState {
  const t = useT()
  const data = useWorkspaceSettings().data
  if (!data) return null
  if (!data.recordingOn) return { text: t('settings.recordings.state.off'), on: false, warning: true }
  const days = data.recordingRetentionDays
  if (days === RECORDINGS_NOT_KEPT) return { text: t('settings.recordings.state.notKept'), on: false, value: true }
  if (days === null) return { text: t('settings.recordings.state.forever'), on: false, value: true }
  return {
    text: days === 365 ? t('settings.recordings.oneYear') : t('settings.recordings.days', { days }),
    on: false,
    value: true,
  }
}
