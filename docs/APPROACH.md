# Approach note

**Aadi Shah · Datastraw Tech Internship Assessment**

The system models coverage as a requirement for a particular brand, process and date. An employee assignment contributes one valid headcount to that requirement only when the employee is eligible, available and within their daily workload and weekly working limits. This matters for brands that rely on one owner and also for shared brands where two people on the team may have different skills.

## From requirements to a roster

1. Build the month's calendar. A brand–process row defines its calendar and base staffing. On open days a date-specific minimum can override a weekday minimum, and a weekday minimum can override the base. The employee's calendar separately contains approved leave, comp-offs, recurring hard days off and any holiday or weekly limit.
2. Generate assignments deterministically. For each date, group requirements that share eligible employees, then try the least-flexible requirements first. A search of up to 5,000 nodes per group seeks the greatest headcount filled. Candidate ordering favors an incumbent assignment during repair, then protected preferences, then primary over backup in the continuity plan. The rotation plan uses weekly, weekend and monthly workday counts ahead of primary ownership to spread rest among eligible people. Compatible responsibilities consume capacity units. An exclusive responsibility takes the person's full availability for that day.
3. Validate the result from the assignment rows. Recompute staffing demand, ignore invalid rows for coverage, and report the resulting shortages separately from preference findings. The validator also checks manual edits and prevents publication with open mandatory findings.
4. Explain and repair. Show staffing required and covered, identify relevant employees and blockers, and consider only eligible backups. Where the count of individually available eligible people is below the minimum, that shortfall is proven. Other gaps are reported as unresolved. Repair leaves unaffected dates alone, keeps manual staffing choices on changed dates, and prioritizes existing legal assignments when filling open positions. Manual choices can intentionally leave a position empty. Validation keeps any resulting conflict visible.

## Decisions and trade-offs

- **Day-level scheduling** makes the rules and explanations easy to check. Capacity units represent compatible workloads without implying an intra-day schedule. Work needing time-of-day guarantees would require shifts or time slots.
- **Separate eligibility and coverage** models primary ownership and backup credentials without treating all pod members as substitutes. A person serving two compatible processes supplies separate coverage while using a shared daily capacity budget.
- **Validate from current inputs** lets an approved leave entry reveal every affected row immediately. A published roster is a status in the demo workspace, and changes that affect its validity need manager review.
- **Shared editing on Vercel.** The Vercel client calls a same-origin Function. Firebase Hosting serves a second client and the walkthrough. That client calls the same Function with the workspace bearer key, and the API permits its two exact Hosting origins. The function authenticates to private Vercel Blob storage using project OIDC. Each workspace has a randomly generated 256-bit edit key. Its SHA-256 digest identifies the stored object. Anyone with the edit link can resume that workspace from another browser.
- **Concurrent edits and reset recovery.** The function checks the client's revision against an uncached Blob read. It creates a new object only at an unused pathname and updates an existing object only if its ETag still matches the read. A losing writer receives HTTP 409 and can reload. Saving the active workspace and reset backup together preserves one-step undo. The API also validates each edited workspace and checks all published rosters against the mandatory rules before saving.
- **Local evaluation.** The GitHub Pages edition and Vite development server save to IndexedDB. A separate SQLite preview exercises the shared API across local browser profiles.

## Review and decision support

The manager can preview both assignment strategies against the same inputs and manual locks. Each preview goes through the ordinary validator. A local text classifier selects relevant evidence for a manager’s question about a conflict. The validator supplies the people, numbers and reasons shown in the answer.

When a manager saves an availability change, repair runs before the workspace is written. The revision check covers the change, regenerated assignments and workflow transition together. Pod leads use restricted review links. Operations signs off by publishing once coverage and approvals are complete. The notification feed records publication and reopening, and CSV export includes both employee availability and staffing shortfalls.

## Assessment deployment assumptions

One developer owns the public fictional workspace, uses on-demand deployments, and targets $0 in incremental monthly cloud spending. Desktop broadband is the primary environment for the monthly grid. The interface also supports mobile access. Aadi Shah owns the repository and the WCAG 2.2 AA design target.

Design targets are a 75th-percentile LCP of 2 seconds or less, INP of 200 milliseconds or less, CLS of 0.1 or less, up to 150 KiB of gzip-compressed JavaScript, and Lighthouse scores of at least 95 for accessibility and 90 for performance. The bundle and local Lighthouse were checked in the lab. Field percentiles and service latency remain unmeasured.

My first production improvement would be named accounts and identity-backed sign-off with a durable audit trail. I would then benchmark the scheduling engine against larger datasets and use a solver with explicit feasible, infeasible and time-limit outcomes if cross-day cases regularly remain unresolved.
