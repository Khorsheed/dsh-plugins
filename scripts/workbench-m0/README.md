# Personal workbench · Web panel acceptance

This development fixture tests whether four existing Sessions can share the original Library and Game panels with a project switcher. It runs outside the package workspace. Nothing from this directory belongs in a production profile.

## Run from the repository root

Use Node 24, the workspace pnpm and a built DSH checkout at `DSH_HARNESS` (default `~/code/deepseek-harness`). The CLI, Web app and experimental llm-mock must be built. Run `pnpm install && pnpm run build` once in a new worktree. The probe uses the Playwright dev dependency installed with `packages/client-session-title-edit`. Supply its Chromium or set `CHROME_PATH` to a Chrome executable. On macOS it falls back to the Chrome channel when Playwright Chromium is missing.

```sh
pnpm exec tsx scripts/workbench-m0/start.mts
pnpm exec tsx scripts/workbench-m0/start.mts --interactive
```

The first command runs the assertions. The second opens a fresh desktop fixture for manual testing. Pick 数学甲, enter some text, draw on the third question, select 全屏, open 流星甲, change 速度, then return to 数学甲. In 流星乙 choose 先试玩候选 to inspect v2. 退出 removes the controls until reload and releases fullscreen requested by the probe. Close the browser window to end the interactive run.

The launcher links only the lab builds into a fresh profile, starts the Web CLI on a random loopback port with isolated home and credentials, and removes that run's directory on normal exit. Authentication stays in the test process and browser. Each fixture Session receives one fixed local mock reply before the browser opens. This preserves its preset through the host's blank-Session reuse logic. Synthetic data is discarded on exit.

## Observations on DSH 0.3.0-rc.2 (3c8592f5417)

Tested with Library 0.1.2, Game 0.1.2, Mobile 0.2.2, the base and Web bundles, and minimal learning and game presets. The temporary toolbar checks bindings and opens native tabs. It uses no extra business renderer.

| Operation | Observed result |
| --- | --- |
| Answer one choice, type text and draw a stroke on paper A, enter and exit fullscreen | One single-question receipt. Same editor node and original dock width on return. |
| Switch to paper B, enter different text, return to A and reload | Text and stroke geometry match A. One assessment per project, zero completed attempts. |
| Change game A speed from 3 to 4 and inspect game B | One parameter write. A keeps its draft marker. B stays at 3 with live v1 and a distinct playable candidate v2. |
| Repeat A game → A quiz three times | One player during play, none on departure. The quiz stream is cancelled on departure and settles at one on return within each document. |
| Hold a game response until the next quiz opens, then try a stale shortcut | The newer quiz retains focus. A mismatched shortcut prompts reselection without rebinding. |
| Exit the toolbar and use native fullscreen controls | The original right column remains operable. Presets and bindings stay unchanged. No browser prompt requests. |
| Change viewport from 1420×900 to Mobile at 1194×834, 834×1194 and 390×844 | Docked at landscape width. Portrait opens a dedicated panel. Narrow view supports back and re-entry. Focus and text survive shrinking to 390×460. |

The desktop case uses a single docked column. A mounted Session can precede the actual tab renderer, so assertions wait for the expected Session **and** its business content. The probe observes assessment streams per document. It does not count every internal listener. A game loses its running frame on departure. Reopening offers the live version and requires a separate candidate choice. Phone checks use Chromium viewport changes with Mobile enabled. They do not cover iOS Safari, a physical stylus, keyboard occlusion, arbitrary dock arrangements or cross-device drafts.

## Installed workbench checks

After building Personal Workbench, Library and Mobile, run these profiles from the repository root.

```sh
pnpm exec tsx scripts/workbench-m0/start.mts --workbench --interactive
pnpm exec tsx scripts/workbench-m0/start.mts --workbench
pnpm exec tsx scripts/workbench-m0/start.mts --empty-workbench
```

The first opens the real project picker. Choose 打开项目 → 直接考试 → 开始作答, type a draft, then select 返回桌面 → 继续答题. The second automates this path for two existing learning Sessions, including a deliberate binding removal in the disposable profile, a reload and three Mobile widths. Both use only the installed workbench, Library and Mobile alongside the Web host and mock. The third omits Library as well and checks that the empty picker can return to chat. The original default run omits Personal Workbench and still exercises Library, Game and Mobile through the M0 controls.

## Community modes

The [Panel Kit registration helper](../../packages/client-ui-panel-kit/src/client/workbench.ts) connects a browser plugin to the optional `personalWorkbench` service. The mode owns the catalog and the panel. No desktop-specific manifest or change to Personal Workbench is needed. See the [video entry](../../packages/video-studio/src/client/index.ts) and [Library entry](../../packages/library/src/client/workbench.ts).

