import { useEffect, useState } from 'react'
import type { SettingsScope, SettingsScopeSnapshot } from '@khorsheed/dsh-local-agent/src/client/settings-scope.ts'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: the plugins.item list-slot SlotMap merge.
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
// The shared auth block is bundled from the family core's source — the
// sanctioned core/companion edge (the host half already depends on the core);
// the block carries no runtime identity to share.
import {
  ProviderAuthBlock, type ProviderAuthBlockProps, type ProviderAuthInjected,
} from '@khorsheed/dsh-local-agent/src/client/ProviderAuthBlock.tsx'
import { publishAuthStatus, usePublishedAuthStatus } from '@khorsheed/dsh-local-agent/src/client/auth-status.ts'
import { ModelListSection, type ModelListSectionListFace } from '@khorsheed/dsh-local-agent/src/client/ModelListSection.tsx'
import type { LocalAgentEndpointAuthFields, LocalAgentEndpointAuthState, LocalAgentModelDirectory } from '@khorsheed/dsh-local-agent/types'
import { NS } from './locales.ts'
import css from './SettingsCard.module.css'

/** The `local-agent-codex` settings namespace section the card edits. */
export interface CodexLiveSettings {
  /** Resident (live) mode: one resident `codex app-server` process per member. */
  live?: boolean
  /**
   * The model every delegation round starts the CLI with. Absent (the field
   * cleared) means the plugin passes no model at all — the scoped `config.toml`'s own `model` decides,
   * exactly as before the key existed.
   */
  model?: string
  /** Model identifiers saved before; the input's suggestions, capped at five. */
  recentModels?: readonly string[]
  /** Execution endpoint only, or an explicit official Codex home for missing capabilities. */
  capabilitySource?: 'execution' | 'official-cache'
  /** The official home's models_cache.json, used only when capabilitySource is official-cache. */
  officialHomeDir?: string
}

/** Injected face of the codex settings card. */
export interface CodexSettingsCardInjected {
  /** Bound settings scope for the local-agent-codex namespace. */
  scope: SettingsScope<CodexLiveSettings>
  /** The auth block's query/command faces, backed by the family core Remote. */
  auth: ProviderAuthInjected
  /** Translate bound to the family core's `local-agent` namespace (the auth block's copy lives there). */
  authT: ProviderAuthBlockProps['t']
  /**
   * The harness's curated model list (the family gateway's
   * `modelList`/`configureModelList` Remotes): the editor's ordered
   * shortlist — its first entry is the default model. Absent on a core that
   * predates the Remotes — the card then hides the editor.
   */
  modelList?: ModelListSectionListFace
  /**
   * The endpoint's served model catalog (the family gateway's
   * `modelDirectory` Remote): the add dialog's candidate vocabulary. Absent
   * on a core that predates the Remote — the dialog then shows its reason.
   */
  modelDirectory?: (refresh?: boolean) => Promise<LocalAgentModelDirectory | null | undefined>
  /**
   * The harness's endpoint verification (the family gateway's `checkEndpoint`
   * Remote): a token-free probe of the SAVED endpoint, answered as verdict
   * text. Absent on a core that predates the Remote — the card then hides
   * the verify button.
   */
  checkEndpoint?: () => Promise<string | null | undefined>
  /**
   * The harness's endpoint credential face (the family gateway's
   * `endpointAuth`/`configureEndpoint` Remotes): the card's credential form
   * reads and writes the harness's OWN credential store through it — never
   * the settings scope, so no key ever lands in the profile patch document.
   * Absent on a core that predates the Remotes — the card then hides the
   * form. `write` answers the post-write resolved state.
   */
  endpointAuth?: {
    read(): Promise<LocalAgentEndpointAuthState | null | undefined>
    write(fields: LocalAgentEndpointAuthFields): Promise<LocalAgentEndpointAuthState | null | undefined>
  }
  hooks: {
    /** The same scope as a hooks source, so the card reacts to external writes. */
    settings: SettingsScope<CodexLiveSettings>
  }
}

/** Full props of the plugins.item entry (owner prop `view`). */
export type CodexBundleConfigProps =
  PropsRuntime<'plugins.item'>
  & InjectFace<CodexSettingsCardInjected>
  & PropsLocale<typeof NS>

/**
 * Full props of the harness's section inside the core's「本机 Agent 委派」
 * family card: the same inject face minus the slot-owner share, plus the one
 * global seat the body consumes, forwarded by the family card (the section
 * render bypasses the slot runtime, so its remaining standard seats are not
 * fabricable here and are deliberately absent).
 */
