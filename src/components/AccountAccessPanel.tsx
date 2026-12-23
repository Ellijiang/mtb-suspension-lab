import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { createSupabaseAccountSyncRuntime } from '../storage/createSupabaseAccountSyncRuntime'
import { IndexedDbAccountWorkspaceRepository } from '../storage/indexedDbAccountWorkspaceRepository'
import { SupabaseAuthSessionProvider } from '../storage/supabaseRestClient'
import type { SyncConflictRecord } from '../domain/sync'
import type { BikeProfileDocument } from '../domain/bikeProfile'
import {
  collectBikeProfileConflictDifferences,
  mergeBikeProfileConflict,
} from '../domain/bikeProfileConflictMerge'
import { exportSyncConflictPayload, type SyncConflictPayloadSide } from '../domain/syncConflictExport'
import {
  getSupabaseBrowserClient,
  readSupabaseBrowserConfig,
} from '../storage/supabaseBrowserClient'

export interface AccountAccessPanelProps {
  readonly workspace: IndexedDbAccountWorkspaceRepository
  readonly onAccountChange: (accountId: string | null) => void
  readonly onSyncComplete: () => void
}

type AuthMode = 'sign-in' | 'sign-up'

function accountLabel(email: string | null | undefined, userId: string): string {
  return email?.trim() || userId.slice(0, 8)
}

function sessionSummary(session: Session | null): { readonly id: string; readonly email: string | null } | null {
  if (!session?.user?.id) return null
  return { id: session.user.id, email: session.user.email ?? null }
}

function conflictValueSummary(present: boolean, value: unknown): string {
  if (!present) return '(not present)'
  if (value === null) return 'null'
  if (typeof value === 'string') return value.length > 100 ? value.slice(0, 97) + '…' : value
  const serialized = JSON.stringify(value)
  if (serialized === undefined) return '(undefined)'
  return serialized.length > 100 ? serialized.slice(0, 97) + '…' : serialized
}