```ts
import { destination, offerWorkbench, projectRows } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'

// In the provider's client apply(), using its existing Sidebar component and services.
offerWorkbench(ctx, {
  id: 'notebooks', kind: 'notes', owner: PACKAGE_NAME, preset: 'notes',
  title: () => t('notebooks'),
  async list(ids, signal) {
    const items = await catalog(ids.filter(visible), signal)
    return items.flatMap(book => projectRows(book.id, book.linkedSessionIds, {
      title: book.name,
      bind: id => bindNewSession(id, book.id),
      actions: [destination(t('open'), { notebook: book.id })],
    }))
  },
}, { options: { locale: NS, inject: face, store: notesStore }, component: NotesPanel })
```

- List the plugin's objects independently of chat history. Limit links to the requested IDs and recheck visibility in the provider. Only return safe display metadata. Respect cancellation. The desk groups by stable object ID within one provider.
- Supply a preset and no links for an unbound object. The desk rechecks the catalog before creating a background conversation. The optional bind callback receives its new ID and must reject a failed write. An existing binding is never reassigned during a normal open.
- An action resolves the same navigation parameters that the Sidebar accepts. An async `prepare(signal)` may return null to refuse a stale target. The panel receives the retained Session, its normal injected services and a `useTabInfo()` hook exposing the opening navigation and abort signal. The desk does not implement dock controls.
- Pass a shared store handle for persisted state. A store factory creates transient per-opening state. A body with its own child slots can declare a single session-scoped factory and supply its name as `factory` instead of the second panel definition. Canvas does this for genre extensions.
- For a global view, register a `launch()` function that returns whether navigation succeeded. The evaluation lab uses this path.

## Cross-mode checks

Run `pnpm exec tsx scripts/workbench-m0/start.mts --projects` with the same prerequisites plus a built Game. Add `--interactive` to explore the fixture. Two papers and two games share the real picker. One game has two eligible conversations and the other has both a live build and an unapproved candidate.

The browser switches modes, selects a conversation, checks a parameter change and a candidate preview, returns to the draft, reloads and checks the last game tab. Removing the chosen binding must invalidate the shortcut. Removing the last binding keeps the game discoverable. Its first open creates one background conversation and a reload reuses it without a model prompt. Only synthetic projects are modified.

## Mode-owned panels

Run `pnpm exec tsx scripts/workbench-m0/start.mts --modes` after building Canvas, Canvas Novel, Video Studio, Worktrees, Asset Manager, Room, Eval and Collaboration in addition to the learning fixture. This checks the main project view, separation of collaboration controls, navigation and reuse after unlinking two projects in the disposable profile.

### Let Personal Agent find projects

The browser contribution above owns navigation. A server plugin can independently register a read-only [ProjectSource](../../packages/personal-workbench/src/catalog.ts) with the optional `personalProjects` service. Use the same mode ID on both sides. The desktop can be closed. No import from Personal Workbench or change to its preset is necessary.

```ts
// In apply(ctx), alongside the plugin's own service.
const source = {
  mode: 'music',
  async list(sessions: readonly { id: string }[], signal: AbortSignal) {
    const songs = await service.listSongs(signal)
    return songs.map(song => ({
      id: song.id, title: song.title,
      sessionIds: sessions.filter(row => song.conversations.includes(row.id)).map(row => row.id),
      async outline() { return song.tracks.map((track, index) => ({ n: index + 1, title: track.title })) },
    }))
  },
}
ctx.inject(['personalProjects' as never], scope => {
  const catalog = scope.get('personalProjects' as never) as { register(entry: typeof source): () => void } | undefined
  if (catalog?.register) scope.effect(() => catalog.register(source), 'music: project discovery')
})
```

Return stable IDs per mode, including objects without a conversation. Supply only owner-visible display metadata. Omit sensitive details, paths, transcripts and actions. The optional outline is called only for an exact mode and ID. The first live registration wins. A failed list is marked unavailable. Unloading the source removes it.

Run `pnpm exec tsx scripts/workbench-m0/start.mts --discovery` with all seven modes built to exercise discovery without a browser. The scripted adapter checks preset isolation, queries the project list and an exact chapter, finds a prior message across workspaces and reads it by sequence. No external model is used.

### Project tasks and results

A host entry may offer a task route in addition to discovery. Return the exact bound session IDs for that object, its worker preset and a binding operation for a fresh session. Optional preparation can validate a station and supply mode instructions. A continuity hint can identify a unique coach by an earlier successful tool call. The operator may set the Personal Workbench configuration's `delegation` to `manual` for explicit assignments only. The default `project` retains Room permissions. A configured `specialist` pair of `provider` and `model` enables an optional separate worker for complex tasks. Without it the agent uses the project's existing model.

On the browser side, implement `Project.result(tool, content)` to return a destination for a supported write. Use `readDestinations`, check the tool, kind and object, and validate live state in `prepare`. The workbench correlates the actual Room help turn and opens the result on user action. See [Library](../../packages/library/src/client/workbench.ts).

After building Room, Mobile, Library and Personal Workbench, run `pnpm exec tsx scripts/workbench-m0/start.mts --delivery`. An isolated profile with two textbooks and a first-contact consent prompt exercises project discovery, delegation, a saved station quiz and the browser door. The scripted model sends no requests to external providers.
