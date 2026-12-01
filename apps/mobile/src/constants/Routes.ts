/**
 * Application routes constants
 * Centralized route definitions following Expo Router best practices
 * @see https://docs.expo.dev/router/reference/typed-routes/
 */

export const ROUTES = {
  // Auth routes
  AUTH: {
    LOGIN: '/(auth)/login' as const,
    SIGNUP: '/(auth)/signup' as const,
    FORGOT_PASSWORD: '/(auth)/forgot-password' as const,
    RESET_PASSWORD: '/(auth)/reset-password' as const,
  },

  // Main app routes
  TABS: {
    ROOT: '/(tabs)' as const,
    HOME: '/(tabs)' as const,
    COLLECTIONS: '/(tabs)' as const,
    ADD_WORD: '/(tabs)/add-word' as const,
    REVIEW: '/(tabs)/review' as const,
    SETTINGS: '/(tabs)/settings' as const,
  },

  // Dynamic routes - use functions for type safety
  COLLECTION_DETAIL: (id: string) => `/collection/${id}` as const,
  IMPORT_COLLECTION: (token: string) => `/import/${token}` as const,
  DICTIONARY_IMPORT: '/dictionary-import' as const,
  DICTIONARY_RECOVERY: '/dictionary-recovery' as const,
  OFFICIAL_CONTENT: '/official-content' as const,
  STARTER_PACK: '/starter-pack' as const,
  BATCH_CAPTURE: '/batch-capture' as const,
  AUDIO_REVIEW: '/audio-review' as const,
  VOCABULARY_PRACTICE: '/vocabulary-practice' as const,
  LEARNING_GUIDE: '/learning-guide' as const,

  // Other routes
  INSIGHTS: '/insights' as const,
  MODAL: '/modal' as const,
  ROOT: '/' as const,
} as const

/**
 * Helper functions for complex route operations
 */
export const RouteHelpers = {
  /**
   * Create auth redirect URL
   */
  createAuthRedirect: (targetRoute: string) =>
    `${ROUTES.AUTH.LOGIN}?redirect=${encodeURIComponent(targetRoute)}` as const,

  /**
   * Navigate back helper
   */
  back: () => 'BACK' as const,
} as const

/**
 * Type definitions for route parameters
 */
export type RouteParams = {
  'collection/[id]': { id: string }
  'import/[token]': { token: string }
  'official-content': Record<string, never>
  'starter-pack': { packId?: string; version?: string }
  'batch-capture': Record<string, never>
  'audio-review': Record<string, never>
  'learning-guide': { resetForE2E?: '1' }
}

export type Route = (typeof ROUTES)[keyof typeof ROUTES]
