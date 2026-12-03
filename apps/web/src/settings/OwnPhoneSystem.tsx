// Settings, Phone numbers, "Own phone system": the business's own phone system or SIP provider sends the calls of a
// number straight to this server (a SIP trunk). Owners and admins only. The page shows where to send the calls and
// the user name; the password is shown once, when the first number is connected or a new one is made, and goes
// straight from the server's answer to the screen: never through the outbox, never kept in the browser.
import type { SipOutboundData, SipTestCallData, SipTrunkData, SipTrunkSecretData } from '@linedesk/actions'
import { useFormat, useT } from '@linedesk/i18n/react'
import { type FormEvent, useState } from 'react'
import { brandName } from '../brand.ts'
import { setQueryData, useQuery } from '../cachedQuery.ts'
import { formatNumber } from '../onboarding/flow.ts'
import { CopyButton } from '../onboarding/Frame.tsx'
import { useDefaultPhoneCountry } from '../phoneCountry.ts'
import { useAssistants, useRows } from '../store.tsx'
import { Select } from '../ui/controls.tsx'
import { Dialog, SecretInput, FormField } from '../ui/form.tsx'
import { Button, Note } from '../ui/kit.tsx'
import { Loading, SkeletonList } from '../ui/LoadStates.tsx'
import { PhoneInput } from '../ui/PhoneInput.tsx'
import { TextInput } from './fields.tsx'
import { callAction, useWriteAction } from './settings-api.ts'
import { SettingRow } from '../ui/SettingRow.tsx'

const SIP_TRUNK = 'workspace.sipTrunk'
const loadSipTrunk = () => callAction<SipTrunkData>('sipTrunk.get')

/** Where the phone system sends the calls of `e164`: the whole address, as it is typed there. */
export function sipAddress(e164: string, trunk: Pick<SipTrunkData, 'host' | 'port' | 'transport'>): string {
  return `sip:${e164}@${trunk.host}:${trunk.port};transport=${trunk.transport}`
}

/**
 * The own phone system as a setting row under the carrier (how many numbers come through it, Connect or Details); and
 * its dialog. Not shown at all while none is connected and this server can't take such calls (sipTrunk.get).
 */
