# Independent review of Fin’s local Plaid trial

**Status — independent assessment pending.** The implementation team can run the checks below. A separate reviewer should evaluate the exact release before it is offered to other people. This guide records what to inspect without collecting financial information.

## Prepare a clean test

Use a clean Mac user account with FileVault enabled, a clean browser profile and a reviewed source snapshot. Record the source revision and any changes since that revision. Never copy an existing vault, environment file, shell history, browser profile, access token, personal export or screenshot into the review package. Keep the working Production session separate. Do not run this procedure against a bank.

Install a supported version of Node (22.12+ or 24), the pinned pnpm version, PostgreSQL 16 and a compatible browser. See the [trial setup](PLAID-TRIAL.md#scope-and-checks). To include local inference, use an installation of the signed Ollama application and the specified Qwen weights. Record any tests skipped due to missing prerequisites.

1. In the clean checkout, run `pnpm security:check` before installing dependencies. It sends dependency metadata to the public npm registry. Record the time and aggregate result.
2. Run `pnpm install --frozen-lockfile` and install Chromium with `pnpm exec playwright install chromium` if needed.
3. Run `pnpm security:review`. This checks dependencies, type checks and lints the application, tests session handling and HTTP protections, and runs a disposable encrypted trial with simulated institutions. Look for both **Verified automatic trial shutdown after browser lock** and **Trial volume ejected**. The normal launcher and local trial use different ports from this test.
4. Inspect each boundary below independently. Use [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) to map the applicable controls. Record assumptions and missing coverage alongside any findings.

## Evidence to collect

| Boundary | Expected behavior and independent checks |
| --- | --- |
| Browser and network | Check the API, PostgreSQL and temporary Link listener bind to loopback. Verify cross-origin writes, reused sign-in codes and unauthenticated account reads are refused. Confirm the separate Link page cannot read the app session. |
| Inactivity | Verify reload, manual lock, browser closure, sleep and wake. Polling and sync work must not prolong access. Exercise the full 10-minute idle limit, 30-minute session limit and 5-minute locked window with test data. The disposable launcher accelerates the last window. Confirm a busy disk produces a visible warning and is never forcibly detached. |
| Secrets and recovery | Use synthetic values to confirm that logs, browser storage, URLs, child process arguments and AI requests exclude secrets. Check the saved-key option, database role boundaries and token storage. Confirm an interrupted shutdown has a safe recovery path. |
| Plaid consent | Account IDs, scope and retained account types must agree. Exercise partial selection and stale results. Confirm a single removal cannot delete a different account or unlink its parent connection. Verify a restart preserves remaining accounts. |
| Local statements | Use synthetic PDFs with multiple accounts, incorrect totals and overlapping periods. Confirm that only the bundled PDF worker can start, that its response forbids network access, and that closing the dialog stops it. Verify the browser only submits extracted rows for the selected account on preview. Check for unintended identifiers, PDF bytes or filenames in requests, browser storage and logs. An import requires a separate confirmation. |
| Local AI | Verify the model receives limited financial context and has only read-only choices. Check instructions embedded in synthetic data, unexpected action fields and links. Confirm there is no cloud fallback or direct model path to bank permissions. Human review of answers is still necessary. See [OWASP prompt injection guidance](https://genai.owasp.org/llmrisk/llm01-prompt-injection/). |
| Availability and updates | Verify body limits, rate limiting, local resource use and shutdown under ordinary workloads. The HTTP checks do not simulate a distributed attack. Verify advisory errors are visible, including when offline. Check operating system, database, model runtime and browser updates separately. |

## Record the decision

The reviewer should document the revision, review date, reviewer identity and independence, environments checked, omissions, findings by severity, evidence with sensitive values removed, owners and retest results. Include a decision on fitness for the intended audience and any residual risks. Reassess if hosted access, shared users, cloud inference or money movement are introduced.

For a real incident, stop Fin, check ejection and switch to a trusted device. Revoke affected sharing at the institution or through [Plaid Portal](https://support-my.plaid.com/hc/en-us/articles/4420193428503-How-do-I-disconnect-my-financial-accounts-from-an-app). For a compromised developer secret, [rotate it and delete the old one](https://plaid.com/docs/account/security/). Contact the institution directly about unfamiliar activity. Local shutdown by itself does not revoke external access.
