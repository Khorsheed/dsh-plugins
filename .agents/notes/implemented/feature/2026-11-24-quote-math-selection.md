# Agent Note: quote math selection and rendering

Status: implemented

English | [中文](2026-11-24-quote-math-selection.zh.md)

## Problem

A rendered formula quoted through `selection.toString()` became a vertical sequence of MathML tokens rather than a formula. Library formulas already contain their complete TeX source in standard annotations, so a library-specific source API would duplicate information. The quote preview and sent card also rendered plain strings: merely recovering TeX would stop the token fragmentation but expose delimiters instead of restoring typeset math.

## Decision

- **Selection serialization is generic.** The quote plugin clones the selected range, expands endpoints inside a formula to the whole KaTeX/MathML element, replaces formulas carrying `annotation[encoding="application/x-tex"]` with `$…$` or `$$…$$`, and serializes the clone through `innerText`. The live selection and source DOM remain unchanged. Content without a TeX annotation retains the original `selection.toString()` behavior.
- **The quote wire remains text.** Composer chips, side-chat refs, contributed actions, and Copy consume the same selected-text snapshot with delimited TeX. No reference payload or persisted format changes, and no MathML or HTML enters the model-facing quote.
- **Preview and sent cards render only math.** `QuoteMathText` recognizes `$…$`, `$$…$$`, `\(...\)`, and `\[...\]`, renders those segments through KaTeX MathML, and preserves every other character and line break. The sent card retains valid inline DOM.
- **No content source is named.** The implementation uses only standard KaTeX/MathML vocabulary. Library needs no `data-tex` attribute, quote-specific API, dependency, or branch.

## Alternatives considered

- **A library-specific adapter.** Rejected: library already emits complete standard annotations, and a source-specific branch would have to be repeated for chat, previews, and other renderers.
- **Fixing only Copy.** Rejected: quoting, side-chat refs, and contributed actions share the selection snapshot, so a clipboard-only handler would leave the reported path broken.
- **The official `MarkdownText` component for both cards.** Rejected: it interprets all GFM rather than only math, and its block-level `div` cannot sit inside the sent card's inline UserText container. A math-only renderer preserves the quote's existing text semantics.
- **Carrying rendered MathML through the quote reference.** Rejected: it would enlarge and complicate the wire payload while the existing TeX source already serves the model, clipboard, and renderer.

## Consequences

- The quote package directly depends on KaTeX and bundles its math-only renderer; it does not import library code or create a cross-plugin runtime edge.
- Selecting part of a formula deliberately quotes the whole formula. Tables, code blocks, and formulas without standard TeX annotations remain plain-text selections.
- The original [quote-anything selection decision](2026-09-16-quote-anything-m1.md) remains in force for lifecycle, fallback, and routing; this decision replaces only its plain-text-only projection.

## Testing

- Selection specs cover full KaTeX output, MathML-only output, standalone MathML, inline and display delimiters, partial-formula expansion, live-selection/DOM preservation, and the no-annotation fallback.
- Renderer, preview, and sent-card specs cover inline and display formulas, preserved prose and line breaks, currency and escaped dollars, and valid inline card DOM.