export function OwnPhoneSystemLine() {
  const t = useT()
  const count = useRows('phone_numbers').filter(n => n.carrier_account === 'sip').length
  const trunk = useQuery(count ? null : SIP_TRUNK, loadSipTrunk).data
  const [open, setOpen] = useState(false)
  if (!count && !trunk?.available) return null
  return (
    <>
      <SettingRow
        title={t('settings.sip.line.title')}
        help={t('settings.sip.line.tip')}
        control={
          <>
            <span className="k-setrow-value">{t('settings.sip.line.count', { count })}</span>
            <Button size="sm" onClick={() => setOpen(true)}>
              {count ? t('settings.sip.line.details') : t('settings.sip.line.connect')}
            </Button>
          </>
        }
      />
      {open && <OwnPhoneSystemDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function OwnPhoneSystemDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const query = useQuery(SIP_TRUNK, loadSipTrunk)
  const trunk = query.data ?? null
  const numbers = useRows('phone_numbers')
    .filter(n => n.carrier_account === 'sip')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const assistants = useAssistants()
  const write = useWriteAction()
  const country = useDefaultPhoneCountry()
  const [typed, setTyped] = useState('')
  const [assistantId, setAssistantId] = useState('')
  const [busy, setBusy] = useState<'connect' | 'password' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** The password of the answer that made it; gone when the dialog closes. */
  const [password, setPassword] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [guide, setGuide] = useState<GuideId>('other')

  const took = (data: SipTrunkSecretData) => {
    const { password: made, ...status } = data
    setQueryData<SipTrunkData>(SIP_TRUNK, () => status)
    if (made) setPassword(made)
    // Whether the call service has the change is known only after it is written: asked again now.
    void query.reload()
  }
  async function connect(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!/^\+[1-9]\d{6,14}$/.test(typed)) return setProblem(t('settings.sip.add.invalid'))
    setProblem(null)
    setBusy('connect')
    try {
      took(
        await write<SipTrunkSecretData>('sipTrunk.connectNumber', {
          e164: typed,
          ...(assistantId ? { assistantId } : {}),
        }),
      )
      setTyped('')
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }
  async function newPassword() {
    if (busy) return
    if (!confirming) return setConfirming(true)
    setConfirming(false)
    setProblem(null)
    setBusy('password')
    try {
      took(await callAction<SipTrunkSecretData>('sipTrunk.newPassword'))
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      title={t('settings.sip.dialog.title')}
      description={t('settings.sip.dialog.description', { brand: brandName() })}
      size="md"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('settings.phone.manage.done')}
        </Button>
      }
    >
      <Loading
        what={t('settings.sip.dialog.what')}
        loading={!trunk}
        error={query.error}
        onRetry={() => void query.reload()}
        skeleton={<SkeletonList rows={2} />}
      >
        {trunk && !trunk.available && <Note tone="warning">{t('settings.sip.unavailable')}</Note>}
        {trunk?.available && (
          <div className="pn-sip">
            {trunk.active === false && <Note tone="warning">{t('settings.sip.notActive')}</Note>}
            {numbers.length > 0 && trunk.username && (
              <dl className="pn-sip-values" aria-label={t('settings.sip.values.label')}>
                {numbers.map(n => (
                  <SipValue
                    key={n.id}
                    label={t('settings.sip.values.address', { number: formatNumber(n.e164) })}
                    value={sipAddress(n.e164, trunk)}
                  />
                ))}
                <SipValue label={t('settings.sip.values.username')} value={trunk.username} />
                <div className="pn-sip-row">
                  <dt>{t('settings.sip.values.password')}</dt>
                  {password ? (
                    <dd>
                      <code className="pn-sip-value">{password}</code>
                      <CopyButton text={password} />
                    </dd>
                  ) : (
                    <dd>
                      <span className="pn-sip-hidden">{t('settings.sip.values.hidden')}</span>
                      <Button
                        size="sm"
                        variant={confirming ? 'danger' : undefined}
                        busy={busy === 'password'}
                        onClick={() => void newPassword()}
                      >
                        {confirming ? t('settings.sip.password.confirm') : t('settings.sip.password.new')}
                      </Button>
                    </dd>
                  )}
                </div>
              </dl>
            )}
            {password && <Note tone="warning">{t('settings.sip.password.once')}</Note>}
            {confirming && (
              <p className="k-field-msg" role="alert">
                {t('settings.sip.password.warning')}
              </p>
            )}
            {numbers.length > 0 && trunk.username && (
              <SetupGuide
                guide={guide}
                onGuide={setGuide}
                trunk={trunk}
                username={trunk.username}
                number={numbers[0]!.e164}
              />
            )}
            {numbers.length > 0 && <Arrivals numbers={numbers.map(n => n.e164)} />}
            {numbers.length > 0 && <PutThrough outbound={trunk.outbound} guide={guide} />}
            <form onSubmit={e => void connect(e)} className="pn-sip-add">
              <FormField
                id="sip-number"
                label={numbers.length ? t('settings.sip.add.another') : t('settings.sip.add.label')}
                help={t('settings.sip.add.tip')}
                error={problem ?? undefined}
              >
                <PhoneInput
                  id="sip-number"
                  value={typed}
                  onChange={setTyped}
                  defaultCountry={country}
                  invalid={!!problem}
                  autoComplete="off"
                />
              </FormField>
              {assistants.length > 1 && (
                <FormField id="sip-who" label={t('settings.phone.manage.assistant')}>
                  <div>
                    <Select
                      id="sip-who"
                      value={assistantId || (assistants[0]?.id ?? '')}
                      label={t('settings.phone.manage.assistant')}
                      options={assistants.map(a => ({ value: a.id, label: a.name }))}
                      onChange={setAssistantId}
                    />
                  </div>
                </FormField>
              )}
              <div>
                <Button type="submit" busy={busy === 'connect'} disabled={!!busy || !typed}>
                  {t('settings.sip.add.button')}
                </Button>
              </div>
            </form>
          </div>
        )}
      </Loading>
    </Dialog>
  )
}

function SipValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="pn-sip-row">
      <dt>{label}</dt>
      <dd>
        <code className="pn-sip-value">{value}</code>
        <CopyButton text={value} />
      </dd>
    </div>
  )
}

const TRANSPORTS = ['udp', 'tcp', 'tls'] as const

/**
 * How the assistant puts a call through to a person from a number of the phone system: through that phone system,
 * with a host, user name and password the business made there. Without it the assistant takes a message.
 */
