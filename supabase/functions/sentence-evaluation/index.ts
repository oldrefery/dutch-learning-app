import { handler } from './handler.ts'
const env = (key: string) => Deno.env.get(key) ?? ''
const url = env('SUPABASE_URL')
Deno.serve(
  handler({
    url,
    anon: env('SUPABASE_ANON_KEY'),
    service: env('SUPABASE_SERVICE_ROLE_KEY'),
    gemini: env('GEMINI_API_KEY'),
    disabled:
      env('SENTENCE_EVALUATION_DISABLED') === 'true' ||
      !(
        url === 'https://josxavjbcjbcjgulwcyy.supabase.co' ||
        /^http:\/\/(?:kong|localhost|127\.0\.0\.1):\d+$/.test(url)
      ),
  })
)
