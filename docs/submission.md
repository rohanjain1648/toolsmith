# Submission — Toggle Wars

**Project:** Toolsmith
**Track:** 01 — Test Something Real
**One line:** A/B test what AI agents see: MCP tool descriptions served from a Flagsmith flag,
measured on real agent traffic with Flagsmith Experimentation, and shipped with one approved click.

**Repo:** <add GitHub link> · **Demo video:** <add link>

## The problem

AI agents use products through MCP servers, and the only interface an agent sees is the tool
copy. Vague copy makes agents send the wrong units, invent IDs and refund what should be
escalated, and nobody sees it. 97.1% of 856 studied MCP tool descriptions have such smells;
rewriting them helps by a median of 5.85 points but adds 67% more steps and hurts in 1 case in 6
(arXiv:2602.14878). Copy has to be tested on real agents, with cost guardrails.

## The real A/B test

- **Question:** does guided tool copy (purpose, prerequisites, units, formats, examples) raise the
  share of support tasks agents solve correctly, without more tool calls or tokens?
- **Versions behind a flag:** multivariate flag `shopdesk_tool_copy`, `control` vs `guided`,
  50/50 over agent sessions.
- **Metrics from real events:** task_success (verified in the store), tool_error, tool_call,
  agent_tokens — sent by the ShopDesk server for real LLM agents.
- **Results you can explain:** Flagsmith's Bayesian results plus a failure-mode breakdown that
  shows which calls failed and why in each copy.
- **Result:** <fill in from Flagsmith after the real run: sessions per arm, success rates, lift,
  chance to win, guardrails>

## How Flagsmith is used

Multivariate flag as remote config for agent-facing copy (and a kill switch); identities and traits
per agent session; `getExperimentFlag` exposures; four custom-event metrics including two
guardrails; Bayesian results read through the Experimentation API; ship via the experiment
rollout and flag APIs; everything runs on self-hosted Flagsmith with Docker.

## Why it matters

Every team shipping an MCP server has this blind spot. Toolsmith is a drop-in library: copy
changes need no redeploy, each change is measured on real agents, and a bad change is one toggle
away from rollback.

## What's new

A/B testing is familiar. A/B testing *on AI agents as the users*, with the agent-facing copy as
the variant and verified task outcomes as the metric, is not something we found anywhere else.
