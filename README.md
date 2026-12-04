# Smart Roster Management System

Shiftline helps an operations manager plan a month of coverage for customer support, abandoned cart conversions, retention, and non-delivery report management across multiple D2C brands. Built by Aadi Shah for the Datastraw Tech Internship Assessment.

[Open the demonstration workspace](https://aadishah17.github.io/smart-roster-management/)

## Run locally

Install Node.js 22.12 or later and npm, then run the following commands. [Node.js downloads](https://nodejs.org/)

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Run `npm test` for the scheduler and validation tests and `npm run build` for the production bundle. Run `npm run preview` to serve that bundle locally. The demo does not require credentials, a `.env` file, or an external API.

### Deploy

The repository includes a GitHub Actions workflow that runs the tests, checks dependencies and publishes `dist` to GitHub Pages. In a fork, set **Settings → Pages → Source** to **GitHub Actions** and run **Verify and deploy roster**. To use Vercel, import the repository with the Vite preset, build with `npm run build` and serve `dist`. A clean browser profile opens a fresh fictional workspace.

## Try the demonstration

The seed includes 32 fictional employees in five pods and 53 coverage rules across 25 brands. Twenty brands have one dedicated primary employee, exactly 80%. The other five have two or three primary employees. Backup allocations have their own designation.

1. In **Monthly roster**, select December 2026 and click **Generate roster**.
2. Open the Brands view and select **Fable & Fern**. Customer Support runs on Sundays and public holidays. Abandoned Cart Conversions closes on the configured holidays. Compare both with a process configured to close on Sundays and holidays.
3. On the Employees tab, select Meera Iyer and open her **December 8** cell. Use **Record unavailability**, select **Approved leave** and save. In **Roster review**, open **People and next steps** on each shortage to check Avni Thakur's eligibility. Open **View day**, click **Repair this date**, and confirm both processes are covered.
4. Record approved leave for **Priya Menon** on **December 10**, then repair that date. At **Forma & Field**, Shreya Kapoor can take Retention and Rohan Das can fill one of the two required Customer Support positions. The support shortage remains open.
5. Check that **Publish roster** is disabled and the issue count explains why. Remove the demo leave entry or arrange an eligible staffing correction before publishing. Use **Reset demo data** to restore the fictional workspace, or **Undo demo reset** to recover the previous workspace. **Demo scenarios** provides shortcuts for adding the same approved leave examples.

See the [demo script](docs/DEMO-SCRIPT.md) for the complete walkthrough, the [approach note](docs/APPROACH.md) for rationale, and the [requirements checklist](docs/REQUIREMENTS.md) for acceptance and verification status.

## Architecture and configuration

React and TypeScript implement the workspace and forms. A framework-independent TypeScript scheduling module derives coverage requirements, places eligible staff, and exposes validation to the roster and publication controls. All views use one versioned IndexedDB workspace. Rosters and configuration survive reloads in the same browser profile and origin. Restoring the demo atomically saves the previous workspace as a one-step backup and replaces the active workspace with the sample data. A revision check prevents stale tabs from silently overwriting saves. A shared, multi-user central database is a future production upgrade.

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

The app calculates dated demand, proposes assignments, revalidates edits and offers repair. Managers own the source rules, approved events, eligibility decisions, manual schedule choices and publication. Saved manual choices also lock empty positions until the manager edits them again. Configuration changes put existing rosters back into draft for review.

### 7. If the team and brand count doubled, what would you change?

I would benchmark typical months and deliberately sparse eligibility graphs, then track generator runtime and unfilled demand as the team scales. The interface can render months progressively if the roster grid becomes a bottleneck. For cross-device coordination I would back the same entities with PostgreSQL, adding foreign keys, uniqueness constraints, date-focused indices, role-based authorization, and revision checks for edits. If cross-day contention drives the unresolved rate, I would move the solve to a constraint optimizer with explicit time and status reporting.

### 8. With one additional week, what would you improve first?

I would add a shared, authenticated roster store with versioned changes and actor history. I would then pilot the planner with an operations manager to exercise leave approvals, manual locks and publication across several month boundaries. That would expose the next scheduling priorities using real operating patterns.

## Scope limits

The model covers whole dates using configured estimates of compatible workload. Precise intra-day shift times, overnight transitions and time-zone conversions would require a different time model. Multiple evaluators get independent fictional copies, and clearing site data removes the local copy. The generator is designed to return explainable assignments and shortage findings within bounded work. Only findings supported by the availability bound establish an impossibility.