export type CodexCardSectionProps =
  InjectFace<CodexSettingsCardInjected>
  & PropsLocale<typeof NS>
  & {
    /** Whether the section is currently expanded (the family card mounts the body only while it is). */
    readonly active: boolean
    /** The standing root-scope global seat (ui-session's merge), forwarded by the family card. */
    readonly useSessions: ProviderAuthBlockProps['useSessions']
  }

/**
 * The staged card state both settings surfaces share: the resident-mode
 * switch writes through the bound settingsScope immediately
 * (revision-fenced), so a flip takes effect on the next delegation round
 * without a reload; the endpoint credential form talks to the harness's own
 * store through the endpointAuth face. The「可用模型」section is the family
 * core's shared ModelListSection, which owns its own state.
 * @param active - whether the surface currently shows the body (gates the credential-form fetch).
 * @param useSettings - the bound settings hook from the inject hooks compartment.
 * @param scope - the bound settings scope the writes go through.
 * @param endpointAuth - the harness's endpoint credential face; absent hides the credential form.
 */
function useCardState(
  active: boolean,
  useSettings: CodexCardSectionProps['useSettings'],
  scope: CodexCardSectionProps['scope'],
  endpointAuth: CodexSettingsCardInjected['endpointAuth'],
) {
  const snapshot: SettingsScopeSnapshot<CodexLiveSettings> = useSettings(value => value)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(false)
  const ready = snapshot.status === 'ready' && snapshot.writable
  // Unset means on: the provider resolves `live` as `vol(config.live) ?? true`.
  const live = snapshot.value?.live ?? true
  // The endpoint credential form talks to the harness's OWN credential store
  // through the endpointAuth face — never the settings scope, so no key ever
  // lands in the profile patch document. baseUrl echoes (it is not a
  // secret); only presence and a masked hint cross for the key. The input
  // holds only the draft of a REPLACEMENT. A blank write clears the field,
  // falling back to any deployment-level credential.
  const [endpointState, setEndpointState] = useState<LocalAgentEndpointAuthState | null | 'unavailable'>(null)
  const [baseUrlDraft, setBaseUrlDraft] = useState<string | null>(null)
  const [apiKeyDraft, setApiKeyDraft] = useState<string | null>(null)
  const [endpointSaved, setEndpointSaved] = useState(false)
  const [endpointError, setEndpointError] = useState(false)
  const endpointDirty = baseUrlDraft !== null || apiKeyDraft !== null
  const endpointUnavailable = endpointAuth === undefined || endpointState === 'unavailable'
  const endpointLoading = !endpointUnavailable && endpointState === null
  const apiKeyConfigured = endpointState !== null && endpointState !== 'unavailable' && endpointState.apiKeySet
  // A login or logout elsewhere in the card (the auth block) changes what
  // the store holds — logout deletes the saved key: re-read, or the form
  // keeps saying 已配置 for a key that is gone.
  const authPublished = usePublishedAuthStatus('codex')
  useEffect(() => {
    if (!active || endpointAuth === undefined) return
    let stale = false
    void endpointAuth.read().then(
      (state) => { if (!stale) setEndpointState(state ?? 'unavailable') },
      () => { if (!stale) setEndpointState('unavailable') },
    )
    return () => { stale = true }
  }, [active, endpointAuth, endpointSaved, authPublished])
  // The credential save: one `configureEndpoint` call carrying only the
  // dirty fields (a blank draft clears its field); the answer is the
  // post-write resolved state, so the chips and the auth probe flip without
  // a re-read.
  const saveEndpoint = (): void => {
    if (endpointAuth === undefined) return
    setEndpointSaved(false)
    setEndpointError(false)
    const fields: LocalAgentEndpointAuthFields = {
      ...baseUrlDraft !== null ? { baseUrl: baseUrlDraft.trim() === '' ? null : baseUrlDraft.trim() } : {},
      ...apiKeyDraft !== null ? { apiKey: apiKeyDraft.trim() === '' ? null : apiKeyDraft.trim() } : {},
    }
    void endpointAuth.write(fields).then(
      (state) => {
        if (state !== undefined && state !== null) {
          setEndpointState(state)
          // Flip the status dot with the write's own answer — but only in
          // the authenticated direction: clearing the key may still leave a
          // deployment-level credential, which the next scheduled probe sees.
          if (state.apiKeySet) publishAuthStatus('codex', 'authenticated')
        }
        setBaseUrlDraft(null)
        setApiKeyDraft(null)
        setEndpointSaved(true)
      },
      () => { setEndpointError(true) },
    )
  }
  const write = (field: string, value: unknown): void => {
    setSaved(false)
    setError(false)
    // The host answers a refused write with `false` (ConfigForm), not a rejection.
    void scope.set(field, value).then((accepted) => { if (accepted === false) setError(true); else setSaved(true) }, () => { setError(true) })
  }

  return {
    snapshot, saved, error, ready, live, write,
    endpointState, endpointUnavailable, endpointLoading,
    baseUrlValue: baseUrlDraft ?? (endpointState !== null && endpointState !== 'unavailable' ? endpointState.baseUrl ?? '' : ''),
    apiKeyConfigured, apiKeyDraft,
    endpointSaved, endpointError, endpointDirty,
    saveEndpoint, setBaseUrlDraft, setApiKeyDraft,
  }
}

