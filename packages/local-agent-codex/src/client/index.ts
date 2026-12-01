import type { LocalAgentUi } from '@khorsheed/dsh-local-agent/client'
import { bindCardSettingsScope, type SettingsScopeSnapshot } from '@khorsheed/dsh-local-agent/src/client/settings-scope.ts'
/**
 * Local-agent-codex plugin, browser half: the codex settings card — a section
 * of the family core's「本机 Agent 委派」family card on the Plugins page
 * (registered through the core's `localAgentUi.registerHarnessCard` while the
 * Host serves the `local-agent-codex` namespace), or this package's own
 * `plugins.item` entry when the core predates the family card (the
 * declare-and-degrade fallback). Every install shape serves the row's
 * volatile Config under the row id —
 * standalone install, family bundle, or mode pack — so the card follows the
 * served namespace rather than any carrier bundle, and a composition without
 * the row shows no trace of it. The card carries the family core's shared
 * ProviderAuthBlock (credential status and clearing, backed by the core's
 * localAgentGateway Remote and the commands channel — endpoint-key only, no
 * login flow), the endpoint credential form, the family core's shared
 * ModelListSection (the curated ordered shortlist — first entry is the
 * default model — edited through the gateway's modelList/configureModelList
 * Remotes, the add dialog fed by modelDirectory), and the resident-mode
 * block (live switch), whose writes ride
 * the bound settingsScope — the host watcher hot-applies them, no reload.
 * Every read degrades: an absent gateway renders the auth block's
 * 'unavailable' state and drops the model surfaces, an
 * unregistered namespace disables the live controls.
 * @module @khorsheed/dsh-local-agent-codex/client
 */
