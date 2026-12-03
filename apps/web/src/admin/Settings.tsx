// Server admin › Call quality (the nav groups, 2026-11-24; lines as on Features since 2026-11-26): under Settings the
// quality levels and after-call transcription, under Monitoring the reply delay and the call reviews. Each is one line
// with its state; Change or Show opens it in place. Sign-up & access is in SignupAccessPage.tsx. Services are connected
// under Providers; a setting that needs one links there.
import { CALL_QUALITY_LABELS, transcriptServiceLabels } from '@linedesk/actions'
import { useT } from '@linedesk/i18n/react'
import { useQuery } from '../cachedQuery.ts'
import { fmt } from '../i18n/format.ts'
import { FeatureLine, LineGroup, type LineState, useOpenLines } from '../ui/FeatureLine.tsx'
import { Card } from '../ui/form.tsx'
import { SkeletonRows } from '../ui/LoadStates.tsx'
import { AFTER_CALL, AfterCallTranscript, loadAfterCall } from './AfterCallTranscript.tsx'
import { type AdminData, loadLatency } from './api.ts'
import { CALL_QUALITY, CallQualityCard, loadCallQuality } from './CallQuality.tsx'
import { CallReviews, loadAllReviews, REVIEWS_ALL } from './CallReviews.tsx'
import type { Notify } from './notify.ts'
import type { ProviderStatusState } from './providerStatus.ts'
import { LATENCY, ReplyDelay, replyMedian } from './ReplyDelay.tsx'

type ProvidersProps = {
  /** The admin data (null until it is read) and the providers' status, as AdminMode holds them for every page. */
  data: AdminData | null
  status: ProviderStatusState
  reload: () => Promise<void>
  notify: Notify
}

/** After-call transcription: off, or which connected service transcribes recordings again (connected under Providers). */
function TranscriptCard({ data }: Pick<ProvidersProps, 'data'>) {
  const t = useT()
  return (
    <Card title={t('admin.afterCallTranscript.title')}>
      {data ? <AfterCallTranscript data={data} /> : <SkeletonRows rows={3} columns={2} className="adm-sk-rows" />}
    </Card>
  )
}

type LineId = 'levels' | 'transcript' | 'delay' | 'reviews'

/**
 * Call quality: how good calls are and how they went, in one page: the levels assistants can pick, after-call
 * transcription, the reply delay and the calls the evaluation flagged.
 */
export function CallQualityPage(providers: ProvidersProps) {
  const t = useT()
  const line = useOpenLines<LineId>()
  const levels = useQuery(CALL_QUALITY, loadCallQuality).data
  const transcript = useQuery(AFTER_CALL, loadAfterCall).data
  const latency = useQuery(LATENCY, loadLatency).data
  const reviews = useQuery(REVIEWS_ALL, loadAllReviews).data
  const levelsState: LineState = levels
    ? {
        text: fmt().list(
          levels.levels.filter(l => l.enabled).map(l => CALL_QUALITY_LABELS[l.level]),
          { type: 'unit', style: 'short' },
        ),
        on: true,
        value: true,
      }
    : null
  const transcriptState: LineState = transcript
    ? transcript.selected
      ? { text: transcriptServiceLabels[transcript.selected], on: true, value: true }
      : { text: t('admin.features.off'), on: false }
    : null
  const median = latency ? replyMedian(latency.pipelines) : undefined
  const delayState: LineState =
    median === undefined
      ? null
      : {
          text: median ? t('admin.callQualityPage.delay.state', { median }) : t('admin.callQualityPage.none'),
          on: false,
          value: true,
        }
  const reviewsState: LineState = reviews
    ? { text: t('admin.callQualityPage.reviews.state', { count: reviews.reviews.length }), on: false, value: true }
    : null
  return (
    <>
      <LineGroup>{t('admin.callQualityPage.group.settings')}</LineGroup>
      <FeatureLine
        title={t('admin.callQuality.title')}
        summary={t('admin.callQualityPage.levels.summary')}
        state={levelsState}
        {...line('levels')}
      >
        <CallQualityCard notify={providers.notify} />
      </FeatureLine>
      <FeatureLine
        title={t('admin.afterCallTranscript.title')}
        summary={t('admin.callQualityPage.transcript.summary')}
        state={transcriptState}
        {...line('transcript')}
      >
        <TranscriptCard data={providers.data} />
      </FeatureLine>
      <LineGroup>{t('admin.callQualityPage.group.monitoring')}</LineGroup>
      <FeatureLine
        title={t('admin.replyDelay.title')}
        summary={t('admin.callQualityPage.delay.summary')}
        help={t('admin.replyDelay.note')}
        state={delayState}
        view
        {...line('delay')}
      >
        <ReplyDelay />
      </FeatureLine>
      <FeatureLine
        title={t('admin.callReviews.title')}
        summary={t('admin.callQualityPage.reviews.summary')}
        state={reviewsState}
        view
        {...line('reviews')}
      >
        <CallReviews />
      </FeatureLine>
    </>
  )
}
