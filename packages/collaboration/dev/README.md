# Local official-sharing acceptance

This development-only fixture runs the real upstream Liveshare owner, gateway worker, viewer carrier and native UI. A loopback Relay protocol stand-in supplies **test identities**, not OAuth or production authentication. It is not included in the plugin's published files.

From the repository after building collaboration, Room, local-agent, local-agent-kimi and the nested Room probe:

```sh
pnpm --filter @khorsheed/dsh-collaboration dev:participants
# In another terminal:
pnpm --filter @khorsheed/dsh-collaboration test:participants
```

The runner uses 4697 for an isolated owner host, 4698 for the loopback protocol fixture and 4699 for a private HTTP acceptance entry. The file entry first establishes an HTTP site so the native Strict-cookie login works when clicked, not only when pasted into the address bar. It requires the existing authenticated Kimi endpoint home and Kimi CLI >= 2.1; `PROBE_AGENT_HOME` and `PROBE_AGENT_BIN` override those inputs. Credentials are copied only into the generated private host home and removed on orderly shutdown. Existing 3080, 4296/4297 and other demos are not restarted.

The verification performs real model calls and edits only the generated game project. It creates independent official selected shares for Alice and Bob, drives native Room and child composers, checks author identity and same-project gameplay, rejects ungranted resources, and stops Alice through the owner UI while her next input is queued. Bob resumes the queue; Alice's input must fail before CLI admission. It then creates a fresh Alice invitation for manual acceptance. `--revoke-only` runs the final revocation portion without repeating project edits.

Successful verification writes private links and the manual entry page to `dev/lib/acceptance.html`. Alice and Bob use separate loopback hostnames so two tabs can represent independent test identities. Invitation keys are `fixture:local:alice` and `fixture:local:bob`. Choosing a hostname is deliberately only a fixture identity; this server must never be used as public authentication.

The fixture uses a registered workspace and a member whose cwd is that workspace. The project itself is a subdirectory. Different-directory children remain unsupported by the upstream multi-source share API. Native game project-only endpoints remain ungranted; the Agent edits real project files using its existing permissions. Cwd is not an OS sandbox. Real Relay login, cross-directory sharing, game panel resource scoping and Desktop are separate acceptance items.

The fixture explicitly selects its configured Kimi Builder as coordinator, so ordinary messages work without `@Builder`. A short repository-owned symlink keeps the member socket within the macOS path limit. `dev:participants --resume` reopens the current fixture without reseeding its project or Sessions. `test:acceptance-entry` follows the delivered file link with fresh cookies and verifies ordinary Alice/Bob sends.

## Each participant's own entry

Keep that owner/Relay fixture running. Start two isolated collaboration-enabled instances in separate terminals:

```sh
COLLABORATION_DEV_PORT=4796 COLLABORATION_DEV_PARTICIPANT=alice pnpm --filter @khorsheed/dsh-collaboration dev
COLLABORATION_DEV_PORT=4797 COLLABORATION_DEV_PARTICIPANT=bob pnpm --filter @khorsheed/dsh-collaboration dev
```

The development-only account connector binds each instance to its test identity and the loopback Relay. It is not a production login implementation and is excluded from published files. Neither participant instance receives the shared host's owner token or model credentials.

```sh
pnpm --filter @khorsheed/dsh-collaboration test:participant-journey
pnpm --filter @khorsheed/dsh-collaboration prepare:participant-acceptance
pnpm --filter @khorsheed/dsh-collaboration test:participant-entry
```

The journey accepts invitations through each instance's native plugin manager, verifies ordinary local Sessions and drafts, switches the current tab into the native shared conversation, sends real Kimi messages from both identities, rejects ungranted actions, revokes Alice without interrupting Bob, and restores Alice using a fresh invitation. The entry check follows the delivered file link with fresh browser cookies, reloads both saved destinations, and continues the same native member conversation. Pass `--navigation-only` to the entry check to avoid additional model calls. Regenerate the private acceptance page after restarting either entry because its native login URL changes. The original owner, Relay and older instances remain running.

After building the human-members changes, restart the owner fixture with `--resume` and run `pnpm exec tsx packages/collaboration/dev/verify-people.mts` from the repository. It synchronizes the existing invitations, checks owner invitation/roster updates, opens Alice and Bob through their own instances, verifies identity-based alignment and native copying, refuses unrelated Session and invitation-administration reads, and checks collapsed failure history. It creates and stops a temporary `fixture:local:roster-check` grant without issuing model requests. `--preflight` only checks that the current Room and member have no active execution before a restart.

