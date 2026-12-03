# S3-020: Public deployment

Issue: [#126](https://github.com/aum-2004/CS490_Review_Lens_AI_Fantastic_Six/issues/126).

Status: deployment preparation reconciled with main `2d8d5e94` on 2026-12-03. The release
includes the integrated Feature G workspace. No Vercel project, public URL, hosted migration
ledger, or paid acceptance run has been verified by this task. Keep #126 open until the hosted
acceptance record below is complete.

## Requirements and scope

| Canonical rule                                                                                               | Delivery evidence                                                                     |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| S3-BR-031: reachable public URL for the final demo                                                           | Stable production HTTPS URL; verify from a browser without a Vercel login.            |
| S3-BR-032: preserve authentication, ownership, ingestion, grounding, scope guards, saved analyses and export | Run the hosted acceptance matrix on the exact final deployment and database versions. |
| S3-BR-033: keep production secrets out of source control and browser code                                    | Use platform environment settings; only the Supabase public pair is browser-visible.  |
| S3-BR-034: normal managed hosting is sufficient                                                              | Use the existing Next.js application on Vercel with hosted Supabase.                  |

This story does not introduce a new auth layer, database, model, health framework, release workflow,
or production smoke-test suite. Existing CI, `/api/health`, feature tests and manual acceptance are
sufficient starting points. The health endpoint is liveness only; a 200 does not establish working
Supabase, migrations, ingestion, Q&A or ownership.

## Repository configuration

- `vercel.json` uses the Next.js preset, `npm ci`, and `npm run build`. Keep the normal dynamic
  application output: static export cannot serve the authenticated routes and provider callbacks.
- `package.json` and the lockfile root pin Node `24.x`, matching `.nvmrc` and CI. A broad `>=24`
  range can select a newer Vercel runtime even when the dashboard is set to Node 24.
- Fluid compute and a 120-second API function ceiling are configured. Q&A can make two sequential
  provider requests with 30-second timeouts, plus authentication, quota and database work. The
  ceiling provides headroom; it does not extend provider timeouts, retry generation, or guarantee
  success. Verify the actual function settings after deployment.
- No rewrites, public cache rules, deployment-protection bypass secrets, or embedded environment
  values are added. Preserve framework streaming, cookies, Origin checks and private/no-store
  responses. A proxy in front of Vercel must preserve the canonical public host correctly.

## Create the hosting project (authorized operator)

1. Confirm the team-owned Vercel account/project and who will manage it. Check for an existing
   project before creating another; this task has not verified an existing one.
2. Import `aum-2004/CS490_Review_Lens_AI_Fantastic_Six`, select the repository root and Next.js,
   and use `main` as the production branch. The settings committed here provide install/build
   commands. Use Node 24; do not enter `.next` as a static output-directory override.
3. Configure the Production environment below **before** starting its first build. Initially keep
   `INGESTION_ENABLED=false`, `PROVIDER_REVIEW_STORAGE_APPROVED=false`, and `QA_ENABLED=false`.
   An import/deploy can go live immediately: perform it only when the owner approves the candidate.
4. Record the stable production domain (a stable `*.vercel.app` domain is sufficient). Use that
   exact origin for auth and callbacks. A per-commit preview URL or temporary ngrok tunnel is not
   the final production URL.
5. Keep previews isolated from production secrets and preferably use a separate Supabase project.
   Do not rely on a preview URL being obscure. Do not enable automatic production promotion that
   outruns required GitHub reviews/checks or migration rollout coordination.
6. Verify the production site and callback route are reachable without Vercel SSO/challenge
   credentials. Provider callbacks cannot log into Vercel. Keep application authentication and
   signed callback verification intact; do not make protected application data public.

No deployment is triggered by merely adding these repository files. Connecting a repository to
Vercel is a separate external action that can enable automatic builds on subsequent pushes.

## Production environment inventory

Enter actual values privately in Vercel project settings. `.env.local` is for local development;
it is not the production configuration and must never be uploaded or committed wholesale.
Do not set secrets in `next.config.ts`, `vercel.json`, `NEXT_PUBLIC_*` variables, or browser code.
After environment changes, create a new deployment. The public pair must be correct at build time.

| Variable                                     | Source / production meaning                                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                   | URL of the team's intended hosted Supabase project. Public.                                                                                          |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`       | Publishable key from that same project. Public by design; not a service-role key.                                                                    |
| `SUPABASE_SERVICE_ROLE_KEY`                  | Same project's privileged server-only key, used by ingestion lifecycle services.                                                                     |
| `OUTSCRAPER_API_KEY`                         | Approved provider account; server-only. Also verifies native callback signatures.                                                                    |
| `INGESTION_CALLBACK_ORIGIN`                  | Exact stable public HTTPS origin, e.g. `https://reviewlens-example.vercel.app`, without a path, query, credentials or fragment. Replace the example. |
| `INGESTION_CALLBACK_SECRET`                  | Server-only random secret generated from at least 32 random bytes; preserve for outstanding jobs.                                                    |
| `INGESTION_ENABLED`                          | Initially `false`; exactly `true` only after approved ingestion prerequisites.                                                                       |
| `PROVIDER_REVIEW_STORAGE_APPROVED`           | Initially `false`; enable only with recorded approval for provider **and source** storage terms.                                                     |
| `PROVIDER_REVIEW_STORAGE_APPROVAL_REFERENCE` | Reference to that actual team approval; not an API key or invented permission.                                                                       |
| `OPENAI_API_KEY`                             | Approved model project key, server-only.                                                                                                             |
| `OPENAI_QA_MODEL`                            | Explicit team-approved model supported by the current adapter; no fallback.                                                                          |
| `QA_ENABLED`                                 | Initially `false`; exactly `true` only after compatible quota storage and authorized provider/evaluation checks.                                     |

Keep values environment-scoped. Do not copy live keys into a PR, evidence file, screenshot, shell
argument, or transcript. There is no new `APP_URL`/`NEXT_PUBLIC_APP_URL` variable: the current code
uses request origins and `INGESTION_CALLBACK_ORIGIN`; Supabase Site URL is a dashboard setting.

## Authentication and email

On the intended Supabase project, the authorized admin must:

1. Set Authentication URL Configuration's Site URL to the final production origin. Record the
   non-secret URL and who verified it. Preserve required local development entries in the redirect
   allow list; use exact production destinations rather than adding a broad wildcard.
2. Verify the Confirm signup template uses this application's server callback:

   ```html
   <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">
     Confirm your email
   </a>
   ```

3. Keep email confirmation and the agreed password policy (8 minimum characters; uppercase,
   lowercase, digit and symbol) enabled. Do not weaken auth to make a demo pass.
4. Verify the approved SMTP sender and delivery. A temporary personal sender remains a handoff
   item until replaced and retested; check Spam/Junk when mail is missing. SMTP credentials belong
   in Supabase, not in Vercel or this repository.
5. Recheck fresh confirmation, sign-in, refresh/navigation persistence, sign-out, and an invalid
   or expired link on the public domain. Record safe results, never a token-bearing URL or cookie.

The current signup call does not provide an alternative confirmation redirect. The template's
`.SiteURL` therefore determines where emails land, including signups from localhost or previews.
Allow-list changes alone do not override this template. Coordinate any change with local testers.

## Database rollout

Do not put `supabase db push` in Vercel install/build commands. A build or preview must never
silently mutate shared data. The application deployment and migration execution are separate.

1. Choose the reviewed release commit containing the intended integrated features. Recheck their
   migration dependencies, version order, and feature-specific deployment instructions.
2. Obtain fresh remote history from the intended Supabase project. A read-only SQL Editor query is:

   ```sql
   select version, name
   from supabase_migrations.schema_migrations
   order by version;
   ```

3. Compare **that release's** files with remote history. Ask whether DDL was applied manually;
   history alone cannot establish that it was not. Investigate schema/history differences rather
   than blindly repairing history, renaming applied files, or replaying SQL in the editor.
4. Run `npm run check:migrations` and review the linked project's CLI help/target. With CLI 3.x,
   the read-only preview is `supabase db push --remote --dry-run --include-all`. Review the exact
   missing versions, including older timestamps, with the deployment reviewer. Use the flags
   appropriate to the installed CLI; stop if target identity or the pending list is unexpected.
5. Follow the existing [Q&A-disabled rollout](s3-qa-quota-30.md#database-and-application-compatibility).
   Verify the compatible application runs with paid features off before applying approved SQL.
   Apply the reviewed migrations only after explicit deployment approval, then verify remote
   history and the owning features' hosted privilege/RLS checks before exposing those features.
6. Do not expose Delete, Save As, refresh, history or Feature G controls against missing migrations. Where a
   merged UI has no feature flag, delay that application's public release until its SQL is ready
   or keep the candidate access-restricted during the coordinated rollout.

Historical checkpoint only: the user's 2026-11-28 pasted remote history contained 13 versions,
ending at `20261127212801`. Against main `89b7350a`, these five local versions were absent from
that pasted history:

```text
20261125000000 increase_review_question_quota
20261126000000 delete_owned_analysis
20261126010000 reconcile_detached_ingestion_audits
20261126120000 prevent_duplicate_reviews
20261128060000 restrict_detached_audit_ticket_references
```

This is **not a current reviewed dry run or an instruction to push five files**. Refresh history
and regenerate the full list from the release candidate. Current main includes the history
generation migration `20261201120000` (reported live by the PM; recheck the ledger) and Feature G
migration `20261202000000`. If #158 ships, verify `20261201130000` before enabling the
application that requests 50 reviews. That version is older than the Feature G migration, so
check the reviewed `--include-all` dry run if Feature G was already applied.
For Delete, retain the [S3-BR-008 retention sign-off and audit handling](s3-005-delete-owned-analysis.md).

## Enable external services deliberately

- First verify ordinary authenticated browsing with paid features disabled.
- Before ingestion, verify storage permission, intended provider account, approved spend policy,
  required migrations, callback secrets and the canonical callback origin. See
  [accepted-job recovery](s1-023-job-recovery.md). Keep the old callback domain and signing secrets
  valid for outstanding jobs during a domain/key change. The provider may call this endpoint even
  while ingestion is disabled; it binds an existing job and does not start paid work.
- Before Q&A, verify the selected model, token-counting compatibility, current provider evaluation
  evidence, the compatible quota migration, and the team's OpenAI spending-control/alert handoff.
  The per-account quota is not an application-wide spend cap. See [quota rollout](s3-qa-quota-30.md).
- Enable one paid feature at a time only with authorization. Check that errors remain fixed safe
  messages and that quota denials do not make provider calls. Do not run a paid test automatically
  from install, build, CI, or a health request.
- Never capture signed callback URLs, signature parameters, session cookies, provider bodies or
  keys in shared deployment logs/evidence. Check hosting access-log behavior: Next's logging
  exclusions do not prove that the platform redacts callback query parameters.

## Release scope (checkpoint: 2026-12-03)

Main `2d8d5e94` contains Save As (#140), re-ingestion and dataset refresh (#137, #146,
#147), Q&A history and clear (#138, #144, #145, #149), filters and exports (#136, #143, #148,
#150), and clickable citations (#164). Feature G includes the persistence/security work
(#159, #161), API (#167), editor (#160), and integrated workspace (#162).

Before choosing the release commit, reconcile #166 with the Feature G status/filter/count code
already on main. If #158 also ships, include its migration and verify the oversized Q&A outcome
leaves all reviews available. Use the exact reviewed release commit for the matrix below, and
record which changes shipped.

## Hosted acceptance record

Use two actual registered test accounts with distinct owned analyses and persisted review datasets.
Record date, operator, public origin, deployed commit/deployment ID, reviewed migration versions,
safe results, and a non-secret evidence reference. No row below is marked passed by this local task.
Local fixtures and green CI do not certify hosted credentials, RLS, real provider behavior or exports.

| Check                      | Required hosted evidence                                                                                                                                                                                                                               | Result                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| Public delivery            | Stable HTTPS origin loads from a fresh browser without hosting-account access. `/api/health` responds, then exercise protected features.                                                                                                               | Pending                         |
| Authentication             | Register/confirm, sign in, refresh/navigate, sign out and confirmation failure; safe local redirects on the production host.                                                                                                                           | Pending                         |
| Ownership/isolation        | User B cannot read/change/delete A's analysis, reviews, history or exports; no private data appears in denied responses.                                                                                                                               | Pending                         |
| Saved lifecycle            | Create/name, reopen, rename, Save As, delete; copy and original remain independent; deleted content stays unavailable.                                                                                                                                 | Pending                         |
| Ingestion/refresh          | Authorized real collection and refresh on the same analysis, visible distinct attempt state, safe quota/error handling.                                                                                                                                | Pending, paid approval required |
| Current dataset            | Partial refresh preserves absent reviews, stable-ID updates do not duplicate, failed refresh preserves last good data; summary/browser/Q&A/export use current persisted data.                                                                          | Pending                         |
| Summary/browsing/filtering | Accumulated counts/ratings, complete browser, rating/date filters, clear and no-match states.                                                                                                                                                          | Pending                         |
| Q&A/grounding              | Authorized question uses current target evidence and citations; insufficient-evidence and other-entity/platform/general-knowledge cases behave as designed.                                                                                            | Pending, paid approval required |
| AI isolation               | Existing controlled two-user model-request capture passes on release code; hosted ordinary authorization is checked separately.                                                                                                                        | Pending                         |
| Q&A history                | Shown answers persist, reopen restores order, target/account switches replace history, clear removes only that analysis's history.                                                                                                                     | Pending                         |
| Export                     | CSV and Markdown download with meaningful names/metadata and only current owned data/history/evidence; no fabricated fields.                                                                                                                           | Pending                         |
| Feature G                  | Create and reload a draft; edit, change status, copy, filter, verify counts, and delete the response without deleting its review. User B cannot read or change User A's responses. Verify retained responses survive refresh, and Save As copies none. | Pending                         |
| Secrets/cache/errors       | No privileged key in browser payloads; private/no-store protected responses; no raw provider/internal errors or token URLs in shared logs.                                                                                                             | Pending                         |

Keep #126 open while any required capability or hosted check is unresolved. Record an interim
deployment honestly as interim; the final demo URL must run the completed, reviewed application.

## Recovery and handoff

Record the last known-good application commit and compatible database versions before promotion.
If paid calls or errors behave unexpectedly, disable the affected paid flag and redeploy. Investigate
accepted provider jobs through the existing recovery process; do not blindly resubmit or delete
audits. An application rollback does not reverse migrations or restore deleted user data. Verify
old-code/database compatibility before rolling back, especially the Q&A quota contract. Automated
rollback or new infrastructure is not required by this story.

## Local preparation verification (2026-11-28)

Validated the intended files on main `89b7350a` in an isolated checkout without `.env.local` or
real credentials. No public deployment, hosted SQL execution or paid provider call was performed.

| Check                                                     | Result                                                                                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full Jest with coverage                                   | 119 suites / 2,256 tests passed; 96.41% statements/lines, 94.28% branches, 95.62% functions.                                                                                                 |
| Changed-code coverage gate                                | Passed; no coverable changed source lines (configuration/documentation only).                                                                                                                |
| Production-build authentication browser suite             | 48/48 passed against local synthetic infrastructure, with paid features disabled.                                                                                                            |
| Formatting, ESLint, migration filename/version validation | Passed.                                                                                                                                                                                      |
| Production build and explicit typecheck                   | Passed with dummy public Supabase configuration.                                                                                                                                             |
| Package/lockfile comparison                               | Only the root Node engine metadata changed; dependency resolutions are identical.                                                                                                            |
| Hosting configuration                                     | All configured fields match the official Vercel schema's relevant definitions; the duration glob matches all 10 tracked API routes. A real Vercel build/function inspection remains pending. |
| Environment inventory                                     | All 12 template variables documented; no duplicate names or embedded hosting credentials.                                                                                                    |

The full downloaded Vercel schema declares draft-04 but includes newer syntax in unused
experimental properties, which the available validator rejects. The successful check used the
official definitions of every property actually configured here, excluding unused experimental
branches. It does not claim a successful platform deployment. No new validator dependency was added.
The isolated checkout's dependency junction needed a temporary Turbopack root adjustment for local
build/type generation; that adjustment was restored and is not part of this change.

These checks establish local preparation only. The hosted matrix above and required teammate/CI
review remain pending before story completion.

### Draft PR reconciliation with main `955a0717`

S3-006 #138 merged while the draft was being prepared. The branch was fast-forwarded to that
main commit with the seven S3-020 files preserved. Fresh checks on that combination passed:

- Full Jest without coverage: 121 suites / 2,297 tests, zero skips.
- Production build, explicit typecheck, repository formatting, ESLint and migration validation.

The coverage percentages and 48-browser-test result above remain evidence for the initial
`89b7350a` preparation; they were not rerun after this reconciliation. Current-head GitHub CI
must provide fresh coverage/database results. S3-006 is now merged, but its shared migration and
hosted persistence verification are not claimed here.

## Sources

- Installed Next.js 16.4.6 guides: `node_modules/next/dist/docs/01-app/01-getting-started/17-deploying.md`,
  `01-app/02-guides/deploying-to-platforms.md`, and `01-app/02-guides/environment-variables.md`.
- [Vercel configuration](https://vercel.com/docs/project-configuration/vercel-json).
- [Node runtime selection](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).
- [Function duration](https://vercel.com/docs/functions/configuring-functions/duration).
- [Environment scope](https://vercel.com/docs/environment-variables).
- [Deployment protection](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication).
- [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) and
  [email templates](https://supabase.com/docs/guides/auth/auth-email-templates).