/** The card body both settings surfaces share: the auth block, the model-list section, and the resident-mode block. */
function CardBody({ state, active, auth, authT, modelList, modelDirectory, checkEndpoint, useSessions, t }: {
  readonly state: ReturnType<typeof useCardState>
  readonly active: boolean
  readonly auth: CodexSettingsCardInjected['auth']
  readonly authT: CodexSettingsCardInjected['authT']
  readonly modelList: CodexSettingsCardInjected['modelList']
  readonly modelDirectory: CodexSettingsCardInjected['modelDirectory']
  readonly checkEndpoint: CodexSettingsCardInjected['checkEndpoint']
  readonly useSessions: CodexCardSectionProps['useSessions']
  readonly t: CodexCardSectionProps['t']
}) {
  const {
    snapshot, saved, error, ready, live, write,
    endpointUnavailable, endpointLoading, endpointState,
    baseUrlValue, apiKeyConfigured, apiKeyDraft,
    endpointSaved, endpointError, endpointDirty, saveEndpoint,
    setBaseUrlDraft, setApiKeyDraft,
  } = state
  // The verify button: runs the gateway's `checkEndpoint` Remote against the
  // SAVED endpoint (unsaved drafts deliberately disable it — what it verifies
  // is the saved configuration) and shows the verdict inline. Session-less:
  // a settings card may have no main agent session to run a slash command.
  const [checking, setChecking] = useState(false)
  const [checkText, setCheckText] = useState<string | null>(null)
  const [directoryRevision, setDirectoryRevision] = useState(0)
  const runCheck = (): void => {
    if (checkEndpoint === undefined) return
    setChecking(true)
    setCheckText(null)
    void Promise.all([checkEndpoint(), modelDirectory?.(true)]).then(
      ([text]) => {
        setCheckText(text ?? t('endpoint.checkUnavailable'))
        setDirectoryRevision(value => value + 1)
        setChecking(false)
      },
      () => {
        setCheckText(t('endpoint.checkFailed'))
        setChecking(false)
      },
    )
  }
  return (
    <div className={css.body}>
      <section className={css.block}>
        <h3 className={css.blockTitle}>
          {t('auth.title')}
          <Tooltip label={t('endpoint.info')} side="bottom" maxWidth={360}>
            <button type="button" className={css.info} aria-label={t('endpoint.info.aria')}>ⓘ</button>
          </Tooltip>
        </h3>
        <ProviderAuthBlock
          harness={{ id: 'codex', label: 'Codex' }}
          useSessions={useSessions}
          status={auth.status}
          runCommand={auth.runCommand}
          t={authT}
        />
        {endpointUnavailable && (
          <span className={css.hint}>{t('endpoint.unavailable')}</span>
        )}
        {!endpointUnavailable && (
        <div className={css.endpointFields}>
          <label className={css.endpointField}>
            <span className={css.endpointLabel}>{t('endpoint.baseUrl')}</span>
            <input
              type="text"
              className={css.modelInput}
              value={baseUrlValue}
              placeholder={t('endpoint.baseUrl.placeholder')}
              aria-label={t('endpoint.baseUrl')}
              disabled={endpointLoading}
              onChange={(event) => { setBaseUrlDraft(event.currentTarget.value) }}
            />
          </label>
          <label className={css.endpointField}>
            <span className={css.endpointLabel}>
              {t('endpoint.apiKey')}
              {apiKeyConfigured && <span className={css.configuredChip}>
                {t('endpoint.configured')}
                {endpointState !== null && endpointState !== 'unavailable' && endpointState.apiKeyHint !== undefined ? ` ${endpointState.apiKeyHint}` : ''}
              </span>}
            </span>
            <input
              type="password"
              className={css.modelInput}
              value={apiKeyDraft ?? ''}
              placeholder={apiKeyConfigured ? t('endpoint.secret.configured') : t('endpoint.secret.placeholder')}
              aria-label={t('endpoint.apiKey')}
              autoComplete="off"
              disabled={endpointLoading}
              onChange={(event) => { setApiKeyDraft(event.currentTarget.value) }}
            />
          </label>
          <div className={css.row}>
            <button
              type="button"
              className={css.modelSave}
              disabled={endpointLoading || !endpointDirty}
              onClick={() => { saveEndpoint() }}
            >
              {t('endpoint.save')}
            </button>
            {checkEndpoint !== undefined && (
              <button
                type="button"
                className={css.modelSave}
                disabled={endpointLoading || endpointDirty || checking}
                title={endpointDirty ? t('endpoint.checkDirtyHint') : undefined}
                onClick={() => { runCheck() }}
              >
                {checking ? t('endpoint.checking') : t('endpoint.check')}
              </button>
            )}
            {endpointSaved && <span className={css.saved}>{t('endpoint.applied')}</span>}
            {endpointError && <span className={css.errorText}>{t('endpoint.error')}</span>}
          </div>
          {checkText !== null && <span className={css.hint}>{checkText}</span>}
        </div>
        )}
      </section>
      <section className={css.block}>
        <h3 className={css.blockTitle}>{t('capability.title')}</h3>
        <label className={css.endpointField}>
          <span className={css.endpointLabel}>{t('capability.source')}</span>
          <select className={css.modelInput} aria-label={t('capability.source')} value={snapshot.value?.capabilitySource ?? 'execution'} onChange={event => { write('capabilitySource', event.target.value) }}>
            <option value="execution">{t('capability.source.execution')}</option>
            <option value="official-cache">{t('capability.source.official')}</option>
          </select>
        </label>
        {(snapshot.value?.capabilitySource ?? 'execution') === 'official-cache' && (
          <label className={css.endpointField}>
            <span className={css.endpointLabel}>{t('capability.home')}</span>
            <input className={css.modelInput} aria-label={t('capability.home')} defaultValue={snapshot.value?.officialHomeDir ?? '~/.codex'} onBlur={event => { write('officialHomeDir', event.target.value) }} />
            <small className={css.hint}>{t('capability.homeHint')}</small>
          </label>
        )}
      </section>
      <ModelListSection
        active={active}
        modelList={modelList}
        modelDirectory={modelDirectory}
        directoryRefresh={endpointSaved || directoryRevision}
        t={authT}
      />
      <section className={css.block}>
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('live.title')}
            <Tooltip label={t('live.info')} side="bottom" maxWidth={360}>
              <button type="button" className={css.info} aria-label={t('live.info.aria')}>ⓘ</button>
            </Tooltip>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={live}
            aria-label={t('live.title')}
            className={live ? `${css.switch} ${css.switchOn}` : css.switch}
            disabled={!ready}
            onClick={() => { write('live', !live) }}
          >
            <span className={css.knob} />
          </button>
        </div>
        {saved && <span className={css.saved}>{t('live.applied')}</span>}
        {error && <span className={css.errorText}>{t('live.error')}</span>}
        {snapshot.status === 'unavailable' && (
          <span className={css.hint}>{t('live.unavailable')}</span>
        )}
      </section>
    </div>
  )
}

