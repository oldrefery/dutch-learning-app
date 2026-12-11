import * as AppleAuthentication from 'expo-apple-authentication'
import * as Crypto from 'expo-crypto'
import { Platform } from 'react-native'
import { supabase } from './supabaseClient'
import { Sentry } from './sentry'

/**
 * Generate a secure random nonce for Apple Sign-In
 * This prevents replay attacks
 */
async function generateNonce(): Promise<string> {
  const randomBytes = await Crypto.getRandomBytesAsync(32)
  return Array.from(randomBytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Hash the nonce using SHA-256
 * Apple requires a hashed nonce for security
 */
async function hashNonce(nonce: string): Promise<string> {
  return await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    nonce
  )
}

/**
 * Check if Apple Sign-In is available on the device
 */
export async function isAppleAuthAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') {
    return false
  }

  try {
    return await AppleAuthentication.isAvailableAsync()
  } catch (error) {
    Sentry.captureException(error, {
      tags: { operation: 'appleAuthAvailabilityCheck' },
      extra: { message: 'Failed to check Apple Auth availability' },
    })
    return false
  }
}

const nativeAuthorizationCodes = new Set([
  'ERR_INVALID_OPERATION',
  'ERR_INVALID_RESPONSE',
  'ERR_INVALID_SCOPE',
  'ERR_REQUEST_CANCELED',
  'ERR_REQUEST_FAILED',
  'ERR_REQUEST_MATCHED_EXCLUDED_CREDENTIAL',
  'ERR_REQUEST_NOT_HANDLED',
  'ERR_REQUEST_NOT_INTERACTIVE',
  'ERR_REQUEST_UNKNOWN',
  'ERR_WINDOW_UNAVAILABLE',
])

function nativeAuthorizationCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return
  const { code } = error
  return typeof code === 'string' && nativeAuthorizationCodes.has(code)
    ? code
    : undefined
}

/**
 * Initiate Apple Sign-In flow
 * Returns success/failure result
 */
export async function initiateAppleSignIn(): Promise<{
  type: 'success' | 'cancel' | 'error'
  error?: Error
}> {
  const isAvailable = await isAppleAuthAvailable()
  if (!isAvailable) {
    return {
      type: 'error',
      error: new Error('Apple Sign-In is not available on this device'),
    }
  }

  let stage: 'nonce' | 'authorization' | 'credential' | 'supabase' = 'nonce'
  try {
    const nonce = await generateNonce()
    const hashedNonce = await hashNonce(nonce)

    stage = 'authorization'
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    })

    stage = 'credential'
    if (!credential.identityToken) {
      throw new Error('No identity token returned from Apple')
    }

    stage = 'supabase'
    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'apple',
      token: credential.identityToken,
      nonce,
    })
    if (error) throw error
    return { type: 'success' }
  } catch (error) {
    const code =
      stage === 'authorization' ? nativeAuthorizationCode(error) : undefined

    if (code === 'ERR_REQUEST_CANCELED') return { type: 'cancel' }

    const exception =
      error instanceof Error ? error : new Error('Unknown error')
    Sentry.captureException(exception, {
      tags: {
        operation:
          stage === 'supabase' ? 'appleAuthSupabaseSignIn' : 'appleAuthInit',
        apple_auth_stage: stage,
        ...(code && { apple_auth_code: code }),
      },
    })

    return {
      type: 'error',
      error:
        code === 'ERR_REQUEST_UNKNOWN'
          ? new Error(
              'Apple could not complete sign-in. Please try again or use another sign-in method.'
            )
          : exception,
    }
  }
}
