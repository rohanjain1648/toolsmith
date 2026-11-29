# Screenshots (2026-11-07)

Files named `smoke-` come from a plumbing smoke run: a scripted agent that performs each task's
correct actions, labelled `scripted:scripted`, on a throwaway flag. They show that the screens
and the Flagsmith pipeline work. Their numbers (100% in both arms, 50% chance to win) are the
expected result of identical behaviour and are **not experiment results**.

| File | Shows |
|---|---|
| 00-smoke-dashboard-first-build.jpg | Mission Control, first build |
| 01-smoke-dashboard-verdict-and-results.jpg | verdict bar, variant comparison, Flagsmith results |
| 02-smoke-dashboard-results-and-live-sessions.jpg | per-metric results and the live session feed |
| 03-smoke-ship-approval-dialog.jpg | ship dialog listing the exact Flagsmith API calls |
| 04-copy-control-vs-guided-refund-order.jpg | what agents read for `refund_order` in each variant |
| 05-real-experiment-dashboard-waiting-for-agents.jpg | the real experiment before any agent traffic |
| 06-smoke-flagsmith-experiment-page.jpg | Flagsmith's own experiment page for the smoke run |
| 07-real-experiment-flagsmith-page.jpg | the real experiment in Flagsmith, collecting data |
| cover.png | Devpost and GitHub banner: cybernetic forge, A/B split, and Bayesian curves |
| cover-alt.jpg | Alternative wide console HUD cover image |
