import { NextResponse, type NextRequest } from 'next/server'
import { getSafeNextPath } from '@/lib/auth/navigation'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const nextPath = getSafeNextPath(request.nextUrl.searchParams.get('next'))

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(new URL(nextPath, request.url))
    }
    // Confirmation may succeed in a browser without the original PKCE cookie.
    // Never claim success or carry the authorization code into the fallback.
    if (request.nextUrl.searchParams.get('flow') === 'signup') {
      const login = new URL('/login', request.url)
      login.searchParams.set('message', 'confirm-sign-in')
      login.searchParams.set('next', nextPath)
      return NextResponse.redirect(login)
    }
  }

  return NextResponse.redirect(new URL('/auth/error', request.url))
}
