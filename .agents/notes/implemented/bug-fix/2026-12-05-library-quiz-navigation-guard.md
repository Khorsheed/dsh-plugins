# Agent Note: Keep unfinished library quizzes from automatic navigation

Status: implemented

## Problem

A newly written `library_quiz` destination could automatically replace the paper the learner was still answering. The shared follower suppresses navigation for 20 seconds after panel interaction, but thinking through a question regularly takes longer. Once that interval elapsed, the next live quiz destination followed normally and replaced the current library route. Per-quiz drafts preserved the answers, but not the learner's uninterrupted place in the paper.

## Decision

While a loaded paper is unfinished and has not been handed to the coach, `QuizView` renews the shared panel-interaction mark every half of the follower's busy interval. A new quiz still writes its destination, refreshes the library and leaves its conversation card, but `decideFollow` returns `busy` instead of opening it. Asking about or reviewing one question restores the mark immediately after that gesture clears the ordinary interaction mark. The renewal stops when the paper unmounts, settles or is handed over, so the ordinary follow rule becomes available again after the existing busy interval expires.

## Alternatives considered

**Reject automatic quiz destinations in the library route stack.** This would add a package-specific navigation rule outside `decideFollow`, contrary to the shared navigation contract, and could also block an explicit card click.

**Increase the 20-second interaction timeout.** Any finite timeout still expires during a long paper and changes the rule for every panel rather than representing the active quiz lifecycle.

**Rely on saved drafts and let the replacement happen.** Preserving answers does not preserve the learner's context or prevent the interruption.

## Consequences

A learner can finish the current paper without a newly generated quiz taking over the sidebar. The new paper remains available through its explicit conversation-card door. Leaving or handing over the paper releases the continuous renewal rather than disabling automatic navigation permanently. Regression coverage checks the shared follow decision beyond the idle window, the single-question hand-off and release after whole-paper hand-off or unmounting.
