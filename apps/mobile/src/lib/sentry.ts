import * as SentryLib from '@sentry/react-native'
import Constants from 'expo-constants'
import * as Updates from 'expo-updates'
import { supabaseIntegration } from '@supabase/sentry-js-integration'
import { sanitizeLogContext } from '@/utils/logSanitizer'
import { getSentryRuntimeConfig } from './sentryConfig'
import { scrubSyncHealthEvent } from './syncHealthPrivacy'
import {
  scrubReviewPreparationEvent,
  scrubReviewPreparationTransaction,
} from './reviewPreparationPrivacy'
import { supabase } from './supabaseClient'

// Flag to prevent multiple initializations
let sentryInitialized = false

export function initializeSentry() {
  if (sentryInitialized || Constants.expoConfig?.extra?.qaBuild === true) {
    return
  }

  // Get Supabase URL for filtering
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
  const runtimeConfig = getSentryRuntimeConfig()

  // Fixed-bundle QA runs must not send synthetic failures to the live project.
  SentryLib.init({
    dsn: 'https://b9380e4ad548d88fe5c8bfecabcdf2e3@o4506263035904000.ingest.us.sentry.io/4509999490727936',
    debug: false, // Disable debug logging to reduce noise
    enabled: true, // Enable Sentry in development for debugging
    sendDefaultPii: false,
    enableAutoSessionTracking: true,
    // Keep native Release Health grouping. Distinguish OTAs on error events.
    initialScope: {
      tags: { 'expo.update_id': Updates.updateId ?? 'embedded' },
    },
    environment: runtimeConfig.environment,
    release: runtimeConfig.release,
    dist: runtimeConfig.dist,
    beforeSend: event =>
      sanitizeLogContext(
        scrubReviewPreparationEvent(scrubSyncHealthEvent(event))
      ),
    beforeSendTransaction: event =>
      sanitizeLogContext(scrubReviewPreparationTransaction(event)),
    beforeSendSpan: span => sanitizeLogContext(span),
    beforeBreadcrumb: breadcrumb => sanitizeLogContext(breadcrumb),
    tracesSampleRate: runtimeConfig.tracesSampleRate,
    profilesSampleRate: runtimeConfig.profilesSampleRate,
    replaysSessionSampleRate: runtimeConfig.replaysSessionSampleRate,
    replaysOnErrorSampleRate: runtimeConfig.replaysOnErrorSampleRate,
    integrations: [
      SentryLib.reactNativeTracingIntegration({
        // Prevent duplicate spans for Supabase requests
        shouldCreateSpanForRequest: url => {
          if (!supabaseUrl) return true
          // Filter out Supabase REST API calls to avoid duplicate spans
          return !url.startsWith(`${supabaseUrl}/rest`)
        },
      }),
      SentryLib.mobileReplayIntegration({
        maskAllText: true,
        maskAllImages: true,
        maskAllVectors: true,
      }),
      // Supabase integration for tracing and breadcrumbs; explicit captures keep auth errors contextual.
      supabaseIntegration(supabase, SentryLib, {
        tracing: true,
        breadcrumbs: true,
        errors: false,
      }),
    ],
  })

  sentryInitialized = true
}

// Initialize Sentry immediately when this module is imported
initializeSentry()

// Always export the full Sentry for crash collection in development
export const Sentry = SentryLib
