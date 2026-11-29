# Demo video script (about 3 minutes)

Before recording: `npm run stack:up`, `npm run shopdesk`, a finished real-agent run, Flagsmith
open at the experiment page, Mission Control open at http://localhost:3030.

## 1. The problem — 0:00 to 0:25

**Screen:** the `refund_order` copy in Mission Control (control column): "Refund an order." /
"Refund amount".

**Say:** "This is all an AI agent knows about a refund tool. Does it want rupees or paise? Agents
guess, and guessing wrong means a wrong refund nobody sees. Researchers found 97% of MCP tool
descriptions have problems like this, and fixing them helps on average but costs more steps and
sometimes hurts. You can't know for your tools without testing them on real agents."

## 2. What I built — 0:25 to 1:05

**Screen:** Flagsmith flag `shopdesk_tool_copy` with its `guided` variant; then the 10-line
`Toolsmith` example from the README.

**Say:** "Toolsmith makes tool copy a Flagsmith flag. Every agent session is a Flagsmith identity.
When the agent lists tools, Toolsmith calls getExperimentFlag, which records the exposure and
serves that variant's descriptions. Every tool call goes back to Flagsmith as an event, and
ShopDesk checks the store after each task so success is verified, not self-reported."

## 3. Real agents, live — 1:05 to 1:50

**Run:** `npm run agents -- --sessions 20 --concurrency 4 --models anthropic:claude-opus-5-5`

**Screen:** Mission Control: sessions arriving, call dots, "How agents fail" filling in.

**Say:** "These are real Claude sessions doing support tickets. Control agents are failing on
amounts and country codes; you can read exactly why here."

## 4. Flagsmith decides — 1:50 to 2:30

**Screen:** Flagsmith experiment page (exposures, chance to win), then Mission Control's results
table and verdict bar.

**Say:** "Flagsmith's Bayesian engine reports the result — read the real numbers aloud — and the
guardrails show whether the longer copy cost more tool calls or tokens."

## 5. Ship it — 2:30 to 2:55

**Screen:** Ship a winner → the four API calls → tick approve → Ship.

**Say:** "Shipping needs a person. It pauses enrolment, rolls the winner to everyone in the
experiment, completes it, and makes the winner the flag's value. No redeploy. The next agent
gets the winning copy."

## 6. Reuse — 2:55 to 3:05

**Say:** "It's one library for any TypeScript MCP server, and the whole stack runs on self-hosted
Flagsmith with one command."

Report the real result even if guided loses or the result is inconclusive — that is the point of
testing.
