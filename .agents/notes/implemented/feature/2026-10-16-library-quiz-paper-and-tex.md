# Agent Note: Library — the quiz is one paper on a scroll, and math renders as TeX

Status: implemented

## Problem

The chapter quiz paged one question at a time (「章节考 1/6」 + 下一题), which hid the paper's shape and made review awkward — the learner asked for the whole paper on one scroll. And coach-authored math arrived as plain text (`√(3-x) / (x+2)`), where the radical's vinculum can't extend — ambiguous typography for a math course.

## Decision

- **Paper mode** (`QuizView`): every question renders in one scroll, numbered, each judged on the spot as before; drafts are per-question (were a single shared draft tied to paging); the header shows `章节考 已答/总数` with the progress bar counting answered; 交卷 sits at the bottom, disabled until every question is answered or voided (「还差 N 题」) — the all-answered gate the pager enforced implicitly is now explicit.
- **TeX rendering** (`client/math.tsx`, `math.ts`): `$…$` / `$$…$$` / `\(…\)` / `\[…\]` segments render via bundled `katex` with `output: 'mathml'` — browser-native MathML, so no KaTeX fonts or CSS ship in the bundle. `MathText` runs over quiz prompts, options, explanations, the wrong-answer line, and the 错题区 answer; the notes tab's inline renderer gains TeX spans beside bold / code. The `questions` and `text` (notes) tool parameters tell the coach that LaTeX renders.

## Alternatives considered

- **Left/right paging with a question navigator**: rejected — in a narrow sidebar the scrollable paper is both simpler and closer to the mental model of a 试卷.
- **KaTeX's HTML output**: rejected — it needs the KaTeX fonts/CSS shipped and resolved; MathML output is self-contained (Chromium/WebKit render MathML Core natively).
- **The host's `MarkdownText` from dsh-client-ui-primitives**: rejected — it is not resolvable standalone (drags clsx / katex transitively through the host's tree); bundling katex keeps the plugin self-installable.

## Consequences

- The client bundle grows by the KaTeX parser (~+300 KB min); MathML output needs no font assets.
- The coach can now write real math in quizzes and 讲义; plain-Unicode math still renders as before.

## Testing

`tool.spec.ts` / `store.spec.ts` unchanged for behavior (the paper mode is client-side; TeX rendering is presentational). Full suite + `check:panels` green.

## Follow-up (2026-11-01): what holds 交卷 back, and editing an open answer

The user typed an answer without pressing 提交, saw 「还差 1 题」 at the bottom, and could not tell which question it meant. They also asked whether a submitted answer can still be changed.

- **交卷 stays clickable, and the reminder comes on demand**: the button always reads 交卷; the header's 「章节考 已答/总数」 already counts progress. Pressed with questions unsubmitted, it does not hand in. It scrolls the first unsubmitted card to the middle and focuses its answer box. It also turns every unsubmitted question's number amber on the paper, and shows one line under the button: 「还有 N 题没提交：3 9 …」. That line lists at most 6 numbers, each a jump. When some of them have text in the box, it adds 「其中 9 写了，没点「提交」」. The marks and the line clear once everything is submitted.
- The first version of this follow-up kept 交卷 disabled as 「还差 N 题」 and listed every unsubmitted question underneath, all the time. The user rejected it: on a long paper the list grows and nags the whole time someone is answering.
- **改答案**: an open (`free`) question that is submitted but not yet judged shows 改答案. It drops the answer and puts the text back into the draft, so the box is editable again and 交卷 counts it as unsubmitted. Choice and fill answers are judged on the spot with the key shown, so they stay locked; editing them would let the learner copy the key. After 交卷 hands the sitting to the coach, 改答案 goes away, because the answers are already in the conversation input.
- Rejected: submitting the written-but-unsubmitted drafts automatically on 交卷. Fill answers are judged on submit with the key shown, so the learner should see each verdict before handing in.

Tested in `tests/quiz-pending.client.spec.tsx` (jsdom): nothing shows before 交卷 is pressed; pressing it early jumps, focuses, lists and marks without handing in; the list is capped on a 10-question paper; marks and list clear once all are submitted; 改答案 only on the open question with its text restored, and 改答案 gone after the handover.

## Follow-up (2026-11-16): answer-preview math style and delimiters

The answer box rendered `\lim_{x\to0^-}` with the condition at the lower right. This was not an unsupported command: the preview used inline TeX style, which intentionally emits `msub`; display style emits `munder`. The same choice made sums and fractions unnecessarily small. The hand-written delimiter regex also missed `\(...\)` / `\[…\]`, and the horizontal math scroller acquired a vertical scrollbar when native MathML outgrew the line box.

- `AnswerPreview` uses display style for both bare formulas and delimited segments, while remaining inline rather than becoming a centered block paragraph. Question prose keeps ordinary inline style; `$$…$$` / `\[…\]` remain its display-math forms.
- The shared `math.ts` scanner recognizes all four delimiter pairs, honors escaped dollars and does not treat currency such as `$5, then $6` as math. The assessment warning uses the same scanner, so backslash-delimited questions are not warned about falsely.
- The preview wraps its formula in an inline-block with vertical breathing room. The outer box scrolls only horizontally for long math instead of showing a grey vertical scrollbar thumb or clipping limits.

