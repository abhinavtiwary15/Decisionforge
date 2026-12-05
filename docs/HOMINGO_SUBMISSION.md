# DecisionForge for Homingo

**Agents track.** DecisionForge helps a CA firm take a missing GST invoice from investigation to signed resolution. The agent checks the statement, prepares supplier outreach for approval, remembers the reply, and verifies the correction against fresh source rows. A CA approves the exact messages and signs the evidence that closes the case.

## Submission materials

- [DecisionForge for Homingo pitch deck](https://chatgpt.com/space/page_4ea7431465748191adfa4e296ec299be)
- Screen recording in `artifacts/DecisionForge-Homingo-Walkthrough.mp4` in the local workspace. The captioned recording shows synthetic records, the scripted planner, simulated supplier outreach, a backend process restart, the case history, and the signed close pack.
- [Reproduction commands and test evidence](AGENT_EVALUATION.md)

## Disclose the baseline

The pre-existing DecisionForge checkout used for this work was commit `099ace7`. It already supported GSTR-2B reconciliation, risk scoring, and grounded drafts. The changes in this worktree add the agent tools and persistent cases, approval and follow-up, evidence-based CA sign-off, the firm close board, scoped client intake, and signed close packs.

Homingo asks for a public repository with README, demo video link, and short pitch deck. Confirm eligibility for the pre-existing baseline with the organizer and identify the actual submitted revision. [Homingo submission FAQ](https://hackathon.homingo.co.in/faq)
