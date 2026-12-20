export const ORDINARY_TITLE = '[data-slot="main.conversation"] header:has([data-conversation-header-corner]) nav:has(> span:only-child > :is(button:disabled,span:not([data-slot])) + [data-slot="conversation.session.header.lineage"]:empty)'
/** Local overrides target official slot anchors; frame attributes are verified before activation. */
export const MOBILE_CSS = `
html[data-dsh-mobile] { --mobile-bar: 56px; --mobile-accent: #4d6bfe; }
html[data-dsh-mobile] body { overscroll-behavior: none; }
html[data-dsh-mobile] [data-mobile-frame] {
  background: var(--dsw-alias-bg-base, #fff);
  box-sizing: border-box; height: var(--mobile-height, 100dvh) !important;
  padding-top: var(--mobile-bar); padding-bottom: env(safe-area-inset-bottom, 0px);
  grid-template-columns: 0px minmax(0, 1fr) 0px !important;
  grid-template-rows: minmax(0, 1fr); transition: none !important;
}
html[data-dsh-mobile] [data-mobile-frame] > div:has(> [data-slot="sidebar"]) {
  position: absolute; inset: var(--mobile-bar) auto 0 0; z-index: 22;
  width: min(88vw, 360px); border-radius: 0 24px 24px 0;
  box-shadow: 16px 0 60px #15244320;
}
html[data-dsh-mobile] [data-mobile-frame][data-sidebar-collapsed] > div:has(> [data-slot="sidebar"]) { display: none; }
html[data-dsh-mobile] [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]) { grid-column: 2; grid-row: 1; min-width: 0; }
html[data-dsh-mobile] [data-mobile-frame] > [data-rightbar-col] { grid-column: 3; grid-row: 1; }
html[data-dsh-mobile] [data-mobile-frame]:not([data-rightbar-collapsed]) > [data-rightbar-col] {
  position: absolute; inset: var(--mobile-bar) 0 0; z-index: 24; width: 100%;
  background: var(--dsw-alias-bg-base, white); min-width: 0;
}
html[data-dsh-mobile] [data-mobile-frame] > [data-side] { display: none; }
html[data-dsh-mobile] [data-mobile-frame] > [data-shell-overlay] { z-index: 23; pointer-events: none; }
html[data-dsh-mobile] [data-slot="main.conversation"] > div {
  --dsh-chat-content-width: calc(100vw - 48px);
  --dsh-composer-side-clearance: 12px;
}
html[data-dsh-mobile] [data-composer-card] { border-radius: 24px; }
html[data-dsh-mobile] [data-composer-card] [contenteditable="true"] { font-size: 16px; }
html[data-dsh-mobile] [data-width-handle] { display: none; }
html[data-dsh-mobile] [data-composer-seat] { padding-bottom: 8px; }
html[data-dsh-mobile] [data-conversation-scroll] { overscroll-behavior-y: contain; }
html[data-dsh-mobile] [data-slot="conversation.header.tabs"] { overflow-x: auto; }
html[data-dsh-mobile] [data-slot="conversation.input.left"],
html[data-dsh-mobile] [data-slot="conversation.input.right"] { max-width: 100%; }
[data-mobile-toolbar] {
  position: absolute; inset: 0 0 auto; height: var(--mobile-bar, 56px); display: flex;
  align-items: center; justify-content: space-between; gap: 8px; padding: 0 12px;
  box-sizing: border-box; background: var(--dsw-alias-bg-base, #fff);
  border-bottom: 1px solid var(--dsw-alias-border-l3, #edf0f5); pointer-events: auto;
}
[data-mobile-toolbar] button, [data-mobile-dialog] button {
  border: 0; border-radius: 16px; min-height: 44px; min-width: 44px;
  padding: 10px 14px; font: inherit; cursor: pointer;
  color: var(--dsw-alias-label-primary, #152443); background: transparent;
  -webkit-tap-highlight-color: transparent;
}
[data-mobile-toolbar] button:hover, [data-mobile-dialog] button:hover { background: #4d6bfe12; }
[data-mobile-toolbar] strong { font-size: 18px; font-weight: 600; letter-spacing: -0.6px; color: var(--mobile-accent, #4d6bfe); }
[data-mobile-toolbar] small { color: var(--dsw-alias-label-tertiary, #778195); font-size: 11px; display: block; text-align: center; }
[data-mobile-toolbar] svg { display: block; }
[data-mobile-shade] { position: absolute; inset: var(--mobile-bar) 0 0 min(88vw, 360px); border: 0; background: #15244330; pointer-events: auto; }
/* The overlay layer rises above an open panel; the drawer's shade must not. */
html[data-mobile-panel-open] [data-mobile-shade] { display: none; }
[data-mobile-dialog] input { box-sizing: border-box; width: 100%; margin-top: 12px; padding: 14px; border: 1px solid #ccd3df; border-radius: 14px; font: inherit; font-size: 16px; }
[data-mobile-dialog] button:disabled { opacity: .4; cursor: default; }
[data-mobile-dialog] h2 { margin:0 0 16px; font-size:20px; font-weight:600; }
[data-mobile-dialog] h3 { font-size: 13px; font-weight: 500; color: var(--dsw-alias-label-tertiary, #778195); margin: 24px 0 10px; }
[data-mobile-dialog] p { font-size: 13px; line-height: 1.7; color: var(--dsw-alias-label-tertiary, #778195); overflow-wrap: anywhere; }
[data-mobile-dialog] [role="group"] { display: flex; flex-wrap: wrap; gap: 6px; }
[data-mobile-dialog] button[aria-pressed="true"] { color: #4d6bfe; background: #4d6bfe12; }
[data-mobile-dialog] [data-mobile-done] { display: block; width: 100%; margin-top: 24px; background: #4d6bfe; color: white; border-radius: 100px; }

/* The host trigger menu is translucent; mobile overlays need an opaque face. */
html[data-dsh-mobile] [data-trigger-menu] { background:var(--mobile-face,var(--dsw-alias-bg-base))!important; --dsw-specific-menu:var(--mobile-face,var(--dsw-alias-bg-base)); opacity:1; backdrop-filter:none; -webkit-backdrop-filter:none; border:1px solid var(--mobile-edge); padding:8px; border-radius:22px; box-shadow:var(--mobile-shadow); }
html[data-dsh-mobile] [data-trigger-menu] [role=option] { min-height:48px; padding:12px; font-size:16px; line-height:1.45; }
html[data-dsh-mobile] [data-trigger-menu] [role=listbox] { overscroll-behavior:contain; }
/* The mobile title replaces the duplicated ordinary breadcrumb. */
html[data-dsh-mobile]:has([data-mobile-session-title]) ${ORDINARY_TITLE} { display:none; }
[data-mobile-restore] { position:fixed; right:16px; bottom:max(16px,env(safe-area-inset-bottom)); z-index:1200; pointer-events:auto; min-height:44px; padding:10px 18px; border:1px solid #4d6bfe40; border-radius:24px; background:var(--dsw-alias-bg-base,white); color:#4d6bfe; font:inherit; box-shadow:0 3px 18px #15244318; }

/* Mobile-owned library: scrolling content and a separate keyboard-aware search dock. */
[data-mobile-library] { position:absolute; inset:var(--mobile-bar,56px) 0 0; display:flex; flex-direction:column; overflow:hidden; pointer-events:auto; background:var(--dsw-alias-bg-base,white); color:var(--dsw-alias-label-primary,#181a20); }
[data-mobile-library] button { font:inherit; cursor:pointer; color:inherit; -webkit-tap-highlight-color:transparent; }
[data-mobile-library-header] { display:flex; align-items:center; justify-content:space-between; flex-shrink:0; gap:12px; padding:12px 22px 14px; }
[data-mobile-library] h1 { margin:0; font-size:30px; font-weight:600; letter-spacing:-1px; }
[data-mobile-grouping] { display:flex; padding:3px; border-radius:13px; background:var(--dsw-alias-bg-module-platform,#f2f3f6); }
[data-mobile-grouping] button { border:0; border-radius:10px; min-height:44px; padding:0 12px; font-size:12px; background:none; }
[data-mobile-grouping] button[aria-pressed=true] { background:var(--dsw-alias-button-floating-fill,white); box-shadow:0 1px 4px #17203815; }
[data-mobile-recents] { flex:1; min-height:0; overflow-y:auto; padding:0 22px 12px; overscroll-behavior:contain; }
[data-mobile-session-group] h2 { color:var(--dsw-alias-label-tertiary,#727680); font-size:12px; font-weight:500; margin:16px 0 4px; }
[data-mobile-session-group] ul { list-style:none; padding:0; margin:0; }
[data-mobile-workspace-group] { display:grid; grid-template-columns:18px minmax(0,1fr) auto 18px; align-items:center; width:100%; gap:9px; padding:14px 0; min-height:48px; text-align:left; background:none; border:0; }
[data-mobile-workspace-group] svg { display:block; }
[data-mobile-workspace-group] strong, [data-mobile-workspace-group] small { line-height:20px; margin:0; }
[data-mobile-workspace-group] strong { min-width:0; overflow-wrap:anywhere; font-size:14px; font-weight:500; }
[data-mobile-workspace-group] small { color:var(--dsw-alias-label-tertiary,#727680); font-size:12px; }
[data-mobile-session] { display:flex; align-items:center; gap:12px; width:100%; min-height:78px; padding:16px 0; text-align:left; border:0; border-bottom:1px solid var(--dsw-alias-border-l3,#e8e9ee); background:none; }
[data-mobile-session-copy] { min-width:0; flex:1; }
[data-mobile-session-copy] strong { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:16px; line-height:1.5; font-weight:500; }
[data-mobile-session-copy] small { display:block; color:var(--dsw-alias-label-tertiary,#727680); font-size:12px; margin-top:6px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
[data-mobile-session] time { font-size:11px; color:var(--dsw-alias-label-tertiary,#727680); flex-shrink:0; }
[data-mobile-session]:active { background:#4d6bfe0a; }
[data-mobile-activity] { font-size:11px; color:var(--mobile-accent,#4d6bfe); white-space:nowrap; }
[data-mobile-activity]::before { content:''; display:inline-block; width:5px; height:5px; margin-right:5px; vertical-align:middle; border-radius:50%; background:currentColor; }
[data-mobile-empty] { color:var(--dsw-alias-label-tertiary,#727680); padding:32px 0; text-align:center; font-size:14px; }
[data-mobile-load-more] { display:block; width:100%; min-height:48px; margin:8px 0 16px; border:0; border-radius:14px; background:var(--mobile-soft,var(--dsw-alias-bg-module-platform,#f2f3f6)); color:var(--dsw-alias-label-primary,#181a20); }
[data-mobile-search-dock] { display:flex; flex-shrink:0; align-items:center; gap:10px; padding:12px 16px max(10px,env(safe-area-inset-bottom)); background:var(--dsw-alias-bg-base,white); }
[data-mobile-search] { display:flex; flex:1; min-width:0; align-items:center; gap:8px; min-height:50px; border:1px solid var(--dsw-alias-border-l3,#e8e9ee); border-radius:28px; padding:0 16px; background:var(--dsw-alias-bg-module-platform,#f2f3f6); color:var(--dsw-alias-label-tertiary,#727680); }
[data-mobile-search] svg { flex-shrink:0; }
[data-mobile-search] input { width:100%; min-width:0; border:0; background:none; color:var(--dsw-alias-label-primary,#181a20); font:inherit; font-size:16px; padding:12px 0; }
[data-mobile-search]:focus-within { outline:2px solid #4d6bfe65; outline-offset:2px; }
[data-mobile-scan] { display:grid; place-items:center; width:50px; height:50px; flex-shrink:0; border:1px solid var(--dsw-alias-border-l3,#e8e9ee); background:var(--dsw-alias-bg-module-platform,#f2f3f6); border-radius:50%; }
[data-mobile-search-cancel] { min-height:50px; min-width:44px; color:var(--mobile-accent,#4d6bfe) !important; background:none; border:0; font-size:14px; }
[data-mobile-nav-title] { flex:1; min-width:0; text-align:center; }
[data-mobile-nav-title] strong { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-label-primary,#181a20); font-size:16px; }
html[data-dsh-mobile] [data-mobile-toolbar] { border-bottom:0; padding:0 12px; }
[data-mobile-toolbar] button { color:var(--mobile-accent,#4d6bfe); }
[data-mobile-connection-status] { position:absolute; top:var(--mobile-bar); left:12px; right:12px; display:flex; align-items:center; justify-content:space-between; gap:12px; border-radius:12px; padding:0 12px; font-size:12px; background:var(--dsw-alias-bg-module-platform,#f2f3f6); pointer-events:auto; z-index:1; }
[data-mobile-connection-status] button { border:0; background:none; color:var(--mobile-accent,#4d6bfe); min-height:40px; }
[data-mobile-connection-status] small { color:var(--dsw-alias-label-secondary); line-height:1.5; }
html[data-dsh-mobile]:not([data-mobile-panel-open]):has([data-mobile-connection-status]) { --mobile-bar:96px; }
html[data-dsh-mobile]:not([data-mobile-panel-open]):has([data-mobile-connection-status]) [data-mobile-toolbar] { height:56px; }
html[data-dsh-mobile]:not([data-mobile-panel-open]):has([data-mobile-connection-status]) [data-mobile-connection-status] { top:56px; }
[data-mobile-dialog] [data-mobile-option] { width:100%; display:block; text-align:left; border-radius:0; border-bottom:1px solid var(--dsw-alias-border-l3,#e8e9ee); padding:14px 0; }
/* Preserve the official composer, controls, confirmations and message actions. */
html[data-dsh-mobile] [data-composer-card] { border-radius:20px; box-shadow:none; background:var(--dsw-alias-bg-module-platform,#f2f3f6); }
html[data-dsh-mobile] [data-composer-card] [data-input-scroll] { max-height:min(28dvh,220px); }
html[data-dsh-mobile] [data-composer-card] > div:last-child { flex-wrap:wrap; gap:8px; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div { flex-wrap:wrap; min-width:0; gap:6px; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:last-child { margin-left:auto; }
html[data-dsh-mobile] [data-composer-card] > div:last-child button { min-height:44px; }
html[data-dsh-mobile] [data-slot="conversation.input.model"] { min-width:0; max-width:min(62vw,270px); }
/* Dock the same blank-session composer; the checked hero mark anchors its optional headline. */
html[data-dsh-mobile] [data-slot="main.conversation"] [data-phase="hero"] [data-conversation-scroll] { justify-content:flex-end; }
html[data-dsh-mobile] [data-slot="main.conversation"] [data-phase="hero"] [data-composer-seat] { flex:1; min-height:0; }
html[data-dsh-mobile] [data-phase="hero"] [data-composer-seat] > div:has([data-slot="conversation.hero.brand.mark"]) { flex:1; align-self:stretch; padding-bottom:8px; }
html[data-dsh-mobile] [data-phase="hero"] [data-composer-seat] > div > div:first-child:has([data-slot="conversation.hero.brand.mark"]) { flex:1; min-height:100px; justify-content:center; }
/* rc1 semantic menu anchors, only inside the official composer/hero seats. */
html[data-dsh-mobile] :is([data-composer-seat],[data-slot="conversation.hero.agentPreset"],[data-slot="conversation.hero.workspace"]) [role="menu"]:not([role="menu"] [role="menu"],[data-mobile-coordinator-menu],[data-mobile-picker],[data-mobile-binding-menu]) {
  --dsw-menu-surface-fill:var(--mobile-face); --dsw-menu-backdrop-filter:none;
  position:fixed !important; inset:auto 12px max(12px,env(safe-area-inset-bottom)) !important; width:auto !important; min-width:0; max-width:none; max-height:min(65dvh,520px); overflow-y:auto; border-radius:24px; padding:12px; z-index:1100;
  border:1px solid var(--mobile-edge); background-color:var(--mobile-face); color:var(--dsw-alias-label-primary); box-shadow:var(--mobile-shadow);
}
html[data-dsh-mobile] :is([data-composer-seat],[data-slot="conversation.hero.agentPreset"],[data-slot="conversation.hero.workspace"]) [role="menuitem"] { min-height:48px; }
html[data-dsh-mobile] [data-composer-seat] [data-mobile-coordinator-menu]:not([role="menu"] [role="menu"]) {
  --dsw-menu-surface-fill:var(--mobile-face); --dsw-menu-backdrop-filter:none;
  /* Room's coordinator button is inset 8px inside the host Menu anchor. */
  position:absolute; inset:auto auto calc(100% + 6px); inset-inline-start:8px; z-index:1100;
  display:flex; flex-direction:column; width:min(360px,calc(100vw - 36px)); min-width:0; margin:0;
  max-height:min(40dvh,360px,calc(var(--mobile-height,100dvh) - var(--mobile-composer-height,180px) - var(--mobile-bar,64px) - 18px));
  overflow:hidden; border:1px solid var(--mobile-edge); border-radius:16px;
  padding:8px; background:var(--mobile-face); box-shadow:var(--mobile-shadow);
}
html[data-dsh-mobile] [data-mobile-coordinator-menu] > [role=presentation] { min-height:0; overflow-y:auto; overscroll-behavior:contain; }
html[data-dsh-mobile] [data-mobile-coordinator-menu] > [role=presentation] > [role=presentation]:first-child { position:sticky; top:0; z-index:1; background:var(--mobile-face); box-shadow:0 1px 0 var(--mobile-edge); }
/* Approved mobile visual system. Native SwiftUI owns its safe area; Safari owns its own. */
/* Resolve aliases on body: the official theme presenter publishes its palette there.
   Root aliases resolve before body tokens exist and freeze their light fallbacks. */
html[data-dsh-mobile] body { --mobile-face:var(--dsw-alias-button-floating-fill,#fff); --mobile-soft:var(--dsw-alias-bg-module-platform,#f3f4f6); --mobile-line:var(--dsw-alias-border-l3,#eceef1); --mobile-divider:var(--dsw-alias-border-l3,var(--mobile-edge)); --mobile-accent:var(--dsw-alias-state-business-primary,#4d6bfe); --mobile-shadow:0 6px 24px #1823380b; }
html[data-dsh-mobile] body[data-ds-dark-theme] { --mobile-divider:var(--dsw-alias-border-l4,color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent)); }
html[data-mobile-native-insets] [data-mobile-frame] { padding-bottom:0; }
html[data-mobile-native-insets] [data-mobile-search-dock] { padding-bottom:8px; }
html[data-dsh-mobile] [data-mobile-toolbar] { height:64px; padding:8px 16px; }
html[data-dsh-mobile] { --mobile-bar:64px; }
html[data-dsh-mobile]:not([data-mobile-panel-open]):has([data-mobile-connection-status]) { --mobile-bar:104px; }
html[data-dsh-mobile]:not([data-mobile-panel-open]):has([data-mobile-connection-status]) [data-mobile-toolbar] { height:64px; }
html[data-dsh-mobile]:not([data-mobile-panel-open]):has([data-mobile-connection-status]) [data-mobile-connection-status] { top:64px; }
[data-mobile-toolbar] button { display:grid; place-items:center; width:44px; height:44px; padding:0; border-radius:50%; corner-shape:round; background:var(--mobile-face); box-shadow:var(--mobile-shadow); color:var(--dsw-alias-label-primary,#202226); }
[data-mobile-nav-title] strong { font-weight:500; letter-spacing:0; }
[data-mobile-library] h1 { font-size:26px; font-weight:500; letter-spacing:-.7px; }
[data-mobile-grouping] { border-radius:19px; }
[data-mobile-grouping] button { border-radius:16px; min-height:38px; }
[data-mobile-library-header] { padding:16px 20px; }
[data-mobile-recents] { padding:0 12px 12px; }
[data-mobile-workspace-group] { padding:12px 10px; color:var(--dsw-alias-label-tertiary,#74767c)!important; }
[data-mobile-workspace-group] strong { font-size:13px; font-weight:400; }
[data-mobile-session-group] h2 { padding:0 10px; }
[data-mobile-session] { border:0; border-radius:16px; padding:14px 12px; min-height:68px; }
[data-mobile-session][aria-current=page] { background:var(--mobile-soft); }
[data-mobile-session-copy] strong { font-size:15px; font-weight:400; }
[data-mobile-session-copy] small:empty { display:none; }
[data-mobile-search-dock] { padding:12px 14px max(8px,env(safe-area-inset-bottom)); gap:8px; }
[data-mobile-search] { min-height:50px; background:var(--mobile-face); border:1px solid var(--mobile-line); box-shadow:var(--mobile-shadow); }
[data-mobile-search]:focus-within { outline:none; }
[data-mobile-search] input:focus, html[data-dsh-mobile] [data-composer-card] [contenteditable]:focus { outline:none!important; box-shadow:none!important; }
[data-mobile-search] input::placeholder { color:var(--dsw-alias-label-secondary,#61666b); opacity:1; }
html[data-dsh-mobile] [data-composer-placeholder] { color:var(--dsw-alias-label-secondary,#61666b); }
[data-mobile-search] input, html[data-dsh-mobile] [data-composer-card] [contenteditable] { caret-color:var(--mobile-accent); }
html[data-mobile-input=keyboard] [data-mobile-search]:focus-within, html[data-mobile-input=keyboard] [data-composer-card]:has([contenteditable]:focus) { outline:2px solid var(--mobile-accent); outline-offset:3px; }
[data-mobile-scan], [data-mobile-search-cancel] { display:grid; place-items:center; min-width:50px; width:50px; height:50px; border:1px solid var(--mobile-line); background:var(--mobile-face); box-shadow:var(--mobile-shadow); border-radius:50%; corner-shape:round; color:var(--dsw-alias-label-primary,#202226)!important; }
html[data-dsh-mobile] [data-composer-card] { border-radius:25px; border:1px solid var(--mobile-line); background:var(--mobile-face); box-shadow:var(--mobile-shadow); }
html[data-dsh-mobile] [data-composer-card] > div:last-child { gap:4px; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div { gap:3px; }
html[data-dsh-mobile] [data-composer-card] > div:last-child button { min-height:40px; }
/* rc1's two direct toolbar buttons precede the hidden attachment input.
   Scope narrowly so plugin buttons, permission menus and send retain their own states. */
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:first-child > button:has(~ input[type=file][hidden]) { width:40px; height:40px; min-width:40px; padding:0; background:transparent; border-radius:50%; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:first-child > button:has(~ input[type=file][hidden]):active:not(:disabled) { background:var(--dsw-alias-interactive-bg-active); }
html[data-dsh-mobile] [data-slot="conversation.input.model"] { max-width:min(43vw,210px); }
html[data-dsh-mobile] [data-composer-seat] { padding-bottom:2px; }
/* The compact stats row: the dock (stats pills + context meter) is a flex row directly after the card. */
html[data-dsh-mobile] [data-composer-card] + div { padding:4px 12px 0; gap:10px; font-size:11px; }
html[data-dsh-mobile] [data-composer-card] + div button { min-height:32px; }
/* Follow the real chain fallback -> stack -> HeroShell path, not display:contents wrappers. */
html[data-dsh-mobile] [data-phase=hero] [data-composer-seat] { flex:1 0 auto; }
html[data-dsh-mobile] [data-phase=hero] [data-chain-overlay-fallback="conversation.composer"] > div:has([data-mobile-welcome]) { flex:1; align-self:stretch; padding-bottom:0; width:100%; }
html[data-dsh-mobile] [data-phase=hero] [data-chain-overlay-fallback="conversation.composer"] > div > div:has([data-mobile-welcome]) { flex:1; height:auto; min-height:160px; padding:24px 16px 40px; }
html[data-dsh-mobile] [data-phase=hero] span:has(> [data-slot="conversation.hero.brand.mark"]):has([data-mobile-welcome]) + span { display:none; }
[data-mobile-welcome] { text-align:center; }
[data-mobile-welcome] small { color:var(--mobile-accent); letter-spacing:3px; font-size:13px; }
[data-mobile-welcome] h2 { font-size:25px; font-weight:500; line-height:1.4; margin:16px 0 9px; letter-spacing:-.6px; }
[data-mobile-welcome] p { font-size:13px; line-height:1.6; margin:0; color:var(--dsw-alias-label-tertiary,#74767c); }
html[data-dsh-mobile]:has([data-phase=hero]) [data-mobile-toolbar][data-library=false] [data-mobile-new=true] { display:none; }
html[data-dsh-mobile] [data-phase=hero] div:has(> [data-slot="conversation.hero.workspace"]) { align-self:center; box-sizing:border-box; width:min(calc(var(--dsh-composer-card-max-width) + 2 * var(--dsh-composer-side-clearance)),100%); gap:6px; padding:6px 18px; flex-wrap:wrap; }
html[data-dsh-mobile] [data-phase=hero] div:has(> [data-slot="conversation.hero.workspace"]) > button, html[data-dsh-mobile] [data-slot="conversation.hero.agentPreset"] button[aria-haspopup] { border-radius:18px; min-height:40px; font-size:13px; background:var(--mobile-soft); }
/* Quiet, read-only metadata below the mobile title. */
[data-mobile-subtitle] { display:flex; justify-content:center; align-items:center; gap:5px; margin-top:3px; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary,#61666b); }
[data-mobile-subtitle] > span:first-child { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
[data-mobile-subtitle] > span:last-child:not(:first-child) { flex-shrink:0; max-width:60%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
html[data-dsh-mobile]:has([data-mobile-session-title]) [data-mobile-header-hidden], [data-mobile-hidden-tab], [data-mobile-members-tab] { display:none!important; }
html[data-dsh-mobile]:not(:has([data-mobile-members-tab])) [data-mobile-tools-members] { display:none!important; }
html[data-dsh-mobile] header:has(> [data-mobile-collapsed-tab-row]) { min-block-size:0; padding-block:0; }
html[data-dsh-mobile] [data-mobile-collapsed-tab-row] { block-size:0; min-block-size:0; margin-block:0; overflow:hidden; }
/* Fold only the identified official trigger buttons, not their menus or owners. */
[data-mobile-folded-action] { display:none!important; }
[data-mobile-tools-seat] { display:contents; }
html[data-dsh-mobile] [data-mobile-tools-open] { display:grid; place-items:center; width:44px; height:44px; min-width:44px; padding:0; border:0; border-radius:50%; corner-shape:round; color:var(--dsw-alias-label-primary); background:var(--mobile-soft); }
[data-mobile-tools-dialog] [data-mobile-tools-handle] { width:34px; height:4px; margin:0 auto 12px; touch-action:pan-x; border-radius:4px; background:var(--dsw-alias-label-tertiary); opacity:.5; }
[data-mobile-tools-dialog] header { touch-action:pan-x; display:flex; align-items:center; justify-content:space-between; margin-bottom:12px; }
[data-mobile-tools-dialog] strong { font-size:20px; font-weight:600; }
[data-mobile-tools-dialog] button { font:inherit; color:inherit; cursor:pointer; border:0; background:transparent; -webkit-tap-highlight-color:transparent; }
[data-mobile-tools-dialog] button:disabled { opacity:.45; cursor:default; }
[data-mobile-tools-dialog] header button { width:44px; height:44px; display:grid; place-items:center; border-radius:50%; padding:0; }
[data-mobile-tools-grid] { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
[data-mobile-tools-grid] button { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; min-height:96px; padding:16px; border-radius:18px; background:var(--mobile-soft); font-size:14px; }
[data-mobile-tools-permission] { display:flex; align-items:center; width:100%; gap:10px; margin-top:12px; border-top:1px solid var(--mobile-line)!important; min-height:64px; padding:12px 0; text-align:left; font-size:14px!important; }
[data-mobile-tools-permission] > span { flex-shrink:0; }
[data-mobile-tools-permission] > small { margin-left:auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; color:var(--dsw-alias-label-secondary); }
[data-mobile-tools-dialog] svg { flex:none; }
html[data-mobile-input=pointer] [data-mobile-tools-dialog] button:focus { outline:none; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:last-child > button:has(>svg):not([aria-haspopup]) { width:44px; height:44px; min-width:44px; padding:0; border-radius:50%; corner-shape:round; transform:none; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:last-child > button:has(>svg):not([aria-haspopup]) > svg { width:20px; height:20px; flex:none; }
html[data-dsh-mobile] [data-slot="conversation.input.model"] { max-width:min(56vw,260px); }
/* Keep the send row on one line. */
html[data-dsh-mobile] [data-composer-card] > div:last-child, html[data-dsh-mobile] [data-composer-card] > div:last-child > div:last-child { flex-wrap:nowrap; }
html[data-dsh-mobile] [data-slot="conversation.input.model"] { min-width:0; max-width:min(43vw,210px); flex:1 1 auto; }
/* rc1's model slot uses display:contents. Size its root and restore the label
   after folding the other input controls; unknown renderers keep their markup. */
html[data-dsh-mobile] [data-slot="conversation.input.model"] > div { min-width:0; max-width:min(43vw,210px); }
html[data-dsh-mobile] [data-slot="conversation.input.model"] > div > button[aria-haspopup="menu"]:has(> svg:first-child + span) { max-width:100%; height:44px; }
html[data-dsh-mobile] [data-slot="conversation.input.model"] > div > button[aria-haspopup="menu"] > svg:first-child:has(+ span) { display:none; }
html[data-dsh-mobile] [data-slot="conversation.input.model"] > div > button[aria-haspopup="menu"] > svg:first-child + span { display:block; }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:last-child > span:has(> button[aria-haspopup="dialog"] > svg > circle) { position:static; flex:0 0 auto; }
/* Translucency belongs to surfaces. Foreground colors remain fully opaque. */
html[data-dsh-mobile] body { --mobile-shadow:0 6px 22px color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent); --mobile-glass:color-mix(in srgb,var(--mobile-face) 86%,transparent); --mobile-edge:color-mix(in srgb,var(--dsw-alias-label-primary) 14%,transparent); }
html[data-dsh-mobile] :is([data-mobile-toolbar] button,[data-mobile-scan],[data-mobile-search-cancel],[data-mobile-search],[data-mobile-tools-open],[data-composer-card]) {
  background:var(--mobile-glass); border:1px solid var(--mobile-edge); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent),var(--mobile-shadow);
  -webkit-backdrop-filter:blur(18px) saturate(1.25); backdrop-filter:blur(18px) saturate(1.25);
}
html[data-dsh-mobile] :is([data-mobile-toolbar] button,[data-mobile-scan],[data-mobile-tools-open]):active { background:var(--mobile-soft); transform:scale(.97); }
html[data-dsh-mobile] [data-mobile-icon] { flex-shrink:0; aspect-ratio:1; }
@media (prefers-reduced-transparency: reduce) { html[data-dsh-mobile] body { --mobile-glass:var(--mobile-face); } }
@supports not (backdrop-filter:blur(1px)) { html[data-dsh-mobile] body { --mobile-glass:var(--mobile-face); } }
html[data-dsh-mobile] [data-composer-card] > div:last-child > div:last-child { flex:1 1 0; justify-content:flex-end; }
html[data-dsh-mobile] [data-composer-seat] div:has(> textarea):has(> div > button[aria-label]) { border-radius:25px; background:var(--mobile-glass); border:1px solid var(--mobile-edge); box-shadow:var(--mobile-shadow); -webkit-backdrop-filter:blur(18px); backdrop-filter:blur(18px); }
html[data-dsh-mobile] [data-composer-seat] textarea { font-size:16px; max-height:26dvh; }
html[data-dsh-mobile] [data-composer-seat] div:has(> textarea) > div > button[aria-label] { width:44px; height:44px; min-width:44px; padding:0; border-radius:50%; }
html[data-dsh-mobile] [data-composer-seat]:has([data-mobile-room-queue]) [data-testid="room-queue-strip"] { display:none; }
[data-mobile-room-queue] { padding:4px 16px; }
[data-mobile-queue-pill] { border:1px solid var(--mobile-edge); background:var(--mobile-glass); border-radius:20px; padding:8px 14px; min-height:36px; color:var(--dsw-alias-label-primary); }
[data-mobile-queue-row] { padding:8px 0; border-bottom:1px solid var(--mobile-line); }
[data-mobile-queue-row] p { overflow-wrap:anywhere; white-space:pre-wrap; font-size:14px; }
[data-mobile-queue-row] button { min-height:44px; padding:8px 12px; }
[data-mobile-queue-row] textarea { width:100%; background:var(--mobile-soft); color:var(--dsw-alias-label-primary); border:1px solid var(--mobile-line); border-radius:12px; padding:8px; }
/* Mobile action surfaces retain each plugin's controls and callback semantics. */
[data-mobile-message-menu] { position:fixed; margin:0; width:240px; max-width:calc(100vw - 24px); padding:8px; border-radius:22px; border:1px solid var(--mobile-edge); background:var(--mobile-glass); color:var(--dsw-alias-label-primary); box-shadow:var(--mobile-shadow); -webkit-backdrop-filter:blur(22px); backdrop-filter:blur(22px); }
[data-mobile-message-menu]::backdrop { background:#0002; }
[data-mobile-message-menu] button { display:flex; gap:14px; align-items:center; width:100%; min-height:48px; padding:8px 14px; border:0; border-radius:14px; background:none; color:inherit; font:inherit; text-align:left; }
[data-mobile-message-menu] button:active { background:var(--mobile-soft); }
[data-mobile-message-menu] svg { width:20px; height:20px; flex:none; }
[data-mobile-message-menu] button:disabled { opacity:.45; }
[data-mobile-toolbar]:has([data-mobile-members-open]) [data-mobile-new] { display:none; }
[data-mobile-members-open] { position:relative; }
[data-mobile-members-open] small { position:absolute; bottom:-3px; right:-2px; min-width:16px; border-radius:10px; font-size:10px; background:var(--mobile-soft); color:var(--dsw-alias-label-primary); }
[data-mobile-room-dialog] { text-align:left; line-height:1.5; }
[data-mobile-room-dialog] header button { background:var(--mobile-soft); }
[data-mobile-room-dialog] label { display:block; font-size:13px; margin:16px 0; }
[data-mobile-room-dialog] :is(input,textarea,select) { display:block; width:100%; box-sizing:border-box; border:1px solid var(--mobile-line); border-radius:14px; padding:12px; margin-top:6px; font:inherit; font-size:16px; background:var(--mobile-soft); color:var(--dsw-alias-label-primary); }
[data-mobile-room-dialog] [role=alert] { color:var(--dsw-alias-state-danger-primary,#b73535); font-size:13px; }
[data-mobile-room-hint], [data-mobile-room-dialog] details { font-size:12px; color:var(--dsw-alias-label-secondary); }
[data-mobile-room-dialog] details { overflow-wrap:anywhere; }
[data-mobile-member-row] { display:flex; align-items:center; gap:8px; padding:6px 0; }
[data-mobile-member-chat] { display:flex!important; align-items:center; flex:1; min-width:0; gap:12px; text-align:left; padding:8px 0; }
[data-mobile-member-chat]:disabled { opacity:1!important; }
[data-mobile-member-chat] > span:last-child { min-width:0; }
[data-mobile-member-chat] strong, [data-mobile-member-chat] small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
[data-mobile-member-chat] small { font-size:12px; color:var(--dsw-alias-label-secondary); }
[data-mobile-avatar] { display:grid; place-items:center; width:42px; height:42px; flex:none; border-radius:15px; background:var(--mobile-soft); }
[data-mobile-room-dialog] [data-mobile-room-primary] { display:flex; align-items:center; justify-content:center; gap:8px; width:100%; min-height:46px; margin:18px 0 8px; border-radius:16px; background:var(--mobile-accent); color:var(--dsw-alias-bg-base); }
[data-mobile-room-dialog] :is([data-mobile-room-back],[data-mobile-room-secondary] button,[data-mobile-confirm] button) { min-height:44px; padding:8px 16px; }
[data-mobile-room-secondary] { display:flex; justify-content:space-between; }
html[data-dsh-mobile] [data-queue-dock] { max-width:100%; }
html[data-dsh-mobile] [data-queue-dock] button { min-height:40px; }
html[data-dsh-mobile] [data-slot="conversation.input.dock"] section:has(> button[aria-expanded]) > button { min-height:36px; border-radius:20px; }
html[data-dsh-mobile] [data-slot="conversation.input.dock"] section > ul[aria-label] { position:fixed; inset:auto 12px max(12px,env(safe-area-inset-bottom)); min-width:0; max-width:none; max-height:62dvh; border-radius:24px; padding:12px; z-index:1200; box-shadow:var(--mobile-shadow); }
html[data-dsh-mobile] [data-slot="conversation.input.dock"] section > ul[aria-label] button { min-height:44px; }
@media (prefers-reduced-motion: reduce) { [data-mobile-frame] * { scroll-behavior:auto !important; } }

/* One mobile reading scale; derived from host text size without writing its preference. */
html[data-dsh-mobile] body { --mobile-text:max(17px,var(--dsh-content-font-size,14px)); --mobile-caption:max(14px,var(--dsh-content-font-size-secondary,13px)); }
/* Touch values of the shared panel type tokens (ui-panel-kit reads them with
   desktop fallbacks; this package never imports it). Title and reading follow
   the mobile reading scale, so a larger host text size still wins. */
html[data-dsh-mobile] body { --dsh-panel-text-title:var(--mobile-text); --dsh-panel-text-body:15px; --dsh-panel-text-meta:13px; --dsh-panel-text-reading:var(--mobile-text); --dsh-panel-reading-line-height:1.7; }
html[data-dsh-mobile] :is([data-mobile-library],[data-mobile-dialog],[data-mobile-tools-dialog],[data-mobile-message-menu]) { font-size:var(--mobile-text); line-height:1.55; }
html[data-dsh-mobile] :is([data-mobile-nav-title] strong,[data-mobile-session-copy] strong,[data-mobile-search] input,[data-composer-card] [contenteditable],[data-composer-seat] textarea,[data-mobile-member-chat] strong) { font-size:var(--mobile-text); line-height:1.55; }
html[data-dsh-mobile] :is([data-mobile-workspace-group] strong,[data-mobile-tools-grid] button,[data-mobile-tools-permission],[data-mobile-dialog] h3,[data-mobile-grouping] button) { font-size:16px!important; }
html[data-dsh-mobile] :is([data-mobile-subtitle],[data-mobile-nav-title] small,[data-mobile-session-copy] small,[data-mobile-session] time,[data-mobile-workspace-group] small,[data-mobile-session-group] h2,[data-mobile-activity],[data-mobile-room-hint],[data-mobile-member-chat] small,[data-mobile-tools-permission] small,[data-mobile-dialog] p) { font-size:var(--mobile-caption); line-height:1.5; color:var(--dsw-alias-label-secondary); }
html[data-dsh-mobile] [data-slot="conversation.input.model"] button { font-size:15px; }
html[data-dsh-mobile] [data-conversation-scroll] {
  --dsh-content-font-size:var(--mobile-text); --dsh-content-font-size-secondary:var(--mobile-caption);
  --dsw-font-markdown-base:var(--mobile-text)/1.65 var(--dsw-font-family);
  --dsw-font-markdown-base-font-size:var(--mobile-text); --dsw-font-markdown-base-line-height:1.65;
  --dsw-font-markdown-base-strong:600 var(--mobile-text)/1.65 var(--dsw-font-family);
  --dsw-font-markdown-base-strong-font-size:var(--mobile-text);
  --dsw-font-markdown-base-italic:italic var(--mobile-text)/1.65 var(--dsw-font-family);
  --dsw-font-markdown-base-italic-font-size:var(--mobile-text);
}
/* All Room invite/edit entry points retain the same React form and callbacks. */
html[data-dsh-mobile] [data-mobile-header-hidden]:has([data-mobile-room-form]) { display:contents!important; }
html[data-dsh-mobile] [data-mobile-room-form] [data-member] { border:0; background:var(--mobile-soft); border-radius:18px; padding:14px; }
html[data-dsh-mobile] [data-mobile-room-form] [data-member] p { font-size:14px; margin:6px 0 0; }
html[data-dsh-mobile] [data-mobile-room-form] label { gap:7px; }
html[data-dsh-mobile] [data-mobile-room-form] label > span:first-child { font-size:15px; line-height:1.5; font-weight:500; color:var(--dsw-alias-label-primary); }
html[data-dsh-mobile] [data-mobile-room-form] label > span:last-child:not(:first-child), html[data-dsh-mobile] [data-mobile-room-form] [role=status] { font-size:14px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
html[data-dsh-mobile] [data-mobile-room-form] :is(input,textarea,select) { box-sizing:border-box; min-width:0; min-height:48px; border-radius:14px; padding:11px 12px; font-size:17px; line-height:1.5; background:var(--mobile-soft); border:1px solid var(--mobile-edge); color:var(--dsw-alias-label-primary); }
html[data-dsh-mobile] [data-mobile-room-form] textarea { min-height:94px; resize:vertical; }
html[data-dsh-mobile] [data-mobile-room-form] button { min-height:44px; min-width:44px; font-size:16px; border-radius:14px; }
html[data-dsh-mobile] [data-mobile-room-form] summary { min-height:44px; padding:10px 0; font-size:16px; color:var(--dsw-alias-label-primary); }
/* Harness model controls are expandable summaries, not native selects. Keep the
   advanced-settings disclosure plain while aligning picker faces with form fields. */
html[data-dsh-mobile] [data-mobile-room-form] details > summary[aria-expanded] { display:flex; align-items:center; box-sizing:border-box; width:100%; max-width:none; min-width:0; min-height:48px; gap:12px; padding:11px 12px; border:1px solid var(--mobile-edge); border-radius:14px; background:var(--mobile-soft); font-size:17px; line-height:1.5; color:var(--dsw-alias-label-primary); }
html[data-dsh-mobile] [data-mobile-room-form] details > summary[aria-expanded] > span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
html[data-dsh-mobile] [data-mobile-room-form] details > summary[aria-expanded]::after { flex-shrink:0; margin-inline-start:auto; margin-inline-end:2px; }

html[data-dsh-mobile] [data-mobile-room-form] [role=alert] { font-size:15px; line-height:1.5; }
html[data-dsh-mobile] [data-member] { font-size:16px; }
html[data-dsh-mobile] [data-member] button { min-height:44px; font-size:15px; }
html[data-dsh-mobile] [data-mobile-room-form] [data-member] > div:first-child > span:nth-child(2) > span:first-child { font-size:16px; }
html[data-dsh-mobile] [data-mobile-room-form] [data-member] p { color:var(--dsw-alias-label-secondary); }
html[data-dsh-mobile] [data-mobile-queue-row] p { font-size:var(--mobile-text); }
html[data-dsh-mobile] [data-mobile-members-open] small { font-size:12px; min-width:18px; }

/* One viewport: the transcript alone scrolls; the official seat keeps its identity. */
html[data-dsh-mobile], html[data-dsh-mobile] body, html[data-dsh-mobile] #root { width:100%; height:100%; overflow:hidden; overscroll-behavior:none; }
html[data-dsh-mobile] [data-mobile-frame] { position:fixed; inset:var(--mobile-top,0px) 0 auto; overflow:hidden; }
html[data-dsh-mobile] [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]) { position:relative; min-height:0; height:100%; overflow:hidden; }
html[data-dsh-mobile] [data-slot="main.conversation"] > [data-phase] { min-height:0; overflow:hidden; --dsh-chat-content-width:calc(var(--dsh-conversation-column-width,100vw) - 48px); }
html[data-dsh-mobile] [data-phase=active] [data-conversation-scroll] { box-sizing:border-box; padding-bottom:var(--mobile-composer-height,180px); scroll-padding-bottom:12px; }
html[data-dsh-mobile] [data-phase=active] [data-composer-seat] { position:absolute; bottom:0; left:0; right:0; width:auto; padding-top:8px; padding-bottom:4px; background:var(--dsw-alias-bg-base); }
html[data-dsh-mobile] [data-phase=active] [data-conversation-scroll] > div:has(> [data-slot="conversation.session"]) { flex:1 0 auto; }
html[data-dsh-mobile] [data-phase=hero] [data-conversation-scroll] { overscroll-behavior:contain; }
html[data-dsh-mobile] [data-mobile-frame] { --mobile-pane-width:min(84vw,380px); }
[data-mobile-library-pane] { position:absolute; inset:0 auto 0 0; width:var(--mobile-pane-width,min(84vw,380px)); background:var(--dsw-alias-bg-base); pointer-events:auto; }
[data-mobile-library-pane][hidden] { display:none; }
html[data-dsh-mobile] [data-mobile-frame][data-sidebar-collapsed]:has([data-mobile-library-pane]) > div:has(> [data-slot="sidebar"]) { display:none; }
[data-mobile-library-pane] [data-mobile-library] { inset:var(--mobile-bar,64px) 0 0; }
html[data-mobile-library-open] [data-mobile-connection-status] { right:calc(100% - var(--mobile-pane-width) + 12px); }
[data-mobile-library-toolbar] { height:64px; padding:8px 16px; display:flex; align-items:center; justify-content:space-between; box-sizing:border-box; }
/* A global picker supplies its own title and return action. Release the chat toolbar's space. */
html[data-mobile-workbench-open] [data-mobile-frame] { padding-top:0; }
html[data-mobile-workbench-open] [data-mobile-frame] [data-sidebar-opener] { display:none; }
[data-mobile-library-toolbar] button[data-mobile-workbench] { width:auto; max-width:60%; padding:0 16px; font-size:15px; font-weight:550; border-radius:24px; }
[data-mobile-library-toolbar] button { display:grid; place-items:center; width:44px; height:44px; padding:0; border-radius:50%; border:1px solid var(--mobile-edge); background:var(--mobile-glass); color:var(--dsw-alias-label-primary); box-shadow:var(--mobile-shadow); }
[data-mobile-library-pane] [data-mobile-library-header] { padding:12px 16px; gap:8px; flex-wrap:wrap; }
[data-mobile-library-pane] [data-mobile-library-header] h1 { font-size:26px; }
[data-mobile-library-pane] [data-mobile-recents] { padding:0 12px 12px; }
[data-mobile-library-pane] [data-mobile-session] { padding:12px; }
[data-mobile-library-pane] [data-mobile-session] time { display:none; }
html[data-mobile-library-open] [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]) { transform:translate3d(var(--mobile-pane-width),0,0); border-left:1px solid var(--mobile-divider); border-radius:0 0 0 28px; }
html[data-mobile-library-open] [data-mobile-toolbar] { transform:translate3d(var(--mobile-pane-width),0,0); width:100%; border-left:1px solid var(--mobile-divider); border-radius:28px 0 0 0; }
[data-mobile-peek-close] { position:absolute; inset:0 0 0 var(--mobile-pane-width); pointer-events:auto; background:transparent; border:0; padding:0; cursor:pointer; -webkit-tap-highlight-color:transparent; z-index:30; }
html[data-mobile-library-open] [data-mobile-library-pane] { box-shadow:12px 0 28px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent); }
@media(max-width:767px) and (prefers-reduced-motion:no-preference) {
 html[data-dsh-mobile]:not([data-mobile-gesture]) [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]),
 html[data-dsh-mobile]:not([data-mobile-gesture]) [data-mobile-toolbar] { transition:transform 220ms cubic-bezier(.2,.8,.2,1),border-radius 220ms ease; }
}
[data-mobile-title-line] { display:flex; align-items:center; justify-content:center; min-width:0; }
[data-mobile-title-line] strong { flex:0 1 auto; }
html[data-dsh-mobile] [data-mobile-rename] { display:grid; place-items:center; flex:none; width:28px; min-width:28px; height:32px; min-height:32px; padding:4px; background:none; box-shadow:none; border:0; backdrop-filter:none; }
@media (min-width:960px), (min-width:768px) and (min-height:600px) {
 html[data-dsh-mobile] [data-mobile-frame] { --mobile-pane-width:clamp(272px,32vw,320px); }
 html[data-mobile-library-open] [data-mobile-frame] { padding-left:var(--mobile-pane-width); }
 html[data-dsh-mobile] [data-mobile-toolbar] { left:0; transform:none; width:auto; right:0; border-radius:0; }
 html[data-mobile-library-open] [data-mobile-toolbar] { left:var(--mobile-pane-width); }
 html[data-dsh-mobile] [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]) { left:0; transform:none; border-radius:0; }
 html[data-dsh-mobile]:not([data-mobile-library-open]) [data-mobile-frame] { padding-left:0; }
 html[data-dsh-mobile]:not([data-mobile-library-open]) [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]) { border-left:0; }
 html[data-dsh-mobile] [data-mobile-peek-close] { display:none; }
}

[data-mobile-picker-shade] { position:fixed; inset:0; z-index:1099; }
[data-mobile-picker-chrome] { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:4px 8px 16px; }
[data-mobile-picker-chrome] :is(strong,h2) { margin:0; font-size:20px; font-weight:600; }
html[data-dsh-mobile] [data-mobile-picker-chrome] button { padding:0 6px; border:0; background:none; color:var(--mobile-accent); min-height:44px; font:inherit; font-size:16px; }
html[data-dsh-mobile] [data-mobile-picker-chrome] input { margin:0; width:100%; min-height:46px; box-sizing:border-box; border:1px solid var(--mobile-edge); border-radius:16px; padding:10px 14px; font:inherit; font-size:17px; background:var(--mobile-soft); color:inherit; }
html[data-dsh-mobile] [data-mobile-picker] > [role=presentation] { max-height:none; overflow:visible; }
html[data-dsh-mobile] [data-mobile-picker] [role=menuitem] { min-height:52px; padding:12px; border-radius:14px; font-size:17px; }
html[data-dsh-mobile] [data-mobile-picker] [role=menuitem][hidden] { display:none; }
/* Keep the scrolling list clear of the pinned add action on short screens. */
html[data-dsh-mobile] :is([data-mobile-picker=workspace],[data-mobile-directory]) > [data-mobile-picker-chrome] { flex:none; gap:8px; padding:0 0 8px; }
/* An auto-height iPad sheet needs the list's intrinsic height, even in WebKit. */
html[data-dsh-mobile] [data-mobile-directory] > [data-directory-scroll],
html[data-dsh-mobile] [data-mobile-picker=workspace] > [data-mobile-picker-list] { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; }
html[data-dsh-mobile] [data-mobile-picker=workspace] > [data-mobile-picker-list] > * { flex:none; }
html[data-dsh-mobile] [data-mobile-directory] > footer,
html[data-dsh-mobile] [data-mobile-picker=workspace] > [data-mobile-picker-footer] { flex:none; margin:0; padding:12px 0 0; border:0; }
html[data-dsh-mobile] [data-mobile-picker=workspace] [role=menuitem] { box-sizing:border-box; min-height:52px; padding:12px; line-height:28px; }
html[data-dsh-mobile] [data-mobile-picker=workspace] [data-mobile-picker-footer] [role=menuitem] > span { flex:0 1 auto; color:inherit; }
@media (max-width:767px), (max-height:599px) {
 html[data-dsh-mobile] :is([data-mobile-picker=workspace],[data-mobile-directory]) { height:var(--mobile-modal-limit); }
 html[data-dsh-mobile] [data-mobile-picker=workspace] { display:grid; grid-template-rows:auto minmax(0,1fr) auto; }
 html[data-dsh-mobile] [data-mobile-picker=workspace] > [data-mobile-picker-list] { padding-bottom:8px; scroll-padding-bottom:8px; }
 html[data-dsh-mobile] [data-mobile-picker=workspace] > [data-mobile-picker-list][data-mobile-picker-list-overflow] { -webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent 100%); mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent 100%); }
}

html[data-dsh-mobile] [data-mobile-picker=preset] [role=menuitem] span > span:last-child { font-size:14px; line-height:1.55; color:var(--dsw-alias-label-secondary); }

html[data-mobile-gesture] [data-mobile-library-pane][hidden] { display:block; }
html[data-mobile-gesture] [data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"]), html[data-mobile-gesture] [data-mobile-toolbar] { transform:translate3d(var(--mobile-drag-offset),0,0)!important; width:100%; }
html[data-dsh-mobile] [data-slot="main.conversation"] > [data-phase] header:has([data-conversation-header-corner]) { min-height:0; padding:6px 16px 0; }
html[data-dsh-mobile] [data-mobile-toolbar] [data-mobile-rename] { background:transparent; border:0; border-radius:0; box-shadow:none; -webkit-backdrop-filter:none; backdrop-filter:none; color:var(--dsw-alias-label-secondary); }
html[data-dsh-mobile] [data-mobile-picker=preset] [role=menuitem] > span span:first-child { font-size:17px; font-weight:500; line-height:1.5; }

/* Rename lives above the page, with a keyboard-aware viewport of its own. */
[data-mobile-rename-dialog] h2 { font-size:20px; margin:0 0 20px; }
[data-mobile-rename-dialog] label { font-size:14px; color:var(--dsw-alias-label-secondary); }
[data-mobile-rename-dialog] input { background:var(--mobile-soft); color:var(--dsw-alias-label-primary); border-color:var(--mobile-edge); font-size:17px; margin-top:8px; }
html[data-dsh-mobile] [data-mobile-rename-dialog] input:focus { outline:none; box-shadow:0 0 0 2px color-mix(in srgb,var(--mobile-accent) 24%,transparent); border-color:var(--mobile-accent); }
[data-mobile-rename-dialog] footer { display:flex; justify-content:flex-end; gap:10px; margin-top:24px; }
[data-mobile-rename-dialog] [data-mobile-primary] { background:var(--mobile-accent); color:white; border-radius:22px; padding-inline:22px; }
html[data-dsh-mobile] [data-mobile-picker=preset] [role=menuitem] { border-radius:0; }
html[data-dsh-mobile] [data-mobile-picker=preset] [data-mobile-picker-divider] { border-top:1px solid var(--mobile-edge); margin-top:8px; padding-top:20px; }
html[data-dsh-mobile] [data-mobile-picker=preset] [role=menuitem] > span > span:first-child { max-width:none; }
[data-mobile-directory][open] { display:flex; flex-direction:column; }
[data-mobile-directory] header { display:grid; grid-template-columns:44px minmax(0,1fr) 44px; gap:4px; align-items:center; flex:none; }
[data-mobile-directory] header h2 { margin:0; text-align:center; font-size:var(--dsh-panel-text-title,19px); font-weight:600; }
[data-mobile-directory] header h2:focus { outline:none; }
[data-mobile-directory] button { font:inherit; color:inherit; cursor:pointer; background:transparent; border:0; }
[data-mobile-directory] header > button,
[data-directory-options] > button { display:grid; place-items:center; width:44px; height:44px; padding:0; border-radius:12px; }
[data-directory-options] { position:relative; }
[data-directory-options] > button[aria-expanded=true] { background:var(--mobile-soft); color:var(--mobile-accent); }
[data-directory-popover] {
  position:absolute; inset:calc(100% + 3px) 0 auto auto; z-index:1; width:max-content; min-width:190px; max-width:calc(100vw - 36px);
  padding:3px 8px; border:1px solid var(--mobile-edge); border-radius:14px;
  background:var(--mobile-face,var(--dsw-alias-bg-base)); box-shadow:var(--mobile-shadow);
}
[data-directory-popover] :is(label,button) { display:flex; width:100%; align-items:center; justify-content:space-between; gap:10px; min-height:44px; padding:0 6px; text-align:left; font-size:var(--dsh-panel-text-body,14px); }
[data-directory-popover] > button { border-top:1px solid var(--mobile-line); border-radius:0; }
[data-directory-popover] input[type=checkbox] {
  appearance:none; flex:none; display:grid; align-items:center; width:36px; height:22px; margin:0; padding:2px;
  border:1px solid var(--mobile-edge); border-radius:999px; background:var(--mobile-soft); cursor:pointer;
}
[data-directory-popover] input[type=checkbox]::before { content:''; width:16px; height:16px; border-radius:50%; background:var(--dsw-alias-label-secondary); }
[data-directory-popover] input[type=checkbox]:checked { background:var(--mobile-accent); border-color:var(--mobile-accent); }
[data-directory-popover] input[type=checkbox]:checked::before { justify-self:end; background:var(--dsw-alias-bg-base); }
[data-directory-crumbs] { display:flex; align-items:center; gap:3px; flex:none; min-height:44px; color:var(--dsw-alias-label-secondary); font-size:var(--dsh-panel-text-meta,14px); }
[data-directory-crumbs] :is(button,span) { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding-inline:4px; }
[data-directory-crumbs] button { color:var(--mobile-accent); }
[data-directory-crumbs] span { color:var(--dsw-alias-label-primary); font-weight:600; }
[data-directory-crumbs] svg { flex:none; }
[data-directory-search] { display:flex; align-items:center; gap:8px; flex:none; margin-block:4px; padding:0 10px; border-radius:11px; background:var(--mobile-soft); color:var(--dsw-alias-label-secondary); }
[data-directory-search] svg { flex:none; }
[data-directory-search] input { min-width:0; height:44px; margin:0; padding:0; border:0; background:transparent; color:var(--dsw-alias-label-primary); }
[data-directory-search] input::placeholder { color:var(--dsw-alias-label-secondary); }
[data-directory-manual] { display:flex; align-items:center; gap:5px; flex:none; margin-block:4px; }
[data-directory-manual] input { flex:1; min-width:0; height:44px; margin:0; padding:0 8px; border:1px solid var(--mobile-edge); border-radius:10px; background:var(--mobile-soft); color:inherit; }
[data-directory-manual] button { padding-inline:8px; color:var(--mobile-accent); white-space:nowrap; }
[data-directory-manual] button:last-child { display:grid; place-items:center; color:var(--dsw-alias-label-secondary); }
[data-mobile-directory] [data-directory-row] { box-sizing:border-box; display:flex; gap:10px; align-items:center; width:100%; min-height:52px; padding:8px 12px; text-align:left; border-radius:0; border-bottom:1px solid var(--mobile-line); }
[data-directory-row] > span { flex:1; min-width:0; overflow-wrap:anywhere; }
[data-directory-row] strong { display:block; font-weight:500; }
[data-directory-row] small { display:block; color:var(--dsw-alias-label-secondary); font-size:13px; margin-top:4px; }
[data-directory-row] svg { flex:none; color:var(--dsw-alias-label-secondary); }
html[data-dsh-mobile] [data-mobile-picker=workspace] [data-mobile-picker-footer] [role=menuitem],
[data-mobile-directory] footer > button {
  display:flex; align-items:center; justify-content:center; gap:6px; width:100%; min-height:46px;
  padding:0 14px; border-radius:var(--dsw-radius-md,12px); font-size:var(--dsh-panel-text-body,16px); line-height:22px; font-weight:500;
  background:var(--dsw-alias-button-ghost-active-fill); color:var(--dsw-alias-label-primary);
}
[data-mobile-directory] footer > [data-directory-confirm] {
  background:var(--dsw-alias-button-primary-fill); color:var(--dsw-alias-label-primary-foreground);
}
@media (hover:hover) {
 html[data-dsh-mobile] [data-mobile-picker=workspace] [data-mobile-picker-footer] [role=menuitem]:hover:not(:disabled),
 [data-mobile-directory] footer > [data-directory-browse]:hover:not(:disabled) { background:var(--dsw-alias-button-ghost-active-hover); }
 [data-mobile-directory] footer > [data-directory-confirm]:hover:not(:disabled) { background:var(--dsw-alias-button-primary-hover); }
}
[data-mobile-directory] footer > [data-directory-confirm]:disabled { opacity:1; background:var(--dsw-alias-button-primary-dimmed); color:var(--dsw-alias-label-secondary); }

[data-mobile-message-menu] { -webkit-user-select:none; user-select:none; -webkit-touch-callout:none; }

/* The host owns the dock tree. Reserve chat space only while it is pushing. */
@media (min-width:960px) {
 html[data-mobile-panel-docked] [data-mobile-frame] {
   --mobile-dock:clamp(360px,36vw,560px);
   grid-template-columns:0 minmax(0,1fr) var(--mobile-dock)!important;
 }
 html[data-dsh-mobile][data-mobile-panel-docked] [data-mobile-frame] > [data-rightbar-col] {
   position:relative; inset:auto; width:auto; height:100%; z-index:auto;
 }
 /* The frame already reserves the header above the pushed column. */
 html[data-dsh-mobile][data-mobile-panel-docked][data-mobile-panel-managed] [data-sidebar-right-panel=push] { top:0; }
 html[data-mobile-panel-docked] [data-sidebar-right-panel=push] { width:100%; }
 html[data-mobile-panel-docked] [data-mobile-panel-navigation] {
   left:auto; width:var(--mobile-dock); height:64px; border-left:1px solid var(--mobile-edge);
   background:var(--dsw-alias-bg-base,white);
 }
 html[data-mobile-panel-docked] [data-mobile-panel-navigation] > button { width:44px; }
 html[data-mobile-panel-docked] [data-mobile-panel-navigation] [data-mobile-panel-tab-close] { width:36px; }
 html[data-dsh-mobile][data-mobile-panel-docked] [data-mobile-toolbar] { right:var(--mobile-dock); }
}
@media (min-width:960px) and (max-width:1179px) {
 html[data-mobile-panel-docked] [data-mobile-library-pane] { display:none; }
 html[data-dsh-mobile][data-mobile-panel-docked] [data-mobile-frame] { padding-left:0; }
 html[data-dsh-mobile][data-mobile-panel-docked] [data-mobile-toolbar] { left:0; }
}
@media (max-height:500px) and (orientation:landscape) {
 html[data-dsh-mobile] [data-mobile-frame] { --mobile-bar:48px; padding-inline:env(safe-area-inset-left,0px) env(safe-area-inset-right,0px); }
 html[data-dsh-mobile] [data-mobile-frame] [data-mobile-toolbar] { height:48px; padding:2px max(12px,env(safe-area-inset-right)) 2px max(12px,env(safe-area-inset-left)); }
}

/* Optional sidebar navigation: content stays in its official dock hosts. */
[data-mobile-header-actions] { display:flex; flex:none; gap:4px; }
html[data-dsh-mobile] [data-mobile-toolbar] [data-mobile-header-actions] button { box-shadow:none; background:transparent; }
/* Panel chrome has its own compact metric; a chat connection banner must not
   stretch the tabs. Tabs are flat labels; the active one carries an accent
   underline spanning its label and its close button. */
html[data-dsh-mobile] { --mobile-panel-bar:52px; --mobile-panel-offset:52px; }
html[data-dsh-mobile][data-mobile-panel-open] [data-mobile-connection-status] { display:none; }
[data-mobile-connection-status], [data-mobile-panel-recovery] { -webkit-user-select:none; user-select:none; }
[data-mobile-panel-navigation] [data-mobile-panel-recovery] button { width:auto; font:inherit; font-size:12px; color:var(--mobile-accent); white-space:nowrap; padding:0 5px; }
[data-mobile-panel-recovery] { flex:none; }
[data-mobile-panel-navigation] { position:absolute; inset:0 0 auto; height:var(--mobile-panel-bar,52px); display:flex; align-items:center; gap:4px; padding:0 6px; box-sizing:border-box; background:var(--dsw-alias-bg-layer-1,var(--mobile-soft)); color:var(--dsw-alias-label-primary); box-shadow:inset 0 -1px var(--dsw-alias-border-l2); pointer-events:auto; }
[data-mobile-panel-navigation] button { display:grid; place-items:center; flex:none; width:40px; height:44px; padding:0; border:0; border-radius:10px; background:transparent; color:inherit; cursor:pointer; }
[data-mobile-panel-navigation] > button { color:var(--dsw-alias-label-secondary); }
[data-mobile-panel-navigation] button:disabled { opacity:.35; }
[data-mobile-panel-navigation] button:focus-visible { outline:2px solid var(--mobile-accent); outline-offset:-3px; }
[data-mobile-panel-tabs] { display:flex; align-self:stretch; align-items:stretch; flex:1; min-width:0; gap:2px; overflow-x:auto; overscroll-behavior-x:contain; scrollbar-width:none; touch-action:pan-x; }
[data-mobile-panel-tabs]::-webkit-scrollbar { display:none; }
[data-mobile-panel-tabs], [data-mobile-panel-tabs] [role=tab], [data-mobile-panel-tabs] [role=tab] span { -webkit-user-select:none; user-select:none; -webkit-touch-callout:none; }
[data-mobile-panel-tab] { position:relative; display:flex; flex:none; align-items:center; max-width:220px; color:var(--dsw-alias-label-secondary); }
[data-mobile-panel-tab][data-active=true] { color:var(--dsw-alias-label-primary); }
[data-mobile-panel-tab][data-active=true]::after { content:""; position:absolute; left:12px; right:5px; bottom:0; height:2.5px; border-radius:2px; background:var(--mobile-accent); pointer-events:none; }
[data-mobile-panel-navigation] [role=tab] { flex:0 1 auto; min-width:0; width:auto; height:100%; padding:0 12px; font:inherit; font-size:15px; line-height:20px; border-radius:8px; }
[data-mobile-panel-navigation] [role=tab] span { display:block; max-width:160px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
[data-mobile-panel-navigation] [role=tab][aria-selected=true] { font-weight:600; padding-right:0; }
[data-mobile-panel-navigation] [data-mobile-panel-tab-close] { width:24px; height:100%; border-radius:8px; color:var(--dsw-alias-label-tertiary); }
@media (hover:hover) { [data-mobile-panel-navigation] button:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); } }
[data-mobile-panel-error] { position:absolute; inset:100% 8px auto; padding:6px 10px; font-size:13px; background:var(--mobile-face); border:1px solid var(--mobile-edge); border-radius:8px; }
html[data-mobile-panel-open] [data-mobile-toolbar] { visibility:hidden; }
html[data-dsh-mobile][data-mobile-panel-open] [data-mobile-library-pane] { display:none; }
html[data-dsh-mobile][data-mobile-panel-open] [data-mobile-frame] { padding-left:0; }
html[data-dsh-mobile][data-mobile-panel-open] [data-mobile-frame] > [data-shell-overlay] { z-index:65; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] { top:var(--mobile-panel-offset,52px); width:100%!important; max-width:none!important; bottom:0; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-strip],
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-divider],
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-float-grip],
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-float-resize] { display:none!important; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-split] { grid-template-columns:minmax(0,1fr)!important; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-host] { grid-column:1!important; grid-row:1!important; min-width:0; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-host=float] { width:100%; height:100%; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-host]:not(:has([data-dockkit-pane-active],[data-dockkit-float-active])) { display:none!important; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-float] { position:relative!important; inset:0!important; width:100%!important; height:100%!important; min-width:0; border-radius:0; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel]:not([data-sidebar-right-open]) [data-dockkit-host=float] { visibility:hidden; pointer-events:none; }
html[data-dsh-mobile][data-mobile-panel-managed] [data-sidebar-right-panel] [data-dockkit-content] { border-radius:0; min-width:0; }
/* Fullscreen may be drawn from a collapsed, zero-width frame track. Anchor to
   the whole frame rather than its third grid area; saved desktop tracks stay intact. */
html[data-dsh-mobile][data-mobile-panel-open] [data-mobile-frame] > [data-rightbar-col] {
  position:absolute; inset:0; grid-area:auto; z-index:24; width:100%; min-width:0;
  background:var(--dsw-alias-bg-base,white);
}
/* Keep the host affordance as fallback whenever the mobile entry is unavailable. */
html[data-dsh-mobile]:has([data-mobile-toolbar] [data-mobile-panel-entry]) [data-sidebar-right-expand] { display:none; }
/* Only the session's own context: bindings, worktree, and the direct request inspector. */
html[data-dsh-mobile] [data-mobile-session-context] { display:flex; align-items:center; gap:8px; box-sizing:border-box; min-height:48px; padding:4px 16px 10px; }
html[data-dsh-mobile] [data-mobile-session-context] > div,
html[data-dsh-mobile] [data-mobile-session-context] :is([data-slot="conversation.session.header.actions"],[data-slot="conversation.session.header.utilities"]),
html[data-dsh-mobile] [data-mobile-session-context] :is([data-slot="conversation.session.header.actions"],[data-slot="conversation.session.header.utilities"]) > span:not([data-mobile-worktree-status]),
html[data-dsh-mobile] [data-mobile-session-context] span:has(> [data-bound], > [data-mobile-request-details]) { display:contents; }
html[data-dsh-mobile] [data-mobile-session-context] [data-bound] {
  display:inline-flex; align-items:center; gap:8px; flex:1 1 0px; min-width:0; max-width:none; height:36px; padding:0 12px;
  border:0; border-radius:12px; background:var(--mobile-soft); color:var(--dsw-alias-label-secondary); font-size:13px; line-height:20px; font-weight:500;
}
html[data-dsh-mobile] [data-mobile-session-context] [data-bound="false"] { color:var(--dsw-alias-label-tertiary); font-weight:400; }
html[data-dsh-mobile] [data-mobile-session-context] [data-bound] > span:first-child { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
html[data-dsh-mobile] [data-mobile-session-context] [data-bound] > svg:last-child { flex:none; margin-left:auto; }
html[data-dsh-mobile] [data-mobile-session-context] [data-mobile-worktree-status] { flex:0 1 auto; min-width:0; height:36px; }
html[data-dsh-mobile] [data-mobile-session-context] [data-mobile-worktree-status] > button { position:relative; min-width:0; max-width:100%; }
html[data-dsh-mobile] [data-mobile-session-context] [data-mobile-worktree-status] > button::before { content:''; position:absolute; inset:-5px 0; }
html[data-dsh-mobile] [data-mobile-session-context] [data-mobile-worktree-status] > button > span:first-of-type { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
html[data-dsh-mobile] [data-mobile-session-context] [data-mobile-worktree-status] > button > span:last-child:not(:first-child) { flex:none; }
html[data-dsh-mobile] [data-mobile-request-details] { position:relative; display:grid; place-items:center; flex:0 0 36px; width:36px; height:36px; min-width:36px; min-height:36px; margin-left:auto; padding:0; border:0; border-radius:11px; background:transparent; color:var(--dsw-alias-label-secondary); }
html[data-dsh-mobile] [data-mobile-request-details]::before { content:''; position:absolute; inset:-4px; }
html[data-dsh-mobile] [data-mobile-request-details] svg { width:19px; height:19px; }
/* Modal geometry belongs to the mobile viewport. Menus still own choices,
   dismissal and focus, and the host Modal still owns its interactive mask. */
html[data-dsh-mobile] {
  --mobile-modal-start:auto;
  --mobile-modal-width:100vw;
  --mobile-modal-limit:min(75dvh,calc(var(--mobile-height,100dvh) - 12px));
  --mobile-modal-bottom:max(16px,env(safe-area-inset-bottom,0px));
  --mobile-modal-radius:24px 24px 0 0;
  --mobile-modal-mask:#0005;
}
html[data-dsh-mobile][data-mobile-native-insets] { --mobile-modal-bottom:16px; }
@media (min-width:768px) and (min-height:600px) {
  html[data-dsh-mobile] {
    --mobile-modal-start:var(--mobile-top,0px);
    --mobile-modal-width:calc(100vw - 32px);
    --mobile-modal-limit:min(720px,calc(var(--mobile-height,100dvh) - 40px));
    --mobile-modal-bottom:18px;
    --mobile-modal-radius:24px;
  }
  html[data-dsh-mobile] [data-mobile-tools-handle] { display:none; }
  html[data-dsh-mobile] :is([data-mobile-dialog],[data-mobile-tools-dialog],[data-mobile-remote],[data-mobile-room-form],[data-mobile-picker],[data-mobile-binding-menu]) { height:fit-content; }
}

html[data-dsh-mobile] :is([data-mobile-dialog],[data-mobile-tools-dialog],[data-mobile-remote],[data-mobile-room-form],[data-mobile-picker],[data-mobile-binding-menu]) {
  /* WebKit positions body-portaled menus against the untransformed anchor.
     Center the actual box with auto margins, or pin its bottom on phones. */
  --mobile-modal-end:calc(100% - var(--mobile-top,0px) - var(--mobile-height,100dvh) - var(--mobile-sheet-drag,0px));
  position:fixed!important; inset:var(--mobile-modal-start) 0 var(--mobile-modal-end)!important;
  transform:none!important;
  width:min(var(--mobile-modal-width),var(--mobile-modal-max-width,560px))!important;
  max-width:100%; min-width:0; max-height:var(--mobile-modal-limit)!important;
  margin:auto; padding:16px 18px var(--mobile-modal-bottom); box-sizing:border-box;
  background:var(--mobile-face); color:var(--dsw-alias-label-primary); border:1px solid var(--mobile-edge);
  border-radius:var(--mobile-modal-radius); box-shadow:var(--mobile-shadow);
  overflow:auto; overscroll-behavior:contain;
}
html[data-dsh-mobile] [data-mobile-rename-dialog] { --mobile-modal-max-width:360px; }
/* Keep the host settings section's own buttons, including its approval controls. */
[data-mobile-remote] > header { position:sticky; top:-16px; background:var(--mobile-face); z-index:1; display:flex; justify-content:flex-end; }
[data-mobile-remote] > header > button { border:0; min-height:44px; background:transparent; font:inherit; color:var(--mobile-accent); }
html[data-dsh-mobile] :is([data-mobile-dialog],[data-mobile-tools-dialog],[data-mobile-remote])::backdrop,
html[data-dsh-mobile] [data-mobile-room-overlay] > [aria-hidden=true]::after,
[data-mobile-picker-shade] { background:var(--mobile-modal-mask); backdrop-filter:blur(3px); }
html[data-dsh-mobile] [data-mobile-room-overlay] > [aria-hidden=true] { backdrop-filter:blur(3px); }
html[data-dsh-mobile] [data-mobile-room-overlay]:not([data-mobile-room-owner]) { position:fixed; inset:0; z-index:1100; background:var(--mobile-modal-mask); backdrop-filter:blur(3px); }
html[data-dsh-mobile] [data-mobile-room-owner] > [data-mobile-room-form] { padding:0; overflow:hidden; }
html[data-dsh-mobile] [data-mobile-room-form] > [data-room-dialog] {
  padding:16px 18px var(--mobile-modal-bottom);
}
html[data-dsh-mobile] [data-mobile-room-form] [data-room-dialog-footer] {
  position:sticky; bottom:calc(0px - var(--mobile-modal-bottom));
  background:var(--mobile-face); padding:10px 0 var(--mobile-modal-bottom);
  margin-bottom:calc(0px - var(--mobile-modal-bottom));
}
html[data-dsh-mobile] :is([data-mobile-picker=workspace],[data-mobile-directory]) { overflow:hidden; }
html[data-dsh-mobile] :is([data-mobile-picker],[data-mobile-binding-menu]) { position-anchor:none!important; position-try-fallbacks:none; z-index:1100; }
html[data-dsh-mobile] [data-mobile-binding-menu]:not([role="menu"] [role="menu"]) {
  --dsw-menu-surface-fill:var(--mobile-face); --dsw-menu-backdrop-filter:none;
  display:flex; flex-direction:column; overflow:hidden;
  box-shadow:0 0 0 100vmax var(--mobile-modal-mask),var(--mobile-shadow);
}
html[data-dsh-mobile] [data-mobile-binding-menu] > [role=presentation] { min-height:0; overflow-y:auto; overscroll-behavior:contain; }
html[data-dsh-mobile] [data-mobile-binding-menu] > [role=presentation] > [role=presentation]:first-child { position:sticky; top:0; z-index:1; padding:4px 8px 12px; background:var(--mobile-face); color:var(--dsw-alias-label-primary,#3e434d); font-size:17px; font-weight:600; line-height:24px; }
html[data-dsh-mobile] [data-mobile-binding-menu] [role=menuitem] { min-height:46px; border-radius:12px; }
`
