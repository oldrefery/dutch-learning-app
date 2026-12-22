# Production delivery from main

Quality runs on pull requests and pushes. Only a successful push run on main in
oldrefery/dutch-learning-app can start the release jobs in quality.yml. A manual Quality run
does not publish. The main run waits for quality, database, web-fixtures and
lint-e2e-tests. Runs on main are serialized. A stale revision cannot start a
promotion or a new OTA. The Vercel Git trigger for main stays disabled.

The schema check in GitHub Actions pulls the PostgreSQL image pinned in
`packages/supabase-contracts/target-schema.json` from `mirror.gcr.io/library`,
then tries `public.ecr.aws/docker/library` if the first pull fails. Both use
the same SHA-256 digest. If neither registry serves the image, the check
blocks delivery. Local generation still uses the original Docker reference.

## Check credentials without a release

After rotating a secret, run **Actions → Check production access → Run workflow**
on `main`. The two jobs access their respective environments with
[`deployment: false`](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/deploy-to-environment)
so the release baselines stay unchanged. The web check reads the live Vercel
deployment by domain and ID and loads the site. The OTA check reads the Expo channel
and both live manifests, verifies Sentry authentication and artifact support,
and encrypts and decrypts random data in memory. A successful check confirms
read access. Publishing and map uploads are exercised by actual releases.

## Release boundaries

- The plan compares the checked commit with the last successful GitHub deployment
  in each environment. The initial reference is 5006a1b, verified on the live site
  and both mobile platforms. Changes to shared packages and root dependencies
  select both clients. The type-only database overlay and generated schema
  metadata do not trigger client releases. A test checks that the overlay
  emits no runtime code. Documentation, tests and tooling alone publish nothing.
- Functions and migrations are never deployed by this workflow. When either has
  changed since the last confirmed server release, verify production Supabase
  first. Set the repository variable PRODUCTION_BACKEND_SHA to the full main
  revision containing the deployed server code, then rerun the failed jobs.
- Keep both GitHub environments restricted to the main branch. The web and OTA
  jobs read their respective environment secrets directly, just like the
  standalone access check. The plan job has no production secrets. Store VERCEL_TOKEN
  in woordenaar-web-production. Limit it to the woordenaar-web project. The
  [Vercel API](https://vercel.com/docs/rest-api/reference/endpoints/deployments/create-a-new-deployment)
  builds the exact GitHub revision with automatic domain assignment disabled.
  The workflow checks the project, repository, branch, SHA, previous domain
  target and latest main before promoting the build and checking woordenaar.app.
- Use the repository EXPO_TOKEN and store SENTRY_AUTH_TOKEN (org:ci for oldrefery)
  and OTA_ARCHIVE_KEY (32 random bytes in hex) in woordenaar-ota-production.
  The runner requires 2.6.4 build 99 with native notifications. Build 98
  keeps its previous compatible update. Both native fingerprints
  must match before export. A native change needs a separate store release and
  review of the pins in mobile.mjs. No EAS Build, store submission or pilot
  deployment runs here.
- Both JS exports are validated before publication. Each platform uses the
  production channel, checks the live manifest ID, runtime and bundle SHA-256,
  then uploads the same bundle and map to Sentry oldrefery/dutch-learning-app.
  Check the Debug IDs in the release log.

## Recovery

Set PRODUCTION_DELIVERY_PAUSED to true in repository variables to stop subsequent
automatic releases. Check any in-flight jobs separately. For a failed map upload,
rerun the failed job on the original current main run within seven days. It
restores the authenticated encrypted export and skips an identical live bundle.
Never rotate the archive key while recovery is pending. For a superseded run,
download production-ota with gh run download, check out its SHA in isolation,
and run the following in apps/mobile with GITHUB_SHA and OTA_ARCHIVE_KEY set
securely, the matching dependencies installed and Sentry CLI authenticated.
Only run maps for platforms already published. Never regenerate a missing map.

```sh
node ../../scripts/production-delivery/archive.mjs open
tar -xzf ota.tar.gz
export SENTRY_ORG=oldrefery SENTRY_PROJECT=dutch-learning-app
node ../../scripts/production-delivery/mobile.mjs maps ios
node ../../scripts/production-delivery/mobile.mjs maps android
```

For rollback, pause deliveries, use the previous verified Vercel deployment ID
recorded in the job and restore the last verified Expo production groups for the
same runtimes if affected. Verify live clients, revert the breaking change by
PR and reconcile main with production before clearing the pause. Rerun the
current main push after clearing the pause if delivery was skipped.