export default function AccountAccessPanel({
  workspace,
  onAccountChange,
  onSyncComplete,
}: AccountAccessPanelProps) {
  const config = useMemo(() => readSupabaseBrowserConfig(), [])
  const client = useMemo(() => getSupabaseBrowserClient(config), [config])
  const authSessionProvider = useMemo(
    () => client ? new SupabaseAuthSessionProvider(client.auth) : null,
    [client],
  )
  const [account, setAccount] = useState<{ readonly id: string; readonly email: string | null } | null>(null)
  const activeAccountIdRef = useRef<string | null>(null)
  const [mode, setMode] = useState<AuthMode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [syncBusy, setSyncBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [syncMessage, setSyncMessage] = useState('')
  const [conflictRecords, setConflictRecords] = useState<readonly SyncConflictRecord[]>([])
  const [conflictHistoryRecords, setConflictHistoryRecords] = useState<readonly SyncConflictRecord[]>([])
  const [resolvingConflictId, setResolvingConflictId] = useState<string | null>(null)
  const [mergeConflictId, setMergeConflictId] = useState<string | null>(null)
  const [mergeSelections, setMergeSelections] = useState<Record<string, Record<string, 'local' | 'remote'>>>({})

  const runtime = useMemo(() => {
    if (!client || !config || !authSessionProvider || !account) return null
    return createSupabaseAccountSyncRuntime({
      url: config.url,
      publishableKey: config.publishableKey,
      accountId: account.id,
      authSessionProvider,
      workspace,
    })
  }, [account?.id, authSessionProvider, client, config, workspace])

  useEffect(() => {
    if (!client) {
      setAccount(null)
      onAccountChange(null)
      return
    }

    let active = true
    let authEventReceived = false
    const publishSession = (session: Session | null) => {
      if (!active) return
      const next = sessionSummary(session)
      const nextAccountId = next?.id ?? null
      if (activeAccountIdRef.current !== nextAccountId) {
        activeAccountIdRef.current = nextAccountId
        setConflictRecords([])
        setConflictHistoryRecords([])
        setMergeConflictId(null)
        setMergeSelections({})
        setSyncMessage('')
      }
      setAccount(next)
      onAccountChange(nextAccountId)
      setError('')
    }

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      // Keep this callback synchronous. Supabase may emit auth events while
      // refreshing a token; asynchronous work belongs outside this callback.
      authEventReceived = true
      publishSession(session)
    })

    void client.auth.getSession()
      .then(({ data, error: sessionError }) => {
        if (!active || authEventReceived) return
        if (sessionError) {
          setError(sessionError.message)
          publishSession(null)
          return
        }
        publishSession(data.session)
      })
      .catch((reason: unknown) => {
        if (!active || authEventReceived) return
        setError(reason instanceof Error ? reason.message : 'Unable to restore the account session.')
        publishSession(null)
      })

    return () => {
      active = false
      subscription.unsubscribe()
      // Do not clear the App's authenticated account ID on component unmount:
      // the panel is hosted in different module headers and can remount while
      // the same browser session is still valid.
    }
  }, [client, onAccountChange])

  useEffect(() => {
    let active = true
    const syncAccountId = account?.id
    if (!syncAccountId) {
      setConflictRecords([])
      setConflictHistoryRecords([])
      return () => { active = false }
    }
    void Promise.all([
      workspace.listConflicts(syncAccountId),
      workspace.listConflictHistory(syncAccountId),
    ])
      .then(([unresolved, history]) => {
        if (!active) return
        setConflictRecords(unresolved)
        setConflictHistoryRecords(history)
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : 'Unable to read saved sync conflicts.')
        }
      })
    return () => { active = false }
  }, [account?.id, workspace])

  const submitAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!client) return
    if (!email.trim() || !password) {
      setError('Enter an email address and password.')
      return
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (mode === 'sign-in') {
        const { error: authError } = await client.auth.signInWithPassword({
          email: email.trim(),
          password,
        })
        if (authError) throw authError
        setNotice('Signed in. Your private account workspace is ready on this device.')
        setPassword('')
      } else {
        const { data, error: authError } = await client.auth.signUp({
          email: email.trim(),
          password,
        })
        if (authError) throw authError
        if (data.session) {
          setNotice('Account created and signed in.')
          setPassword('')
        } else {
          setNotice('Account created. Check your email to confirm the address, then sign in.')
          setMode('sign-in')
          setPassword('')
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Account authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    if (!client) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      // Local sign-out affects this device only; other devices keep their own sessions.
      const { error: authError } = await client.auth.signOut({ scope: 'local' })
      if (authError) throw authError
      setNotice('Signed out on this device. Account data remains partitioned and private.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign out.')
    } finally {
      setBusy(false)
    }
  }

  const exportConflictPayload = (
    conflict: SyncConflictRecord,
    side: SyncConflictPayloadSide,
  ) => {
    try {
      const exported = exportSyncConflictPayload(conflict, side)
      if (!exported) return
      const blob = new Blob([exported.json], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = exported.filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to export the conflict snapshot.')
    }
  }

  const resolveConflict = async (
    conflict: SyncConflictRecord,
    choice: 'keep-local' | 'keep-remote' | 'merge',
    mergedProfile?: BikeProfileDocument,
  ) => {
    const syncAccountId = account?.id
    if (!syncAccountId || resolvingConflictId) return

    const isAnalysisRun = conflict.entityType === 'analysis-run'
    const confirmation = choice === 'merge'
      ? 'The selected local and remote fields will be combined, the full Bike Profile will be validated, and a new revision-checked upload will be queued. If validation fails, nothing will be saved.'
      : isAnalysisRun && choice === 'keep-local' && conflict.remotePayload !== null
        ? 'Keeping local will preserve the remote AnalysisRun under its current ID and save your local snapshot as a separate new copy. Neither immutable snapshot will be overwritten.'
        : isAnalysisRun && choice === 'keep-local'
          ? 'No remote AnalysisRun copy was found. Keeping local will queue the existing immutable snapshot for upload under its current ID.'
          : choice === 'keep-remote'
            ? 'This replaces the current device copy with the saved remote version. The original conflict and both snapshots remain in conflict history.'
            : 'Your current local Bike Profile will be queued against the latest observed remote revision. The existing remote copy will not be overwritten unless its revision still matches.'

    if (!window.confirm(confirmation + '\n\nContinue?')) return

    setResolvingConflictId(conflict.conflictId)
    setError('')
    setSyncMessage('')
    try {
      const result = await workspace.resolveConflict(syncAccountId, conflict.conflictId, choice, mergedProfile)
      const [unresolved, history] = await Promise.all([
        workspace.listConflicts(syncAccountId),
        workspace.listConflictHistory(syncAccountId),
      ])
      if (activeAccountIdRef.current !== syncAccountId) return
      setConflictRecords(unresolved)
      setConflictHistoryRecords(history)
      setMergeConflictId(null)
      const message = result.action === 'keep-local-as-copy'
        ? 'Local AnalysisRun preserved as a new copy: ' + result.resultingEntityId
        : result.action === 'merge'
          ? 'Merged Bike Profile validated and queued for sync.'
          : result.action === 'keep-local'
            ? 'Local version retained and queued for sync.'
            : 'Remote version adopted on this device.'
      setSyncMessage(message)
      onSyncComplete()
    } catch (reason) {
      if (activeAccountIdRef.current === syncAccountId) {
        setError(reason instanceof Error ? reason.message : 'Unable to resolve the sync conflict.')
      }
    } finally {
      setResolvingConflictId(null)
    }
  }

  const applyConflictMerge = (conflict: SyncConflictRecord) => {
    if (conflict.entityType !== 'bike-profile' || conflict.remotePayload === null) return
    const selections = mergeSelections[conflict.conflictId] ?? {}
    const merged = mergeBikeProfileConflict(
      conflict.localPayload as BikeProfileDocument,
      conflict.remotePayload as BikeProfileDocument,
      selections,
      new Date().toISOString(),
    )
    if (!merged.ok) {
      setError(merged.issues.map((item) => item.path + ': ' + item.message).join(' · '))
      return
    }
    void resolveConflict(conflict, 'merge', merged.profile)
  }

  const updateMergeSelection = (
    conflictId: string,
    pointer: string,
    side: 'local' | 'remote',
  ) => {
    setMergeSelections((current) => ({
      ...current,
      [conflictId]: {
        ...(current[conflictId] ?? {}),
        [pointer]: side,
      },
    }))
    setError('')
  }

  const syncNow = async () => {
    const syncAccountId = account?.id
    if (!runtime || !syncAccountId || syncBusy) return
    setSyncBusy(true)
    setError('')
    setSyncMessage('')
    try {
      const result = await runtime.coordinator.run()
      const parts: string[] = [
        result.pullSucceeded ? 'Pull complete' : 'Pull not complete',
        result.pullSummary
          ? String(result.pullSummary.importedProfiles) + ' bikes imported, ' +
            String(result.pullSummary.updatedProfiles) + ' bikes updated, ' +
            String(result.pullSummary.importedAnalysisRuns) + ' analyses imported'
          : result.pullError ?? '',
        String(result.acknowledged) + ' of ' + String(result.attempted) + ' queued changes acknowledged',
      ].filter(Boolean)
      if (result.conflicts > 0) parts.push(String(result.conflicts) + ' conflicts need review')
      if (result.blocked > 0) parts.push(String(result.blocked) + ' blocked items need attention')
      if (result.transientFailures > 0) parts.push(String(result.transientFailures) + ' temporary failures')
      if (result.authenticationRequired) parts.push('Sign in again to continue')
      if (result.pendingRemaining > 0) parts.push(String(result.pendingRemaining) + ' pending items remain')
      const [unresolved, history] = await Promise.all([
        workspace.listConflicts(syncAccountId),
        workspace.listConflictHistory(syncAccountId),
      ])
      if (activeAccountIdRef.current !== syncAccountId) return
      setConflictRecords(unresolved)
      setConflictHistoryRecords(history)
      if (unresolved.length > 0) parts.push(String(unresolved.length) + ' unresolved conflicts saved locally')
      setSyncMessage(parts.join(' · '))
      onSyncComplete()
    } catch (reason) {
      if (activeAccountIdRef.current === syncAccountId) {
        setError(reason instanceof Error ? reason.message : 'Account sync failed.')
      }
    } finally {
      setSyncBusy(false)
    }
  }

  if (!config || !client) {
    return (
      <details className="account-access account-access-unconfigured">
        <summary>Account sync · not configured</summary>
        <div className="account-access-popover">
          <strong>Account sync isn't configured for this site.</strong>
          <p>Bike Garage remains available in device-only mode. Your bike profiles and analysis snapshots stay in this browser and are not uploaded from this site.</p>
          <span className="account-hint">You can continue to save locally and export JSON backups.</span>
        </div>
      </details>
    )
  }

  return (
    <details className="account-access">
      <summary>
        {account
          ? 'Private account · ' + accountLabel(account.email, account.id)
          : 'Sign in · private account'}
      </summary>
      <div className="account-access-popover">
        {account ? (
          <>
            <div className="account-connected">
              <span className="status-dot" />
              <div>
                <strong>Private account connected</strong>
                <span>{account.email ?? account.id}</span>
              </div>
            </div>
            <p className="account-hint">Your private Bike Garage is stored in a separate account partition on this device. Changes are queued locally until you sync.</p>
            <button type="button" className="account-primary" disabled={syncBusy || busy || resolvingConflictId !== null} onClick={() => void syncNow()}>
              {syncBusy ? 'Syncing…' : 'Sync now'}
            </button>
            {syncMessage && <p className="account-sync-message" role="status">{syncMessage}</p>}
            {conflictRecords.length > 0 && (
              <div className="account-conflicts">
                <strong>{conflictRecords.length} unresolved sync {conflictRecords.length === 1 ? 'conflict' : 'conflicts'}</strong>
                <p>Local copies are preserved. Automatic overwrites are blocked until each conflict is reviewed.</p>
                {conflictRecords.slice(0, 5).map((conflict) => {
                  const canMerge = conflict.entityType === 'bike-profile' && conflict.remotePayload !== null
                  const differences = canMerge
                    ? collectBikeProfileConflictDifferences(
                      conflict.localPayload as BikeProfileDocument,
                      conflict.remotePayload as BikeProfileDocument,
                    )
                    : []
                  const selections = mergeSelections[conflict.conflictId] ?? {}
                  const allFieldsSelected = differences.length > 0 &&
                    differences.every((difference) => selections[difference.pointer] === 'local' ||
                      selections[difference.pointer] === 'remote')
                  return (
                    <div className="account-conflict-item" key={conflict.conflictId}>
                      <span>{conflict.entityType === 'bike-profile' ? 'Bike Profile' : 'AnalysisRun'} · {conflict.entityId}</span>
                      <small>{conflict.reason}</small>
                      <small>Base remote revision: {conflict.baseRemoteRevision ?? 'none'} · Observed remote revision: {conflict.observedRemoteRevision ?? 'none'}</small>
                      <div className="account-conflict-actions">
                        <button type="button" disabled={resolvingConflictId !== null || syncBusy}
                          onClick={() => exportConflictPayload(conflict, 'local')}>
                          Export local JSON
                        </button>
                        {conflict.remotePayload !== null && (
                          <button type="button" disabled={resolvingConflictId !== null || syncBusy}
                            onClick={() => exportConflictPayload(conflict, 'remote')}>
                            Export remote JSON
                          </button>
                        )}
                        {conflict.remotePayload === null && (
                          <small>Remote copy was not available in this pull. Only the preserved local version can be selected.</small>
                        )}
                        <button type="button" disabled={resolvingConflictId !== null || syncBusy}
                          onClick={() => void resolveConflict(conflict, 'keep-local')}>
                          {resolvingConflictId === conflict.conflictId ? 'Resolving…' :
                            conflict.entityType === 'analysis-run' && conflict.remotePayload !== null
                              ? 'Keep local as new copy'
                              : 'Keep local'}
                        </button>
                        {conflict.remotePayload !== null && (
                          <button type="button" disabled={resolvingConflictId !== null || syncBusy}
                            onClick={() => void resolveConflict(conflict, 'keep-remote')}>
                            Keep remote
                          </button>
                        )}
                        {canMerge && (
                          <button type="button" disabled={resolvingConflictId !== null || syncBusy}
                            onClick={() => setMergeConflictId(
                              mergeConflictId === conflict.conflictId ? null : conflict.conflictId,
                            )}>
                            {mergeConflictId === conflict.conflictId ? 'Close field merge' : 'Merge fields'}
                          </button>
                        )}
                      </div>
                      {mergeConflictId === conflict.conflictId && canMerge && (
                        <div className="account-conflict-merge">
                          <p>Choose a local or remote value for every difference. Lists are selected as a whole to keep linked records together.</p>
                          {differences.length === 0 ? (
                            <small>No differing fields were found in these snapshots.</small>
                          ) : differences.map((difference) => (
                            <fieldset className="account-merge-field" key={difference.pointer}>
                              <legend>{difference.label}</legend>
                              <label className={selections[difference.pointer] === 'local' ? 'selected' : ''}>
                                <input type="radio" name={conflict.conflictId + difference.pointer}
                                  checked={selections[difference.pointer] === 'local'}
                                  onChange={() => updateMergeSelection(conflict.conflictId, difference.pointer, 'local')} />
                                <span>Local</span>
                                <code>{conflictValueSummary(difference.localPresent, difference.localValue)}</code>
                              </label>
                              <label className={selections[difference.pointer] === 'remote' ? 'selected' : ''}>
                                <input type="radio" name={conflict.conflictId + difference.pointer}
                                  checked={selections[difference.pointer] === 'remote'}
                                  onChange={() => updateMergeSelection(conflict.conflictId, difference.pointer, 'remote')} />
                                <span>Remote</span>
                                <code>{conflictValueSummary(difference.remotePresent, difference.remoteValue)}</code>
                              </label>
                            </fieldset>
                          ))}
                          <button type="button" disabled={!allFieldsSelected || resolvingConflictId !== null || syncBusy}
                            onClick={() => applyConflictMerge(conflict)}>
                            {resolvingConflictId === conflict.conflictId ? 'Applying merge…' : 'Apply merged Bike Profile'}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
                {conflictRecords.length > 5 && <small>And {conflictRecords.length - 5} more saved conflicts.</small>}
              </div>
            )}
            {conflictHistoryRecords.some((item) => item.resolutionState === 'resolved') && (
              <details className="account-conflict-history">
                <summary>Resolved conflict history ({conflictHistoryRecords.filter((item) => item.resolutionState === 'resolved').length})</summary>
                {conflictHistoryRecords.filter((item) => item.resolutionState === 'resolved').slice().reverse().slice(0, 8).map((item) => (
                  <div className="account-conflict-history-item" key={item.conflictId}>
                    <strong>{item.entityType === 'bike-profile' ? 'Bike Profile' : 'AnalysisRun'} · {item.entityId}</strong>
                    <small>{item.resolution?.action ?? 'Resolved'} · {item.resolution?.resolvedAt ?? item.detectedAt}</small>
                    <small>{item.reason}</small>
                    <div className="account-conflict-actions">
                      <button type="button" onClick={() => exportConflictPayload(item, 'local')}>Export local JSON</button>
                      {item.remotePayload !== null && (
                        <button type="button" onClick={() => exportConflictPayload(item, 'remote')}>Export remote JSON</button>
                      )}
                    </div>
                  </div>
                ))}
              </details>
            )}
            <button type="button" className="account-secondary" disabled={busy || syncBusy || resolvingConflictId !== null} onClick={() => void signOut()}>
              Sign out on this device
            </button>
          </>
        ) : (
          <>
            <div className="account-mode-switch" role="group" aria-label="Account action">
              <button type="button" className={mode === 'sign-in' ? 'selected' : ''} onClick={() => { setMode('sign-in'); setError(''); setNotice('') }}>Sign in</button>
              <button type="button" className={mode === 'sign-up' ? 'selected' : ''} onClick={() => { setMode('sign-up'); setError(''); setNotice('') }}>Create account</button>
            </div>
            <form className="account-auth-form" onSubmit={submitAuth}>
              <label>Email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
              <label>Password<input type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
              <button type="submit" className="account-primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'sign-in' ? 'Sign in' : 'Create private account'}</button>
            </form>
            <p className="account-hint">Device-only storage does not require an account. Local bikes are never uploaded or assigned to an account automatically.</p>
          </>
        )}
        {notice && <p className="account-notice" role="status">{notice}</p>}
        {error && <p className="account-error" role="alert">{error}</p>}
      </div>
    </details>
  )
}