function PutThrough({ outbound, guide }: { outbound: SipOutboundData | null; guide: GuideId }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [host, setHost] = useState(outbound?.host ?? '')
  const [transport, setTransport] = useState<SipOutboundData['transport']>(outbound?.transport ?? 'udp')
  const [username, setUsername] = useState(outbound?.username ?? '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function send(next: object | null) {
    setProblem(null)
    setBusy(true)
    try {
      const saved = await callAction<SipTrunkData>('sipTrunk.setOutbound', { outbound: next })
      setQueryData<SipTrunkData>(SIP_TRUNK, () => saved)
      setEditing(false)
      setPassword('')
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  function save(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (busy) return
    if (!host.trim() || !username.trim() || !password) return setProblem(t('settings.sip.transfer.incomplete'))
    void send({ host: host.trim(), transport, username: username.trim(), password })
  }

  if (!editing)
    return (
      <dl className="pn-sip-values">
        <div className="pn-sip-row">
          <dt>{t('settings.sip.transfer.title')}</dt>
          <dd>
            <span className="pn-sip-hidden">
              {outbound
                ? t('settings.sip.transfer.through', { host: outbound.host, username: outbound.username })
                : t('settings.sip.transfer.off')}
            </span>
            <Button size="sm" onClick={() => setEditing(true)} title={t('settings.sip.transfer.tip')}>
              {outbound ? t('common.action.change') : t('settings.sip.transfer.setUp')}
            </Button>
          </dd>
        </div>
        {outbound && <TestCall />}
      </dl>
    )
  return (
    <form onSubmit={save} className="pn-sip-add pn-sip-transfer">
      <Note tone="info">
        {guide === 'freepbx'
          ? t('settings.sip.guide.freepbx.transfer')
          : guide === 'threecx'
            ? t('settings.sip.guide.threecx.transfer', { brand: brandName() })
            : t('settings.sip.transfer.help')}
      </Note>
      <FormField id="sip-out-host" label={t('settings.sip.transfer.host')} help={t('settings.sip.transfer.hostTip')}>
        <TextInput id="sip-out-host" value={host} onChange={setHost} />
      </FormField>
      <FormField id="sip-out-transport" label={t('settings.sip.transfer.transport')}>
        <div>
          <Select
            id="sip-out-transport"
            value={transport}
            label={t('settings.sip.transfer.transport')}
            options={TRANSPORTS.map(value => ({ value, label: value.toUpperCase() }))}
            onChange={setTransport}
          />
        </div>
      </FormField>
      <FormField id="sip-out-user" label={t('settings.sip.values.username')}>
        <TextInput id="sip-out-user" value={username} onChange={setUsername} />
      </FormField>
      <FormField
        id="sip-out-password"
        label={t('settings.sip.values.password')}
        aside={outbound ? t('settings.sip.transfer.passwordAgain') : undefined}
        error={problem ?? undefined}
      >
        <SecretInput id="sip-out-password" value={password} onChange={setPassword} invalid={!!problem} />
      </FormField>
      <div className="pn-sip-actions">
        <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
          {t('common.action.cancel')}
        </Button>
        <Button type="submit" variant="primary" busy={busy} disabled={busy}>
          {t('common.action.save')}
        </Button>
        {outbound && (
          <Button variant="ghost" className="pn-release" onClick={() => void send(null)} disabled={busy}>
            {t('settings.sip.transfer.remove')}
          </Button>
        )}
      </div>
    </form>
  )
}

type GuideId = 'freepbx' | 'threecx' | 'other'
const GUIDES: readonly GuideId[] = ['other', 'threecx', 'freepbx']

/**
 * The steps in the phone system, with this workspace's values in them. FreePBX: checked on FreePBX 15 (a chan_pjsip
 * trunk named after the user name, so the same trunk also takes the calls the assistant puts through). 3CX: checked on
 * 3CX 20 Update 10 for incoming calls (a generic trunk that does not register; the number without its plus, which
 * 3CX would cut off with the country code); putting calls through 3CX is not confirmed.
 */
function SetupGuide({
  guide,
  onGuide,
  trunk,
  username,
  number,
}: {
  guide: GuideId
  onGuide: (guide: GuideId) => void
  trunk: SipTrunkData
  username: string
  number: string
}) {
  const t = useT()
  const values = {
    host: trunk.host ?? '',
    port: trunk.port,
    transport: trunk.transport,
    username,
    number,
    brand: brandName(),
  }
  const steps =
    guide === 'threecx'
      ? [
          t('settings.sip.guide.threecx.trunk', values),
          t('settings.sip.guide.threecx.account', values),
          t('settings.sip.guide.threecx.transport', { ...values, transport: trunk.transport.toUpperCase() }),
          t('settings.sip.guide.threecx.rule', { ...values, plain: number.replace(/^\+/, '') }),
          t('settings.sip.guide.threecx.send', { ...values, plain: number.replace(/^\+/, '') }),
        ]
      : guide === 'freepbx'
        ? [
            t('settings.sip.guide.freepbx.transport', values),
            t('settings.sip.guide.freepbx.trunk', values),
            t('settings.sip.guide.freepbx.settings', values),
            t('settings.sip.guide.freepbx.route', values),
            t('settings.sip.guide.freepbx.send', values),
          ]
        : [
            t('settings.sip.guide.other.trunk', { ...values, transport: trunk.transport.toUpperCase() }),
            t('settings.sip.guide.other.signIn', values),
            t('settings.sip.guide.other.send', values),
            t('settings.sip.guide.other.noTrunk', values),
          ]
  return (
    <div className="pn-sip-guide">
      <FormField id="sip-guide" label={t('settings.sip.guide.label')}>
        <div>
          <Select
            id="sip-guide"
            value={guide}
            label={t('settings.sip.guide.label')}
            // i18n-dynamic: settings.sip.guide.name.*
            options={GUIDES.map(value => ({ value, label: t(`settings.sip.guide.name.${value}`) }))}
            onChange={onGuide}
          />
        </div>
      </FormField>
      <ol className="pn-sip-steps">
        {steps.map(step => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  )
}

/** Whether calls arrive: the last call to one of the numbers, from the calls this device has; else what to do. */
function Arrivals({ numbers }: { numbers: string[] }) {
  const t = useT()
  const format = useFormat()
  const last = useRows('calls')
    .filter(c => c.source === 'phone' && numbers.includes(c.to_number))
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
  return (
    <Note tone={last ? 'success' : 'info'}>
      {last
        ? t('settings.sip.arrivals.last', {
            when: format.date(new Date(last.started_at), { dateStyle: 'medium', timeStyle: 'short' }),
          })
        : t('settings.sip.arrivals.none')}
    </Note>
  )
}

/** Rings one phone through the phone system, with the stored settings, and says what happened. */
function TestCall() {
  const t = useT()
  const country = useDefaultPhoneCountry()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  async function call(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (busy) return
    if (!/^\+[1-9]\d{6,14}$/.test(to)) return setResult({ ok: false, text: t('settings.sip.add.invalid') })
    setResult(null)
    setBusy(true)
    try {
      const data = await callAction<SipTestCallData>('sipTrunk.testCall', { to })
      setResult(
        data.ok
          ? { ok: true, text: t('settings.sip.test.ok') }
          : // i18n-dynamic: settings.sip.test.*
            { ok: false, text: t(`settings.sip.test.${data.reason}`) },
      )
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  if (!open)
    return (
      <div className="pn-sip-row">
        <dd>
          <span className="pn-sip-hidden">{t('settings.sip.test.offer')}</span>
          <Button size="sm" onClick={() => setOpen(true)} title={t('settings.sip.test.tip')}>
            {t('settings.sip.test.open')}
          </Button>
        </dd>
      </div>
    )
  return (
    <form onSubmit={e => void call(e)} className="pn-sip-add pn-sip-transfer">
      <FormField id="sip-test-to" label={t('settings.sip.test.to')} help={t('settings.sip.test.toTip')}>
        <PhoneInput id="sip-test-to" value={to} onChange={setTo} defaultCountry={country} autoComplete="tel" />
      </FormField>
      {busy && <Note tone="info">{t('settings.sip.test.ringing')}</Note>}
      {result && <Note tone={result.ok ? 'success' : 'danger'}>{result.text}</Note>}
      <div className="pn-sip-actions">
        <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
          {t('common.action.close')}
        </Button>
        <Button type="submit" variant="primary" busy={busy} disabled={busy || !to}>
          {t('settings.sip.test.call')}
        </Button>
      </div>
    </form>
  )
}
