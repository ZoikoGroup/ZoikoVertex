# Proposal: restore run controls on Agent Operations

**For:** Product (decision), with the Agent Operations engineering owner.
**Status:** proposal only. **Nothing has been restored or changed** on the Operations page.
**Prepared:** 2026-12-24, from repository history and the current code on `feat/i18n-fx`.

## 1. What happened

The Operations page is `frontend/src/app/(dashboard)/agents/operations/page.tsx`.

| Date | Commit | Change |
|---|---|---|
| — | c13477ec | Last version with the run-level **Hold Run**, **Release Hold** and **Emergency Pause** buttons in the run detail drawer. Each opened a confirmation dialog with a required reason. |
| 2026-06-25 | 1125a0d8 ("chatbot integration, KB evidence fix, lint/TS/build fixes") | Removed those three buttons, their handlers, the client `actionGate` helper and the "Export analytics CSV" action. The commit message does not mention any of this. |
| 2026-06-29 | 2eb7f1aa ("agent operations post_id/owner_name back-fill, return-to-creator inline panel, …") | Stopped rendering the **run detail drawer** (`<RunDetailDrawer …/>`). The component is still defined but nothing opens it. |

## 2. Current state (HEAD)

* **Run controls with no way to reach them:**
  * the run detail drawer: timeline, inputs, policy, output and evidence tabs
  * pause, resume, stop, hold, release hold and emergency pause
  * evidence export, output approve/reject and escalate from the drawer

  The page still has the confirm-dialog cases for all of these (`handleConfirmedAction`), and `api.ts` still has every method, but no button calls them.
* **Controls that act at once, with no confirmation and no user-entered reason:**
  * **Hold** on a queue row sends the fixed reason "Held from task queue".
  * **Cancel** on a queue row stops the run with a fixed reason.
  * **Delete (remove operation)** on a run row calls `api.deleteRun` directly, with no confirmation.
* **The server is unchanged and still enforces the rules on each call:**
  * Hold and release need one of ADMIN, WORKSPACE_OWNER, SUPERADMIN, AGENT_ARCHITECT, AGENT_OPERATOR, GOVERNANCE_ADMIN, REVIEWER, VALIDATOR or APPROVER (`operationsAuthorization.service.ts:65-66`).
  * Both need a reason, which is recorded.
  * Hold is allowed only from SCHEDULED, QUEUED, RUNNING or WAITING_HUMAN_REVIEW; release only from PAUSED (`:207-208`).
  * Every run returned by the API carries `action_gates` and `permitted_actions`, computed for the caller's role and the run's state (`operationsController.ts:65-71`).

**Do not restore the old client-side gate as it was.** The removed `actionGate` compared against lowercase statuses (`"running"`, `"queued"`, `"on_hold"`). Run statuses are uppercase (`RUNNING`, `PAUSED`), and `on_hold` exists only as a queue-item status, never a run status. So even before removal, those buttons could never have appeared.

## 3. Proposal

1. **Render the run detail drawer again** when a run row is opened. This restores the existing tabs and their actions.
2. **Run controls in the drawer** for pause, resume, stop, hold, release hold and emergency pause:
   * Show a button only when the server's `run.action_gates` marks the action allowed.
   * Show the server's `reason` as a tooltip when it is not allowed.
   * Remove the client-side status list.
3. **Every run control uses the existing confirmation flow:**
   * the `checkStaleAndAct` freshness check, then the `confirmAction` modal
   * a required reason, which the server already demands and records
   * an impact preview
4. **Queue-row Hold and Cancel go through the same modal** with a user-entered reason, instead of acting at once with fixed text.
5. **Delete (remove operation)** needs a confirmation and a reason. **Decision needed:** should deleting an audit-bearing run be allowed at all, or limited to runs that never started?
6. **Export analytics CSV:** restore only if Product still wants it. Both `api.exportAnalyticsCSV` and `POST /api/v1/operations/analytics/export` still exist.

## 4. Tests

There are 3 failing backend tests in `backend/src/test/operations/operationsApi.test.ts`, under "LIVE agent operations route verification". They are left failing until Product decides:

* "live page has hold and release_hold confirmAction entries": would pass after step 3.
* "live page has server action_gate checks on hold/release_hold/emergency_pause buttons": would pass after step 2. The test should check for the server `action_gates`, not the old helper.
* "live page uses api.exportAnalyticsCSV": depends on step 6. If CSV export is dropped, this test should be removed, with Product's decision recorded.

Add a test that no run control calls an `api.*` mutation without going through the confirmation modal.

## 5. Decisions needed (Product)

1. Restore the run detail drawer and its run controls: yes or no.
2. Restore Hold / Release / Emergency Pause, driven by the server's action gates: yes or no.
3. Should queue-row Hold and Cancel require a confirmation and a typed reason? (Recommended: yes.)
4. Is deleting a run allowed, for which roles and which states, and with what confirmation?
5. Keep or drop Export analytics CSV.

Engineering estimate after approval: small (the handlers, API methods and server checks already exist). It needs a frontend build, the Operations tests, and a browser check with a test account.
