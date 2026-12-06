# @khorsheed/dsh-asset-suite

English | [中文](README.md)

**Asset-management mode in one install.** Update long-term asset records from screenshots, inspect asset class, currency, market, and liquidity in the sidebar, and discuss goals, allocation, and returns with your agent. Product documents, market data, and benchmarks are researched only when needed.

## Install

In **DSH → Plugins → Add plugin**, paste:

```
@khorsheed/dsh-asset-suite
```

Restart DSH, create a session, and choose **Asset Management**.

## Use it

1. Choose **Update assets** in the sidebar, or attach screenshots directly in the conversation.
2. The agent recognizes accounts, cash, positions, currencies, and dates into a draft.
3. Review uncertain amounts, units, and classifications before confirming.
4. Follow long-term snapshots and adopt your own allocation targets.

Only you can confirm an import. A model-proposed allocation becomes a monitoring target only after you adopt it.

## Known limits

Recognition uses the configured model provider. The plugin does not sync brokerage accounts, execute trades, or overwrite snapshots with live market data. Foreign balances are not forced into CNY totals without reliable FX data.

## Compatibility

Requires DSH 0.2.3-alpha.4 or newer; verified on 0.2.3-alpha.4. The suite includes `@khorsheed/dsh-asset-manager` and can be removed as one mode.

## Changelog

Initial development release.
