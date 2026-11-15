# Local official-sharing acceptance

This development-only fixture runs the real upstream Liveshare owner, gateway worker, viewer carrier and native UI. A loopback Relay protocol stand-in supplies **test identities**, not OAuth or production authentication. It is not included in the plugin's published files.

From the repository after building collaboration, Room, local-agent, local-agent-kimi and the nested Room probe:

```sh
pnpm --filter @khorsheed/dsh-collaboration dev:participants
# In another terminal:
pnpm --filter @khorsheed/dsh-collaboration test:participants
```

The runner uses 4697 for an isolated owner host and 4698 for the loopback protocol fixture. It requires the existing authenticated Kimi endpoint home and Kimi CLI >= 2.1; `PROBE_AGENT_HOME` and `PROBE_AGENT_BIN` override those inputs. Credentials are copied only into the generated private host home and removed on orderly shutdown. Existing 3080, 4296/4297 and other demos are not restarted.

The verification performs real model calls and edits only the generated game project. It creates independent official selected shares for Alice and Bob, drives native Room and child composers, checks author identity and same-project gameplay, rejects ungranted resources, and stops Alice through the owner UI while her next input is queued. Bob resumes the queue; Alice's input must fail before CLI admission. It then creates a fresh Alice invitation for manual acceptance. `--revoke-only` runs the final revocation portion without repeating project edits.

Successful verification writes private links and the manual entry page to `dev/lib/acceptance.html`. Alice and Bob use separate loopback hostnames so two tabs can represent independent test identities. Invitation keys are `fixture:local:alice` and `fixture:local:bob`. Choosing a hostname is deliberately only a fixture identity; this server must never be used as public authentication.

The fixture uses a registered workspace and a member whose cwd is that workspace. The project itself is a subdirectory. Different-directory children remain unsupported by the upstream multi-source share API. Native game project-only endpoints remain ungranted; the Agent edits real project files using its existing permissions. Cwd is not an OS sandbox. Real Relay login, cross-directory sharing, game panel resource scoping and Desktop are separate acceptance items.
