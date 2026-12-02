import { spawnSync } from 'node:child_process'

if (
  process.env.VERCEL_ENV !== 'preview' ||
  process.env.VERCEL_GIT_COMMIT_REF !== 'codex/vocabulary-metrics-pilot'
) {
  throw new Error('Build metrics on the dedicated Vercel Preview branch only.')
}

// Supabase publishable keys are part of the browser configuration.
const build = spawnSync('npm', ['run', 'build'], {
  env: {
    ...process.env,
    NEXT_PUBLIC_SITE_URL: '',
    NEXT_PUBLIC_SUPABASE_URL: 'https://rvxykehwxjxfqckybtdg.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      'sb_publishable_XtCQueUm_650svWB5PJVrQ_wsIzve3R',
    NEXT_PUBLIC_VOCABULARY_METRICS_ENABLED: 'true',
  },
  stdio: 'inherit',
})

if (build.error) throw build.error
process.exitCode = build.status ?? 1
