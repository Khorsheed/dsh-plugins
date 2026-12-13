# @khorsheed/dsh-quote

English | [中文](README.md)

See a line you want to ask about? Select it and quote it into the composer in one click.

To follow up on a passage from an assistant reply or a file preview, you used to copy it, switch back to the composer, paste, and then write "about what you said above…". Selecting any of them opens our vertical menu: “Quote to current chat” carries the source into your draft, and Copy takes the text directly. With the official Side conversation plugin also installed, “Quote to side conversation” carries our quotation format into the official child Session. Nothing is sent for you.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/quote-1.png" width="560" alt="the quote action menu floating beside a selection in an assistant reply">

## What it does

- **Select and quote**: in assistant replies, file previews and reader articles, selecting text brings up the menu; selecting inside the composer leaves you alone.
- **Clear sources**: assistant replies, files and articles all use our reference tag and attribution; a file or article quote carries its own name or title, so the agent knows which passage you mean.
- **Your half-written message stays intact**: if the composer already has text, the quote goes after it as a new paragraph, never over it; the quote ends with a line break, so whatever you type next is your question.
- **Check or remove what you quoted**: in the composer the quote is a small tag — click it to see the full text, then “Delete quote” to remove the whole tag without touching anything else you wrote.
- **Easy to spot once sent**: in the sent message the quote shows as a card with its source, with math still typeset.
- **Or just copy**: "Copy" takes the text to the clipboard, including complete LaTeX for formulas.
- **Other plugins add their own options**: with the canvas installed the menu gains "Save as canvas card"; with the reader installed, articles gain "Take a note".

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/quote-2.png" width="560" alt="the same quote menu floating over a selection in the file preview panel">

## Install

In DSH, open Plugins → Add plugin, enter the package name below and click Install:

```
@khorsheed/dsh-basic
```

Quote comes with Basic Essentials. Once installed, open any session and select some text to try it. For “select a message → Side conversation”, also install the official experimental `@deepseek-ai/dsh-client-ui-sidechat`; the official plugin owns the side conversation and its history, while this package keeps the selection menu and quotation format.

## Known limitations

- Math stays typeset; tables and code blocks become ordinary text, and a quote does not link back to its original spot.
- The quote tag in the composer is one block — you can't edit it letter by letter; Backspace removes it whole.
- Scrolling or zooming closes the menu; just select again.

## Compatibility

Requires DSH 0.1.5-rc.1 or later; verified on 0.3.0-alpha.1.

## For developers

- How the selection menu works, the interface other plugins use to add menu options (`ctx.quoteActions`), and how it degrades per host version: see the [full reference](https://github.com/Khorsheed/dsh-plugins/blob/main/packages/quote/docs/reference.en.md).
- You can also install it alone: enter `@khorsheed/dsh-quote` in Add plugin, or run `dsh plugin --profile web add @khorsheed/dsh-quote`, then restart. It stores no data, so uninstalling leaves nothing behind.
- Part of [dsh-plugins](https://github.com/Khorsheed/dsh-plugins) — file issues and contributions there; changes are in [CHANGELOG.md](CHANGELOG.md).