import { createElement, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: the typed `ctx.remote` (commands namespace) merge.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: the ctx.locale service merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the ctx.configForms service merge (the scope probe and the
// whileServed gate both ride it).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the ctx.slots service merge (renderer-owned slot registry).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the 'plugins.item' list-slot SlotMap merge.
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
// Type-only: the family core's LocaleNamespaceMap merge ('local-agent', the
// auth block's copy) and the gateway Remote type.
import type {} from '@khorsheed/dsh-local-agent/client'
// Type-only: the localAgentGateway merge into TypertRemoteNamespaceMap — the
// core's emitted client d.ts elides its own empty `import type {}`, so a
// downstream consumer must pull the generated merge itself or the gateway
// type degrades to any under skipLibCheck.
import type {} from '@khorsheed/dsh-local-agent/remote'
import type { LocalAgentGatewayRemote } from '@khorsheed/dsh-local-agent/client'
import { en, NS, zh, type LocalAgentCodexKey } from './locales.ts'
import {
  CodexBundleConfig, CodexCardSection, type CodexLiveSettings, type CodexSettingsCardInjected,
} from './SettingsCard.tsx'

export { CodexBundleConfig, CodexCardSection } from './SettingsCard.tsx'
export type {
  CodexLiveSettings, CodexBundleConfigProps, CodexCardSectionProps, CodexSettingsCardInjected,
} from './SettingsCard.tsx'
export { en, NS, zh }
export type { LocalAgentCodexKey }

/**
 * Required services: slot registry, command Remote, and locale registry. The
 * settings scope (`configForms`) is NOT a static inject: bindSettingsScope
 * and the card track probe it through deferred injects (see apply), so a
 * composition without the settings client degrades instead of pending the
 * whole client plugin.
 */
export const inject = ['slots', 'remote', 'remote.commands', 'locale']

/**
 * Client plugin body: register the dictionaries and the codex settings card
 * bound to the local-agent-codex namespace.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'local-agent-codex: dictionaries')
  const t = ctx.locale.bind(NS)
  const scope = bindCardSettingsScope<CodexLiveSettings>(ctx, 'codex', 'local-agent-codex')
  // The auth block's copy lives in the family core's dictionary; binding is
  // stable per namespace and late dictionary registration still resolves.
  const authT = ctx.locale.bind('local-agent')
  // The gateway namespace is mounted by the family core's client half; read it
  // lazily from the global store so boot order between the two client plugins
  // never matters, and degrade to the auth block's 'unavailable' state when
  // the core client is absent.
  const gateway = (): LocalAgentGatewayRemote | undefined =>
    ctx.get('remote.localAgentGateway') as LocalAgentGatewayRemote | undefined
  // The card's inject face minus the hooks compartment — the family-card
  // section consumes this verbatim; the standalone card's slot registration
  // adds the hooks compartment back below.
  const cardFace = (): Omit<CodexSettingsCardInjected, 'hooks'> => ({
    scope,
    authT,
    // The curated model list's read/write faces, over the same Remotes.
    modelList: {
      read: () => {
        const gw = gateway()
        if (gw === undefined || typeof gw.modelList !== 'function') return Promise.resolve(undefined)
        return gw.modelList('codex').then(result => (result.ok ? result.value : undefined))
      },
      write: (models) => {
        const gw = gateway()
        if (gw === undefined || typeof gw.configureModelList !== 'function') return Promise.resolve(undefined)
        return gw.configureModelList('codex', models).then(result => (result.ok ? result.value : undefined))
      },
      readDefaultEfforts: () => {
        const gw = gateway()
        if (gw === undefined || typeof gw.modelDefaultEfforts !== 'function') return Promise.resolve(undefined)
        return gw.modelDefaultEfforts('codex').then(result => (result.ok ? result.value : undefined))
      },
      writeDefaultEffort: (model, effort) => {
        const gw = gateway()
        if (gw === undefined || typeof gw.configureModelDefaultEffort !== 'function') return Promise.resolve(undefined)
        return gw.configureModelDefaultEffort('codex', model, effort).then(result => (result.ok ? result.value : undefined))
      },
    },
    // The endpoint's served catalog for the add dialog. A core predating
    // modelDirectory leaves the dialog with its reason.
    modelDirectory: (refresh) => {
      const gw = gateway()
      if (gw === undefined || typeof gw.modelDirectory !== 'function') return Promise.resolve(undefined)
      return gw.modelDirectory('codex', undefined, refresh ?? false).then(result => (result.ok ? result.value : undefined))
    },
    // The verify button's probe, over the session-less gateway Remote. A core
    // predating `checkEndpoint` hides the button (declare-and-degrade).
    checkEndpoint: () => {
      const gw = gateway()
      if (gw === undefined || typeof gw.checkEndpoint !== 'function') return Promise.resolve(undefined)
      return gw.checkEndpoint('codex').then(result => (result.ok ? result.value : undefined))
    },
    // The credential form's read/write face, over the same session-less
    // Remotes. Absent on a core that predates them — the card hides the form.
    endpointAuth: {
      read: () => {
        const gw = gateway()
        if (gw === undefined || typeof gw.endpointAuth !== 'function') return Promise.resolve(undefined)
        return gw.endpointAuth('codex').then(result => (result.ok ? result.value : undefined))
      },
      write: (fields) => {
        const gw = gateway()
        if (gw === undefined || typeof gw.configureEndpoint !== 'function') return Promise.resolve(undefined)
        return gw.configureEndpoint('codex', fields).then(result => (result.ok ? result.value : undefined))
      },
    },
    auth: {
      status: name =>
        // The Remote declares (name, scope?) and the client enforces exact arity:
        // pass the default scope explicitly (undefined reads as omitted host-side).
        gateway()?.status(name, undefined).then(result => (result.ok ? result.value : undefined))
          ?? Promise.resolve(undefined),
      runCommand: (sessionId: SessionId, line: string) =>
        ctx.remote.commands.execute(sessionId, line, [])
          .then(result => (result.ok ? result.value?.result.text : undefined)),
    },
  })
  // The settings card injects this face.
  const cardInject = (): CodexSettingsCardInjected => ({ ...cardFace(), hooks: { settings: scope } })
  // The family-card section render bypasses the slot renderer's inject.hooks
  // materialization, so bind the scope's selector hook here with the same
  // semantics (a uSES subscription over the scope's own subscribe/getSnapshot).
  const subscribeScope = (listener: () => void): (() => void) => scope.subscribe(listener)
  const readScope = (): SettingsScopeSnapshot<CodexLiveSettings> => scope.getSnapshot()
  const useSettings = <S,>(select: (snapshot: SettingsScopeSnapshot<CodexLiveSettings>) => S): S =>
    select(useSyncExternalStore(subscribeScope, readScope))
  // One Plugins-page seat gated on the SERVED NAMESPACE, never on the install
  // shape: whichever composition carries the `local-agent-codex` row —
  // standalone install, family bundle, or mode pack — serves the row's
  // volatile Config under the row id, and `whileServed` keeps the
  // registration alive for exactly that span (the official companion
  // convention), so a composition without the row shows no trace of the card.
  // This replaces the retired per-shape seats: `plugins.row.config` hardcoded
  // one carrier bundle into its key, and the host deleted
  // `settings.plugin.item`. The probe rides a deferred inject so a
  // composition without the settings client keeps the plugin alive, cardless.
  ctx.inject(['configForms'], (formsCtx) => {
    const forms = formsCtx.configForms
    return forms.whileServed(['local-agent-codex'], () => {
      // The family card owns the Plugins-page seat when the core's client
      // provides it: a core new enough answers registerHarnessCard, and this
      // package renders as a section of the「本机 Agent 委派」card instead of
      // its own entry. The probe runs at serve time — a host round-trip past
      // client plugin boot — so a composed core has already provided the
      // service; an old or absent core keeps the standalone card below.
      const ui = ctx.get('localAgentUi') as LocalAgentUi | undefined
      if (typeof ui?.registerHarnessCard === 'function') {
        return ui.registerHarnessCard({
          name: 'codex',
          // The retired standalone card's order, kept as the section order.
          order: 120,
          locale: NS,
          label: () => t('card.title'),
          render: ({ active, useSessions }) =>
            createElement(CodexCardSection, { active, useSessions, ...cardFace(), useSettings, t }),
        })
      }
      return ctx.slots.inject('plugins.item', () => ctx.slots.register({
        name: 'plugins.item',
        id: 'local-agent-codex',
        // Community cards sort after the official settings pages (orders 10-40).
        order: 120,
        label: () => t('card.title'),
        locale: NS,
        inject: cardInject,
      }, CodexBundleConfig))
    })
  })
}
