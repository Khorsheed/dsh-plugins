# Agent Note: Library — the path as a lesson rail; no station is locked

Status: implemented

## Problem

The path drew stations on a three-column zigzag: 84px rows with 110px labels at 12px. Long Chinese titles wrapped into three or four lines and crowded each other, and a station showed only done / current / locked, not whether its 讲义 existed or how its points stood. Stations also locked until the one before was passed. The user wants to go wherever they like, Duolingo-style, with the path showing progress rather than gating it.

## Decision

Decided with the user over `proposals/prototypes/library-slimming.html` §5 (option A) and decision D6:

- **A vertical rail** (`client/views/path.tsx`): one row per station, full title, grouped under the contents' parts. A progress line on top: stations passed and points mastered.
- **Four statuses** (`stationStatus`): passed (green check, best score) / 学习中 (amber ring: quizzed, or a point no longer untested; it counts open misses) / 已备课 (blue ring: 讲义 written) / 未开始 (grey: shows the point count and rows). Each started station shows its points as mastery dots.
- **The next station is recommended, not enforced**: the first level not yet passed gets a halo and a card. 开始学习 opens its guide; 继续学习 opens the 讲义; 直接考试 opens its existing quiz tab (去验收 on an acceptance station); 去订正 N 题 appears when misses are open.
- **D6, no locks**: adoption sets every station not yet passed to `current`, and a stored `locked` reads as `current`. Any station can be studied and quizzed, and passing completes it. `unlocked` lists are now empty, and the grading result's next step names the next station by itself.

## Alternatives considered

- **Keeping the zigzag (option B) with bigger discs**: rejected. Titles would fit only for a few stations, and point mastery would not fit at all.
- **Keeping locks but allowing a skip**: rejected by the user. The path should report progress, not gate it.

## Consequences

- `unlockReady` and the lock warning on quizzes now never fire. They are kept for old data paths and can be removed later.
- The old zigzag CSS (`.path*`, `.disc`) is unused.

## Testing

190/190 green. Lock-related assertions were rewritten to D6: adoption leaves every station current, nothing unlocks, and a quiz on a later station carries no lock warning. The rail was checked in the sidebar fixture at 420px in dark and light: parts, passed / studying / todo rows, a side stop, and the next-station card with 去订正.

## Follow-up (2026-10-26): textbook and project pages say each thing once

The user found both pages repetitive (知识型 three times, progress twice, chapters in the station title and under it, a long title in the header and the body) and read the empty progress bar as a divider. Decided over `proposals/prototypes/library-book-page.html`:
- **Titles for display** (`client/titles.ts`): a textbook's trailing parenthesis becomes its subtitle, and a station loses its 「站 N：」 prefix and its trailing chapter note. Stored titles are unchanged.
- **Textbook page**: a hero with a cover, the main title, the subtitle and one line of tags; 知识型 / 材料型 moves into the ⋯ menu, with only a 材料型 tag shown. The rail's head shows the passed and mastered counts above a bar segmented per station (`Segments`, one continuous bar over 40). The next station is a tinted row with its buttons. The contents fold into one line at the bottom (skipped chapters dimmed, source link inside).
- **Project page**: the goal is clamped to two lines with a toggle; the ring shows the percentage with 「过关」 under it (the station counts go in its tooltip, so long paths never overflow the ring); stats are three tiles, 错题 renamed 待订正; each textbook is a card with a cover, main title, origin tag and segmented progress (dashed when it has no path yet); an empty resource section is one line.

## Follow-up (2026-11-16): learning and quizzes are the two station actions

The mobile rail's 40px discs dominated the rows, the next card's lone right-aligned button floated awkwardly, and an unprepared station offered 问教练 where the learner expected a learning or quiz action. The station now has two coherent main paths everywhere:

- **Learning / direct quiz**: the next path card offers 直接考试 beside 开始学习 (继续学习 when prepared); `LessonCard` offers the same pair beside 打开讲义, dropping 问教练 from its main actions. The guide tab is named 学习. An acceptance station names the same destination 去验收. Asking the coach remains available inside the actual lesson and in the page header.
- **Existing gate semantics stay put**: direct quiz entry opens the station's quiz tab, which already chooses an untaken paper, open-miss retake, or a new-paper request. It never auto-sends a coach request or bypasses the quiz settings.
- **Quieter mobile geometry**: the visible disc is 32px inside the same 40px click target, the next card uses a restrained accent tint, and its two main buttons share one equal-width row capped at 360px. 去订正 becomes a text action in the hint row instead of a third wrapping button. The lesson card gets a subtle accent gradient and left-aligned actions.

Rejected: generating or sending a quiz request immediately from 直接考试. Existing papers, retakes, and new-paper settings need the gate tab's stateful choice; a one-click coach request would bypass it. Also rejected: shrinking the disc's actual hit area along with its visible circle.

`tests/station-actions.client.spec.tsx` pins both path destinations, prepared / unprepared lesson cards, no 问教练 main action, no accidental coach prime on quiz entry, and the preserved learning request. Browser acceptance covers the dark 390px path and guide, the selected quiz tab, and the 720px light rail (32px discs, 360px action row).

## Follow-up (2026-11-17): rail connectors stay continuous

The first connector drew only from a station disc to the end of its own list item. A following part heading therefore broke the rail, and the next card's background hid the segment inside it. Each item now has an incoming `::after` segment (top to disc) and an outgoing `::before` segment (disc to item bottom), so adjacent items meet even across part headings. A done station colors both its own outgoing segment and the next item's incoming segment green. Connectors sit above the selected card tint but below the disc; the first incoming and last outgoing segments are absent.

Browser acceptance at 390px dark verifies continuity through both a part heading and the selected card, with computed first-incoming `none`, last-outgoing `none`, last-incoming 36px, and connector/disc stacking 1/2.

## Follow-up (2026-11-22): the next station still needs learning

A station can have every point mastered without a passing paper: point mastery and the assessment-ratio gate are different facts. The recommended next station therefore skips a level with no open misses and every point mastered instead of simply choosing the first level not yet passed. Stations without points still need their gate, and open misses keep a station recommended. This changes neither the station's stored state nor the passed count; automatically marking such a station done was rejected because it would erase that distinction.

`tests/station-actions.client.spec.tsx` covers an out-of-order path where the first current station is fully mastered, a later station is done, and the recommendation lands on the following unfinished station while the passed count stays unchanged; 7/7 targeted tests pass.