/**
 * The provider's card on the Plugins page (the `plugins.item` entry
 * client/index.ts registers while the Host serves the namespace AND the core
 * predates the family card): the page draws the title, the icon, and the
 * crumb itself, so the entry renders the one-liner for the `summary` view and
 * the bare form — with its own save control — for `page`.
 * @param props - the owner view, the injected scope/auth faces, and copy.
 * @returns the entry.
 */
export function CodexBundleConfig({ view, useSettings, scope, auth, authT, modelList, modelDirectory, checkEndpoint, endpointAuth, useSessions, t }: CodexBundleConfigProps) {
  const state = useCardState(view === 'page', useSettings, scope, endpointAuth)
  if (view === 'summary') return <span className={css.description}>{t('card.description')}</span>
  return <CardBody state={state} active={view === 'page'} auth={auth} authT={authT} modelList={modelList} modelDirectory={modelDirectory} checkEndpoint={checkEndpoint} useSessions={useSessions} t={t} />
}

/**
 * The harness's section inside the core's「本机 Agent 委派」family card: the
 * same useCardState + CardBody the plugins.item page view renders — the
 * collapsible chrome belongs to the family card now.
 * @param props - the injected scope/auth faces, the forwarded session seat, and copy.
 * @returns the section body.
 */
export function CodexCardSection({ active, useSettings, scope, auth, authT, modelList, modelDirectory, checkEndpoint, endpointAuth, useSessions, t }: CodexCardSectionProps) {
  const state = useCardState(active, useSettings, scope, endpointAuth)
  return <CardBody state={state} active={active} auth={auth} authT={authT} modelList={modelList} modelDirectory={modelDirectory} checkEndpoint={checkEndpoint} useSessions={useSessions} t={t} />
}
