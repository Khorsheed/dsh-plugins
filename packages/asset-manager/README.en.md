# @khorsheed/dsh-asset-manager

English | [中文](README.md)

**Manage long-term assets from screenshots.** Upload bank, wealth-management, foreign-currency, or brokerage screenshots. Your agent organizes accounts, cash, and optional holdings into a reviewable draft; only your confirmation creates a snapshot. Successive snapshots reveal long-term changes, sliced by asset class, currency, market, and liquidity.

Discuss purpose, horizon, drawdown tolerance, and future currency needs in the conversation. Only goals you explicitly state or adopt become monitoring targets. Product documents, market data, and benchmarks can be researched on demand.

## Install

Install the suite to get the ledger, sidebar, and asset-management mode together:

```
@khorsheed/dsh-asset-suite
```

Create a new session in **Asset Management**. Opening a draft automatically queries public FX and available stock quotes. Each included account or holding starts as a compact row; **Edit** reveals amounts, currencies, prices, FX rates, and destination asset records. Items needing correction open automatically with a specific reason; optional institution and classification reviews stay collapsed. Unchecked items stay out of the default list and remain available under **Excluded**. Institutions and classes are preselected; class suggestions can be accepted as-is, while missing institutions are filled at the account level and sorted with other required checks first. Amounts, currencies, FX, valuation basis, and instrument details need focused review. Edits save on blur or Enter, and totals update immediately. Saving is blocked while required valuation is missing. Recognition alone never changes the confirmed ledger, and no asset is invented from account total minus parsed holdings.

## What you get

- Multi-image imports retain earlier sources when you supplement them. Drafts do not load thumbnails by default; **View screenshots** opens the evidence on demand. Each holding can have its own source selection, editable in the dialog; otherwise it inherits the account's images. Accounts can retain multi-page evidence or narrow their own source selection.
- Live agent activity in the sidebar does not block further uploads. Draft totals and inclusion state update immediately, and only items needing attention stand out.
- Start with amounts and percentages by class, then expand a subtotal to inspect its assets. Switch to currency or institution views; mixed accounts split holdings and cash, while subtotal labels remain reconciliation evidence rather than additional holdings. Institution groups expand each account into its actual holdings. Parent accounts and their children use a nested details view, keeping ordinary child rows collapsed until needed without duplicating amounts.
- Edit confirmed account names, institutions, amounts, currencies, classes, and holdings directly. Imports, edits, undo, removal, and plan adoption share one operation history; original snapshots remain intact. First imports show each new account with its amount, while later edits retain field-level before and after values.
- Confirming a draft returns to the current asset overview. Open a snapshot from operation history when you need to review its evidence. Accounts show totals, holdings, and collapsed reconciliation details; a subtotal displays its component rows only when their amounts reconcile, and **View current assets** returns to the live ledger.
- Match new screenshots to existing asset records by account hint, institution, name, and currency. Ambiguous matches require an explicit choice instead of creating duplicates. **New asset record** is a plugin-local record, not a new bank or brokerage account; a screenshot's account number is a future matching hint, never the plugin's internal id.
- The draft starts with a compact included-assets view. Select **Included** to expand every holding; row editors adjust currencies, institutions, classes, and the destination asset record. Child holdings refer to the institution in the summary above, where it is edited once. Suggested and custom institutions are searchable, and changes persist when you reopen the draft. **Excluded** contains only real assets. Screenshot groups and subtotals stay collapsed under their account's **Reconciliation details**, marked **Reconciliation only**; standalone summary accounts appear last.
- Add instrument codes, exchanges, and quantities for stocks and ETFs; HK symbols can use `0700.HK` or `HKEX:00700`. Without a key, daily bars come from Eastmoney then Yahoo; Alpha Vantage is used when configured. Supported HK, US, and A-share symbols are queried generically, intraday prices are not presented as daily closes, and failures retain previous quotes or screenshot amounts.
- **Get FX and convert** or **Update valuation** uses public reference FX directly from the host **without an API key or model call**. Totals, allocation, and account details keep the same market and FX data after returning to Assets, with unconverted items listed in their native currencies.
- Manual valuation by default; opt into daily after-close updates in quote settings without creating conversations or automatic trades.
- Draft valuation is automatic, with no preview/apply step. Expand an asset to see its price or FX rate, date, and source; manual corrections survive refreshes. Account totals follow stock prices only when cash and original holdings fully reconcile. Unmatched totals remain flagged instead of creating residual assets. A screenshot's explicit CNY account total stays intact while mixed-currency holdings retain their own amounts and show any conversion difference; neither raw currencies nor the account total and its holdings are added together.
- Configure Alpha Vantage in the sidebar: official application guidance, paste-and-verify, replacement, and removal. Secrets go only to the host credential service, never into the ledger or model context.
- Evidence-backed class proposals with confidence, sources, and risk ratings.
- External contributions separated from internal transfers and investment returns. Complete histories support portfolio TWR, personal XIRR, drawdown, and category contribution; insufficient data is reported instead of fabricated annual returns.
- **Goals & performance** starts from confirmed goals, showing the overall gap plus each category's target return, actual TWR, and weighted contribution. Allocation drift stays collapsed and links back to the corresponding assets.
- Goal, gap, category, and allocation buttons only prefill the existing conversation draft. Discussions progress one key question at a time instead of producing a full plan at once; goals are saved only after your explicit confirmation, without persistent candidate-plan cards.
- Duplicate-image and stale-snapshot protection. Undo restores one edit instead of reverting an entire import to draft.

## Known limits

- Image recognition uses the configured model provider; it is not local-only OCR.
- Unconverted foreign balances are not forced into CNY totals without reliable FX data.
- Annualized returns require continuous valuations, complete external cashflows, and same-date FX. Category returns remain approximate when cashflows are not allocated by class; insufficient history is shown as a data gap rather than a long-term annual rate.
- Look-through classification is recorded only when evidence exists; unknowns stay unknown.
- Daily stock bars depend on Eastmoney, Yahoo, or Alpha Vantage coverage and availability. Provider and regional limits apply; failed queries retain previous quotes or screenshot amounts, and real-time coverage is not promised.
- No brokerage sync, automatic trading, or return promises.

## Compatibility

Requires DSH 0.1.7-rc.1 or newer; verified on 0.2.3-alpha.4. Missing storage or attachment capabilities degrade explicitly without preventing host startup. If session activity is unavailable, only the activity indicator is hidden; asset tracking remains available. Existing ledgers load without migration, with edit events appended incrementally. Stock credentials resolve through the host reference `ASSET_MANAGER_ALPHA_VANTAGE_API_KEY`, with paste-and-verify and removal in the sidebar plus a same-named environment fallback. Screenshots and FX conversion still work without it. Daily automatic valuation is off by default.

## Changelog

Initial development release.