`pnpm exec tsx packages/collaboration/dev/verify-navigation-access.mts` audits native local and target management versus participant permissions without changing grants. `pnpm exec tsx packages/collaboration/dev/verify-recovery.mts` exercises the carrier’s recovery routes in Chromium against fixture target responses, including one-use handoff recovery and returning to the entry; it does not restart existing instances.

## Workspace Game acceptance

Build Game and collaboration first. Start `pnpm exec tsx packages/collaboration/dev/run-product.mts --game`, then run `pnpm exec tsx packages/collaboration/dev/verify-workspace-game.mts` in another terminal. The isolated target runs on 4998 and the two entries on 4996 and 4997. This run needs Chrome and uses local test accounts without a model provider. It seeds a shared and a private game in the fixture home, checks both native players, changes a slider as Bob and revokes Bob while Alice continues. Runtime login data stays in the private ignored fixture directory.

## Local Canvas and Game demo

Build Canvas, Game and collaboration. Start `pnpm exec tsx packages/collaboration/dev/run-product.mts --canvas` and wait for all three hosts. In another terminal run `pnpm exec tsx packages/collaboration/dev/serve-canvas-demo.mts`. Open the private URL in `dev/lib/canvas-demo/guide.json`. Two tabs of one browser can open Alice and Bob from the same guide. The target on 5098 holds one pinned conversation with a bound canvas and a checked Game build. Alice joins the shared conversation and plays. Bob can also edit text and tune the game. The launcher on 5099 issues a fresh member handoff for each click. Existing fixture data persists across restarts. Run `pnpm exec tsx packages/collaboration/dev/verify-canvas-demo.mts` before handing over the fixture. It creates a new card in the owner’s native Canvas panel, reads it in both members’ native card pages, verifies a saved edit against the owner’s store and removes the temporary card. The separate private URL in `dev/lib/canvas-demo/owner-guide.json` opens the target as its administrator. Use the target’s own Canvas or Game to create in the granted workspace. Game’s conversational creation flow requires a configured model on that target.

The starter uses native workspace and session creation. On a fresh demo the workspace’s new-session action opens its reusable blank, and Alice can use the shared-session shortcut. User messages and model turns are recorded by the native conversation flow.

## Browser account login

Configure the existing collaboration row in the target's private deployment patch. Register the exact `/collaboration/login/callback` URL at the identity provider. The client uses the authorization code flow with PKCE, the `openid profile` scopes and a signed ID token. A confidential client may supply the name of a private environment variable via `clientSecretEnv`. The default is a public client.

```yaml
- id: collaboration
  config:
    browserLogin:
      issuer: https://login.example.org
      clientId: dsh-collaboration
      publicOrigin: https://members.example.org
```

Use a dedicated HTTPS origin for members. Forward only `/collaboration/join/`, `/collaboration/login` and its children, and `/collaboration/host/` to the target. Preserve the public Host header and WebSocket upgrades. Keep the owner web entry on a separate origin. Configure either browserLogin or a deployment-provided collaborationAdmission service on one target. Local HTTP works on loopback. Browser sign-in sessions live in host memory. After a host restart open the original link and sign in again. Grants and applications persist.

For local acceptance, start `pnpm exec tsx packages/collaboration/dev/run-product.mts --oidc`, then `DEX_BIN=/path/to/dex pnpm exec tsx packages/collaboration/dev/serve-oidc.mts` (the Dex identity server and Apache htpasswd are required). Run `pnpm exec tsx packages/collaboration/dev/verify-oidc.mts`. This uses an isolated native DSH target on 5198, a member-only browser origin on 5199 and Dex on 5200. Credentials are generated into private ignored `dev/lib/oidc-acceptance/test-accounts.json`. `try-invite.json` holds an unclaimed workspace invitation. The browser check signs Bob and Alice in separately, approves an unknown account, exercises the original workspace, checks a forwarded named invitation and withdraws one scope while retaining another.

The same fixture includes Bob's personal host on 5197 without a collaboration account connector. Run `verify-oidc.mts --bookmark` with tsx after the initial OIDC acceptance. The browser saves a named invitation in the plugin, reloads the local sidebar, signs in on the remote host, reopens the same native session, checks revocation and removes its local shortcut. The private guide includes a link to Bob's personal host.

On the Canvas instance, run `run-product.mts --canvas` and `serve-canvas-demo.mts`. The target on 5098 loads Room, Game and Canvas. Run `verify-guest-rooms.mts` to exercise native owner invitation creation, named guest redemption from the separate 5097 host, the roster and attributed feedback in a plain conversation and a real Room, and loss of access on leaving. The fixture initializes two conversations with a native welcome turn and a Room Agent without an initial task. Run the same script with `--prepare` to leave one unused invitation per conversation on the private owner guide's `/invitations` page.
