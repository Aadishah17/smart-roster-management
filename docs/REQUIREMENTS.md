# Assessment checklist

The checklist covers the assessment and the supporting delivery request. Direct scheduler checks and browser checks exercise different parts of the app.

| Requirement | How to verify | Status |
| --- | --- | --- |
| 30+ fictional employees, pods and leads, brand and process data, about 80% single-primary brands | Count seed records and distinct primary owners | Seed verified. 32 employees, five pods, 25 brands, 53 coverage rules and 64 allocations. 20 of 25 brands have one primary owner. |
| Employee, brand, process, pod, coverage and eligibility CRUD | Create, edit and remove a small linked set in a clean browser workspace | Pending final verification |
| Calendar modes, weekday/date staffing, holiday and employee availability settings | Compare Sunday and public holiday coverage, inspect exceptions, and confirm employee hard and preferred days are handled separately | Pending final verification |
| Month generation and independent validation | Run scheduler tests and generate December 2026 in the app | Direct scheduler check passed. December has 1,349 assignments, zero mandatory conflicts and 18 preference notices. Browser check pending. |
| Approved unavailability, mandated rest, uniqueness, eligibility, capacity and preferences | Review test assertions and inspect employee-specific findings | Pending final verification |
| Valid staffing with a two-employee requirement and capacity shared across brands | Use the automated cases and inspect Forma & Field in the demo | Pending final verification |
| Company, pod, brand, process and employee views with filtering and a conflict panel | Open all views, including a keyboard and narrow-layout check | Pending final verification |
| Manual assignment edits and automatic impact calculation | Edit a dated assignment and check the immediate findings | Pending final verification |
| Post-generation leave for a single owner and for one employee on a shared brand | Run the Fable & Fern and Forma & Field paths in the [demo script](DEMO-SCRIPT.md) | Direct scheduler checks passed. Fable & Fern's two December 8 shortages clear after repair. Forma & Field retains a proven Customer Support shortage at 1/2 on December 10 after Retention is covered. Both December 13 shortages are proven at 0/1 when Fable & Fern's backup is unavailable. Browser check pending. |
| Repair and publication guard | Repair the recoverable example and attempt to publish the remaining mandatory shortage | Direct check verified that original assignments outside each repaired date were preserved. Browser check pending. |
| Persistent configuration and safe restoration | Reload after an edit, then restore the fictional data and confirm the reset | Pending final verification |
| Central shared database | Check for cross-device sharing and authenticated access | Demo uses per-browser storage. Shared central storage is outstanding. |
| Automated tests and production build | Run `npm test` and `npm run build`, including a month-boundary case | `npm test` passed all 12 tests. Production build pending. |
| Public application URL and GitHub repository | Open the published URLs and walk through the generated roster on the public app | Pending final verification |
| README and approach note | Review the eight answers in [README](../README.md) and decision rationale in [Approach note](APPROACH.md) | Drafted |
| Three-to-five-minute video | Review the rendered demonstration and link | Script drafted. Recording pending. |
| LinkedIn and submission email draft | Verify the profile and complete CC address, then review the email with the delivery URLs | The founder's announcement confirms the CC mailbox. The applicant's public portfolio identifies the LinkedIn URL. Signed-out accessibility and the final email remain to be verified. |
