import { supabase } from '@/lib/supabase'
import { Sentry } from '@/lib/sentry'
import type { AccessLevel, UserAccessLevel } from '@/types/database'
import {
  logSupabaseError,
  isConnectivityError,
  logConnectivityFailure,
} from '@/utils/logger'
import type {
  PostgrestError,
  PostgrestMaybeSingleResponse,
} from '@supabase/supabase-js'

type Result<T, E = string> =
  { success: true; data: T } | { success: false; error: E }

export enum AccessControlError {
  NOT_FOUND = 'ACCESS_LEVEL_NOT_FOUND',
  DATABASE_ERROR = 'DATABASE_ERROR',
  NETWORK_ERROR = 'NETWORK_ERROR',
  UNAUTHORIZED = 'UNAUTHORIZED',
  UNKNOWN_ERROR = 'UNKNOWN_ERROR',
}

type AccessLevelResult = Result<AccessLevel, AccessControlError>
type AccessLevelResponse = PostgrestMaybeSingleResponse<{
  access_level: AccessLevel
}>

class AccessControlService {
  private readonly accessLevelRecoveries = new Map<
    string,
    Promise<AccessLevelResult>
  >()

  /**
   * Get access level for the current user
   */
  async getUserAccessLevel(userId: string): Promise<AccessLevelResult> {
    const activeRecovery = this.accessLevelRecoveries.get(userId)
    if (activeRecovery) return activeRecovery

    try {
      const response = await this.fetchUserAccessLevel(userId)
      return this.isRecoverableJwtError(response.error)
        ? this.recoverAccessLevel(userId, response)
        : this.accessLevelResult(userId, response)
    } catch (error) {
      return this.accessLevelLookupFailure(userId, error)
    }
  }

  private accessLevelResult(
    userId: string,
    { data, error }: AccessLevelResponse
  ): AccessLevelResult {
    if (error) {
      if (isConnectivityError(error)) return this.networkFailure()
      logSupabaseError('Failed to fetch user access level', error, {
        operation: 'getUserAccessLevel',
        userId,
      })
      return { success: false, error: AccessControlError.DATABASE_ERROR }
    }

    if (!data) {
      Sentry.addBreadcrumb({
        category: 'access_control',
        message: 'User access level not found, defaulting to read_only',
        data: { userId },
        level: 'warning',
      })
      return { success: true, data: 'read_only' }
    }
    return { success: true, data: data.access_level }
  }

  private accessLevelLookupFailure(
    userId: string,
    error: unknown
  ): AccessLevelResult {
    if (isConnectivityError(error)) return this.networkFailure()
    Sentry.captureException(error, {
      tags: { operation: 'getUserAccessLevel' },
      extra: { userId },
    })
    return { success: false, error: AccessControlError.UNKNOWN_ERROR }
  }

  private networkFailure(): AccessLevelResult {
    logConnectivityFailure('getUserAccessLevel')
    return { success: false, error: AccessControlError.NETWORK_ERROR }
  }

  private fetchUserAccessLevel(userId: string) {
    return supabase
      .from('user_access_levels')
      .select('access_level')
      .eq('user_id', userId)
      .maybeSingle()
  }

  private isRecoverableJwtError(error: PostgrestError | null): boolean {
    if (!error) return false
    const message = error.message.toLowerCase()
    return (
      ((error.code === 'PGRST301' || error.code === 'PGRST303') &&
        message.startsWith('jwt expired')) ||
      (error.code === 'PGRST303' && message.includes('jwt issued at future'))
    )
  }

  private recoverAccessLevel(
    userId: string,
    rejectedResponse: AccessLevelResponse
  ): Promise<AccessLevelResult> {
    const activeRecovery = this.accessLevelRecoveries.get(userId)
    if (activeRecovery) return activeRecovery

    // TOKEN_REFRESHED can start another lookup before the retry finishes.
    const recovery = Promise.resolve()
      .then(async () => {
        const refreshed = await this.refreshAccessLevelSession(userId)
        const response = refreshed
          ? await this.fetchUserAccessLevel(userId)
          : rejectedResponse
        return this.accessLevelResult(userId, response)
      })
      .catch(error => this.accessLevelLookupFailure(userId, error))
      .finally(() => this.accessLevelRecoveries.delete(userId))
    this.accessLevelRecoveries.set(userId, recovery)
    return recovery
  }

  private async refreshAccessLevelSession(userId: string): Promise<boolean> {
    try {
      const { data, error } = await supabase.auth.refreshSession()
      if (error || data.session?.user?.id !== userId) {
        Sentry.addBreadcrumb({
          category: 'access_control',
          message: 'Session refresh failed after access level JWT rejection',
          level: 'warning',
          data: { reason: error ? 'refresh_failed' : 'no_matching_session' },
        })
        return false
      }

      Sentry.addBreadcrumb({
        category: 'access_control',
        message: 'Session refreshed after access level JWT rejection',
        level: 'info',
      })
      return true
    } catch {
      Sentry.addBreadcrumb({
        category: 'access_control',
        message: 'Session refresh threw after access level JWT rejection',
        level: 'warning',
      })
      return false
    }
  }

  /**
   * Check if user has full access
   */
  async hasFullAccess(userId: string): Promise<boolean> {
    const result = await this.getUserAccessLevel(userId)

    if (!result.success) {
      // Default to read-only on error
      return false
    }

    return result.data === 'full_access'
  }

  /**
   * Check if user has read-only access
   */
  async isReadOnly(userId: string): Promise<boolean> {
    const hasFullAccessResult = await this.hasFullAccess(userId)
    return !hasFullAccessResult
  }

  /**
   * Get full user access level details
   */
  async getUserAccessDetails(
    userId: string
  ): Promise<Result<UserAccessLevel, AccessControlError>> {
    try {
      const { data, error } = await supabase
        .from('user_access_levels')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle()

      if (error) {
        logSupabaseError('Failed to fetch user access details', error, {
          operation: 'getUserAccessDetails',
          userId,
        })

        return { success: false, error: AccessControlError.DATABASE_ERROR }
      }

      if (!data) {
        return { success: false, error: AccessControlError.NOT_FOUND }
      }

      return { success: true, data }
    } catch (error) {
      Sentry.captureException(error, {
        tags: { operation: 'getUserAccessDetails' },
        extra: { userId },
      })

      return { success: false, error: AccessControlError.UNKNOWN_ERROR }
    }
  }
}

export const accessControlService = new AccessControlService()

export default accessControlService
