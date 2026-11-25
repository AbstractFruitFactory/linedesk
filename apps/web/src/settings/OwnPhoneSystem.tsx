// Settings, Phone numbers, "Own phone system": the business's own phone system or SIP provider sends the calls of a
// number straight to this server (a SIP trunk). Owners and admins only. The page shows where to send the calls and
// the user name; the password is shown once, when the first number is connected or a new one is made, and goes
// straight from the server's answer to the screen: never through the outbox, never kept in the browser.
import type { SipOutboundData, SipTrunkData, SipTrunkSecretData } from '@linedesk/actions'
import { useT } from '@linedesk/i18n/react'
import { type FormEvent, useState } from 'react'
import { brandName } from '../brand.ts'
import { setQueryData, useQuery } from '../cachedQuery.ts'
import { formatNumber } from '../onboarding/flow.ts'
import { CopyButton } from '../onboarding/Frame.tsx'
import { useDefaultPhoneCountry } from '../phoneCountry.ts'
import { useAssistants, useRows } from '../store.tsx'
import { Select } from '../ui/controls.tsx'
import { Dialog, SecretInput } from '../ui/form.tsx'
import { Button, Note } from '../ui/kit.tsx'
import { Loading, SkeletonList } from '../ui/LoadStates.tsx'
import { PhoneInput } from '../ui/PhoneInput.tsx'
import { Field, TextInput } from './fields.tsx'
import { callAction, useWriteAction } from './settings-api.ts'

const SIP_TRUNK = 'workspace.sipTrunk'
const loadSipTrunk = () => callAction<SipTrunkData>('sipTrunk.get')

/** Where the phone system sends the calls of `e164`: the whole address, as it is typed there. */
export function sipAddress(e164: string, trunk: Pick<SipTrunkData, 'host' | 'port' | 'transport'>): string {
  return `sip:${e164}@${trunk.host}:${trunk.port};transport=${trunk.transport}`
}

/** The own phone system as a quiet line under the carrier, with Connect (or Details); and its dialog. */
export function OwnPhoneSystemLine() {
  const t = useT()
  const count = useRows('phone_numbers').filter(n => n.carrier_account === 'sip').length
  const [open, setOpen] = useState(false)
  return (
    <>
      <p className="pn-carrier">
        {t('settings.sip.line.value', { count })}
        <button
          type="button"
          className="pn-carrier-change"
          onClick={() => setOpen(true)}
          title={t('settings.sip.line.tip')}
        >
          {count ? t('settings.sip.line.details') : t('settings.sip.line.connect')}
        </button>
      </p>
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

  const took = (data: SipTrunkSecretData) => {
    const { password: made, ...status } = data
    setQueryData<SipTrunkData>(SIP_TRUNK, () => status)
    if (made) setPassword(made)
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
            {numbers.length > 0 && <Note tone="info">{t('settings.sip.howTo', { brand: brandName() })}</Note>}
            {numbers.length > 0 && <PutThrough outbound={trunk.outbound} />}
            <form onSubmit={e => void connect(e)} className="pn-sip-add">
              <Field
                id="sip-number"
                label={numbers.length ? t('settings.sip.add.another') : t('settings.sip.add.label')}
                tip={t('settings.sip.add.tip')}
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
              </Field>
              {assistants.length > 1 && (
                <Field id="sip-who" label={t('settings.phone.manage.assistant')}>
                  <div>
                    <Select
                      id="sip-who"
                      value={assistantId || (assistants[0]?.id ?? '')}
                      label={t('settings.phone.manage.assistant')}
                      options={assistants.map(a => ({ value: a.id, label: a.name }))}
                      onChange={setAssistantId}
                    />
                  </div>
                </Field>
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
function PutThrough({ outbound }: { outbound: SipOutboundData | null }) {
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
      </dl>
    )
  return (
    <form onSubmit={save} className="pn-sip-add pn-sip-transfer">
      <Note tone="info">{t('settings.sip.transfer.help')}</Note>
      <Field id="sip-out-host" label={t('settings.sip.transfer.host')} tip={t('settings.sip.transfer.hostTip')}>
        <TextInput id="sip-out-host" value={host} onChange={setHost} />
      </Field>
      <Field id="sip-out-transport" label={t('settings.sip.transfer.transport')}>
        <div>
          <Select
            id="sip-out-transport"
            value={transport}
            label={t('settings.sip.transfer.transport')}
            options={TRANSPORTS.map(value => ({ value, label: value.toUpperCase() }))}
            onChange={setTransport}
          />
        </div>
      </Field>
      <Field id="sip-out-user" label={t('settings.sip.values.username')}>
        <TextInput id="sip-out-user" value={username} onChange={setUsername} />
      </Field>
      <Field
        id="sip-out-password"
        label={t('settings.sip.values.password')}
        aside={outbound ? t('settings.sip.transfer.passwordAgain') : undefined}
        error={problem ?? undefined}
      >
        <SecretInput id="sip-out-password" value={password} onChange={setPassword} invalid={!!problem} />
      </Field>
      <div className="pn-sip-actions">
        <Button type="submit" variant="primary" busy={busy} disabled={busy}>
          {t('common.action.save')}
        </Button>
        <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
          {t('common.action.cancel')}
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
