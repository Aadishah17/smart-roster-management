# Smart Roster Management System

Shiftline helps an operations manager plan a month of coverage for customer support, abandoned cart conversions, retention, and non-delivery report management across multiple D2C brands. Built by Aadi Shah for the Datastraw Tech Internship Assessment.

[Open Shiftline on Firebase](https://shiftline-roster-aadi.web.app/) · [Watch the 3-minute 38-second walkthrough](https://shiftline-roster-aadi.web.app/demo/) · [Open Shiftline on Vercel](https://shiftline-roster-aadi.vercel.app/) · [Open the browser-local edition](https://aadishah17.github.io/smart-roster-management/)

Choose **Generate roster** for December 2026 to start. The shared application opens a separate fictional workspace for each evaluator. To collaborate across devices, choose **Workspace edit link** and send that private link to the other manager. Anyone with the private link can edit that workspace.

## Run locally

Install Node.js 22.13 or later and npm for the local server and all tests, then run the following commands. [Node.js downloads](https://nodejs.org/)

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Run `npm test` for the scheduling, validation and shared-storage API tests. Run `npm run build` for the static production bundle and `npm run preview` to serve it locally. The browser-local demo starts with fictional data and requires no credentials or `.env` file.

To test shared editing locally, run `npm run build:shared` followed by `npm run preview:shared`. The preview uses SQLite at `output/preview-workspaces.sqlite`. Open the private edit link in a second browser profile to check a saved change.

## Deploy to Firebase Hosting

Firebase Hosting serves the client, fonts, captions and video. The Firebase build calls the existing Shiftline Vercel API for shared editing, validation, reset and undo. Both hosts use the same private workspace store. A fresh browser opens a new demo on either host. To open an existing workspace on the other host, preserve the private link's `#workspace=…` fragment when changing its hostname.

The repository maps the `shiftline` Hosting target to a separate site in the `collab-learn-6b53c` project. From the repository root, run the following command with an authenticated Firebase CLI. The predeploy hook runs `npm run build:firebase` and uploads `output/firebase-hosting` to the named site.

```sh
firebase deploy --only hosting:shiftline --project collab-learn-6b53c
```

For a different site, set up its Hosting target and update the two exact allowed Firebase origins in [the workspace endpoint](api/workspace.ts). The build uses the public API address in [the shared client](src/sharedWorkspace.ts), which must also be permitted by the Hosting content security policy in [firebase.json](firebase.json).

## Deploy to Vercel

Link this repository to a Vercel project and connect a **private** Vercel Blob store to its **Production** environment. The project connection supplies the store ID. The Vercel Function authenticates with a short-lived OIDC token. [Vercel Blob authentication](https://vercel.com/changelog/vercel-blob-now-supports-oidc-authentication)

For a new project and store, run these commands from the repository root while signed in to the Vercel CLI. Select the team and project that should own the deployment.

```sh
npx vercel link
npx vercel blob create-store shiftline-workspaces --access private --environment production --yes
npx vercel deploy --prod
```

[`vercel.json`](vercel.json) runs `npm run build:vercel`, which builds the Vite client in `central` mode and outputs static assets to `dist`. Vercel also deploys [`api/workspace.ts`](api/workspace.ts) as a Node.js Function at `/api/workspace`. The client uses that endpoint to save and load shared rosters. To exercise shared writes on a Preview deployment, connect a separate private store to the Preview environment before deploying it.

The browser-local edition on GitHub Pages uses `npm run build` and IndexedDB. To publish this edition from a fork, set **Settings → Pages → Source** to **GitHub Actions** and run **Verify and deploy roster**.

## Try the demonstration

The seed includes 32 fictional employees in five pods and 53 coverage rules across 25 brands. Twenty brands have one dedicated primary employee, exactly 80%. The other five have two or three primary employees. Backup allocations have their own designation.

1. In **Monthly roster**, select December 2026 and click **Generate roster**.
2. Open the Brands view and select **Fable & Fern**. Customer Support runs on Sundays and public holidays. Abandoned Cart Conversions closes on the configured holidays. Compare both with a process configured to close on Sundays and holidays.
3. On the Employees tab, select Meera Iyer and open her **December 8** cell. Use **Record unavailability**, select **Approved leave** and save. In **Roster review**, open **People and next steps** on each shortage to check Avni Thakur's eligibility. Open **View day**, click **Repair this date**, and confirm both processes are covered.
4. Record approved leave for **Priya Menon** on **December 10**, then repair that date. At **Forma & Field**, Shreya Kapoor can take Retention and Rohan Das can fill one of the two required Customer Support positions. The support shortage remains open.
5. Check that **Publish roster** is disabled and the issue count explains why. Remove the demo leave entry or arrange an eligible staffing correction before publishing. Use **Reset demo data** to restore the fictional workspace, or **Undo demo reset** to recover the previous workspace. **Demo scenarios** provides shortcuts for adding the same approved leave examples.

See the [demo script](docs/DEMO-SCRIPT.md) for the complete walkthrough, the [approach note](docs/APPROACH.md) for rationale, and the [requirements checklist](docs/REQUIREMENTS.md) for acceptance and verification status.

## Architecture and configuration

React and TypeScript implement the workspace and forms. A framework-independent TypeScript module generates assignments and validates them for the roster and publication controls. The static edition uses one versioned IndexedDB workspace per browser profile and origin. The Vercel Function stores one private JSON object per workspace, addressed by the SHA-256 digest of its edit key. Anyone holding a workspace's private edit link can open and edit it across browsers.

Each edition performs revision checks to reject stale writes. On Vercel, the function reads the current object directly from Blob storage and conditions each update on its ETag. Concurrent edits return HTTP 409 so the manager can reload. Restoring the demo atomically saves the previous workspace as a one-step backup and replaces the active workspace with the sample data. The shared API validates the payload and checks published rosters against the same mandatory rules before saving.

```mermaid
erDiagram
    POD ||--o{ EMPLOYEE : includes
    EMPLOYEE o|--o{ POD : leads
    BRAND ||--o{ COVERAGE_RULE : configures
    PROCESS ||--o{ COVERAGE_RULE : specifies
    EMPLOYEE ||--o{ ELIGIBILITY : holds
    COVERAGE_RULE ||--o{ ELIGIBILITY : admits
    EMPLOYEE ||--o{ AVAILABILITY_EVENT : has
    ROSTER ||--o{ ASSIGNMENT : records
    EMPLOYEE ||--o{ ASSIGNMENT : works
    COVERAGE_RULE ||--o{ ASSIGNMENT : covers
```

Use **Configuration** to maintain employees, their pods and pod leads, brands, processes, coverage rules, allocations, holidays and approved employee events. Each employee may be eligible for multiple brand–process pairs. Each allocation distinguishes primary ownership from backup eligibility. Public holidays are configured workspace dates. Brand calendars and employee calendars are separate inputs.

### Scheduling assumptions

- Each assignment covers a calendar day. Compatible responsibilities consume units from an employee's daily capacity budget. An exclusive responsibility rules out any other process assignment for that employee on that date. One employee supplies at most one headcount for a given brand, process, and date.
- The three operating modes cover daily operation, daily operation excluding public holidays, and operation excluding Sundays and public holidays. Closed days require zero staffing. On open days, a date override takes precedence over a weekday override, followed by the base minimum.
- Approved leave, comp-offs, recurring hard off days, and an employee's holiday availability take precedence over assignments. A configured weekly maximum counts distinct workdays from Monday through Sunday, including work in adjacent saved month rosters that falls in the same week. Preferred days off influence assignment choices. Coverage can use an otherwise eligible employee on a preferred day off.
- The validator checks saved rows against current inputs. A row that breaks a mandatory constraint does not contribute valid coverage. Fix shortages and invalid assignments before publishing.

## Assessment questions

### 1. How did you model employees, brands, processes, pods and their relationships?

A pod has employees and identifies its lead. A coverage rule connects a brand and process to an operating calendar and staffing minimum. Eligibility connects those rules to employees as primary or backup resources, forming a many-to-many relationship. Employee schedules, approved events and holidays constrain who can fill the dated assignment rows in a month.

### 2. How does the system generate a roster and determine whether it satisfies the required constraints?

The generator walks the selected month's dates, calculates demand for each open rule, and groups requirements whose eligible staff overlap. It searches harder-to-fill requirements first and stops after a bounded number of choices. It prioritizes valid existing assignments during repair, then prefers working around preferred days off and retaining primary ownership. A separate validator recalculates demand and valid headcount from the resulting rows. It checks eligibility and constraints that depend on multiple rows, including daily employee capacity. A roster can be published after mandatory findings are cleared.

### 3. How did you handle single-resource brands versus brands with multiple employees?

The same per-process rules cover both cases. In the fictional data, about 80% of brands have one primary employee eligible for all their processes, with some explicitly eligible backups. For a shared brand, each employee has separate eligibility and a process can require multiple distinct employees. The process-level representation handles both specialization and overlap.

### 4. What happens when the employee managing every process for a brand is unavailable on a required day?

The approved entry takes effect immediately. Validation reevaluates every roster assignment involving the employee and reports each affected brand and process with valid coverage against the requirement. The manager can inspect eligible candidates and run repair. Repair counts a backup only if that person can actually take the responsibility given their eligibility, availability, and capacity.

### 5. How does the system handle conflicting requirements or insufficient staffing?

A coverage finding shows the date, brand, process, required staffing, valid staffing, and employee-specific blockers when available. A shortage is proven if individually eligible workers who pass date-availability and individual capacity checks number fewer than the requirement. This is an upper bound before concurrent demand. Other shortfalls can reflect contention or the generation method's limits. Candidate suggestions are evaluated against the current roster. Revalidation checks whether the choices still fit when combined. Publication stays blocked while mandatory findings remain.

### 6. Which parts did you automate, and which did you leave under human control? Why?

The app calculates dated demand, proposes assignments, revalidates edits and offers repair. Managers own the source rules, approved events, eligibility decisions, manual schedule choices and publication. Saved manual choices can intentionally lock empty positions. Managers can use **Use automatic scheduling** to release a manual choice on that date and process. Configuration changes put existing rosters back into draft for review.

### 7. If the team and brand count doubled, what would you change?

I would benchmark typical months and deliberately sparse eligibility graphs, then track generator runtime and unfilled demand as the team scales. The interface can render months progressively if the grid becomes a bottleneck. If simultaneous edits frequently conflict on a workspace object, I would move employees, coverage rules and schedules into relational tables with foreign keys and date-focused indexes, then measure transaction conflicts. If cross-day contention drives the unresolved rate, I would move scheduling to a constraint optimizer with explicit time and status reporting.

### 8. With one additional week, what would you improve first?

I would add named manager accounts, per-role authorization, revocable invitations, and an audit history for approvals and publications. I would then pilot the planner with an operations manager to exercise leave approvals, manual locks and publication across several month boundaries.

## Scope limits

The model covers whole dates using configured estimates of compatible workload. Precise intra-day shift times, overnight transitions and time-zone conversions would require a different time model. Clearing site data removes the static edition's local copy. The shared edition provides workspace access through the private edit link. Named accounts, audit history and automatic synchronization between open tabs are beyond the assessment scope. The generator gives up after bounded work. A confirmed impossibility requires evidence from the availability bound.