Rejected: forcing every inline formula in question prose into display style. That would enlarge fractions and operators mid-sentence and disturb the reading rhythm; only the answer preview needs the more spacious treatment.

`tests/math.client.spec.tsx` covers all delimiters, escaped dollars and currency, display-style limits / sums / fractions, and the real quiz input path including `\(...\)`. The service spec covers the warning's backslash-delimited case. Browser acceptance checks the actual limit placement, sum, fraction, radical and matrix, with equal preview client/scroll heights and no KaTeX error.

## Follow-up (2026-11-17): graded sittings reconcile and retakes have a door

After an open-answer sitting was graded in the conversation, reopening the paper restored its old local draft and offered 交卷 again. The coach's tool response also produced no retake card because `library_assess` had neither a destination nor registration in the destination-card shell.

- `QuizView` reloads its assessment history on the library write revision. Opening a finalized paper leads to 结算 with its saved attempt even when the browser has no draft. An explicit redo identifies its baseline attempt so a later completion still opens its result. A newer local draft or host sitting stays open for editing. The restored result uses durable attempt facts only, without inventing ephemeral card or point deltas.
- `library_assess` now reads the station's post-attempt mastery. With open misses it emits `待订正（N 题）` to that station's quiz tab, with `等你订正 / 去订正 →`; the tool is registered in the same card shell as `library_quiz`. The existing tab chooses the retake action and creates the actual retake only when the learner asks.

Rejected: inferring redo intent from the absence of a browser draft and auto-creating a retake during grading. The learner chooses when to redo or retake.

`tests/quiz-pending.client.spec.tsx` covers stale-draft reconciliation, a newer local draft, a completed quiz or retake opened without a draft, and an explicit history redo. `tests/tool.spec.ts` pins the exact station destination and card data. Browser acceptance verifies that a fresh browser opens 结算 with saved answers from the host.

## Follow-up (2026-11-17): answer previews keep hard lines

A bare multi-line answer went to KaTeX as one source string, so mathematical whitespace folded the learner's paragraphs together. `AnswerPreview` now splits hard input lines and renders each in display style, preserving blank lines. Its scanner tracks `\begin{…}` / `\end{…}` depth so aligned / matrix environments still render as one formula. Delimited prose inherits `white-space: pre-wrap`, and the 预览 label aligns with the first line rather than following the last baseline.

Rejected: a CSS-only fix. KaTeX has already discarded source newlines before the DOM exists; preserving layout requires splitting the input, not just styling it.

`tests/math.client.spec.tsx` also covers two derivation lines with a blank line and a multi-line `aligned` environment. Browser acceptance confirms two Chinese derivation paragraphs render on separate lines with the label on the first.

## Follow-up (2026-11-17): preview density matches a secondary surface

The display-style formulas inherited the reading font (17px on touch), and three layers of vertical padding made the preview taller than the answer itself. The preview now uses the panel's meta font (13px on touch), 4px outer / 2px body / 2px top / 3px bottom math padding, and 1.45 line height. Display style stays, so limits and fractions remain legible rather than reverting to cramped inline math.

Browser acceptance measures a three-line preview at 13px and about 120px, down from 17px and 166px, with equal client/scroll heights. An aligned environment also remains whole with no KaTeX error or clipping.

## Follow-up (2026-11-19): prose keeps its spaces

Bare preview sent Chinese prose and formulas to KaTeX as one formula, so source spaces disappeared at boundaries such as 「得 2x」 and 「得 \\frac」. `splitBareMath` now separates literal prose (CJK and full-width punctuation) from TeX runs. Boundary whitespace belongs to the prose run; only formula internals use TeX's spacing rules. A backslash switches into math before command characters are skipped, braces keep `\text{中文}` intact, and `\begin` environments stay in one render.

Rejected: replacing every source space with an explicit TeX space. That would alter formula kerning and can break structural commands; literal prose and math need separate renderers.

`tests/math.client.spec.tsx` covers boundary text, a formula beginning with `\frac`, `\text{中文}`, and a Chinese `aligned` environment. Browser acceptance confirms the spaces after 「得」 are visible in both positions.

## Follow-up (2026-11-22): the retake door opens the retake

The conversation card's 去订正 used to open the station's quiz tab, where the learner had to press 开始订正 again. Its station destination now carries `retake: true`. An automatic navigation follower has no user gesture, so it still opens only the chapter quiz and creates nothing. The conversation card's door is user-initiated: it calls `createRetake` and opens the returned retake paper directly; a failed creation falls back to the chapter quiz. This preserves the rejection of auto-creating a retake during grading and prevents duplicate papers when the learner navigates back.

`tests/nav-line.spec.ts` pins the automatic-follower / card-door split, the direct retake destination, the failure fallback, and the chapter-only route used by a follower. `tests/tool.spec.ts` pins the destination's retake intent; 68/68 targeted tests pass.
