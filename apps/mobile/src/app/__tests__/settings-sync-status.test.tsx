import React, { useEffect } from 'react'
import * as ReactNative from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { useFocusEffect } from 'expo-router/react-navigation'
import SettingsScreen from '../(tabs)/settings'
import { syncManager, type SyncResult } from '@/services/syncManager'
import {
  syncStatusService,
  type SyncStatusSnapshot,
} from '@/services/syncStatusService'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { ToastService } from '@/components/AppToast'
import { ToastType } from '@/constants/ToastConstants'
import { Colors } from '@/constants/Colors'

jest.mock('expo-router/react-navigation', () => ({ useFocusEffect: jest.fn() }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock('@/components/PlatformBlurView', () => ({
  PlatformBlurView: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/UpdateStatusBadge', () => ({
  UpdateStatusBadge: () => null,
}))
jest.mock('@/hooks/useSessionUser', () => ({ useSessionUser: () => null }))
jest.mock('@/contexts/SimpleAuthProvider', () => ({
  useSimpleAuth: () => ({ signOut: jest.fn(), loading: false }),
}))
jest.mock('@/components/AppToast', () => ({
  ToastService: { show: jest.fn() },
}))
jest.mock('@/lib/supabaseClient')
jest.mock('@/lib/supabase')
jest.mock('@/db/wordRepository')
jest.mock('@/services/syncManager', () => ({
  syncManager: { performSync: jest.fn(), subscribeSyncStatus: jest.fn() },
}))
jest.mock('@/services/syncStatusService', () => ({
  syncStatusService: { getSnapshot: jest.fn() },
}))

const completedAt = '2026-09-06T13:00:00.000Z'
const SYNC_BUTTON_ID = 'force-sync-button'
const UP_TO_DATE_LABEL = 'Up to date'
const NO_COMPLETE_SYNC_LABEL = 'Not completed yet'
const LEGAL_LINKS = [
  [
    'Privacy Policy',
    'https://www.termsfeed.com/live/3e576e8c-54c9-4543-b808-890d7c98f662',
  ],
  [
    'Terms and Conditions',
    'https://www.termsfeed.com/live/855aec0d-a235-42e8-af6f-28166c93901a',
  ],
  [
    'License Agreement',
    'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
  ],
] as const
const snapshot = (lastSyncAt: string | null): SyncStatusSnapshot => ({
  totalLocalWords: 0,
  totalLocalCollections: 0,
  totalLocalProgress: 0,
  pendingWords: 0,
  pendingCollections: 0,
  pendingProgress: 0,
  pendingUploads: 0,
  pendingDownloads: 0,
  totalPending: 0,
  lastSyncAt,
  isOnline: true,
})
const successfulSync: SyncResult = {
  success: true,
  wordsSynced: 0,
  progressSynced: 0,
  timestamp: completedAt,
}

describe('Settings sync status integration', () => {
  const originalState = useApplicationStore.getState()
  let listener: (result: SyncResult) => void
  beforeEach(() => {
    jest.clearAllMocks()
    useApplicationStore.setState({
      currentUserId: 'qa-settings-user',
      userAccessLevel: 'full_access',
    })
    jest
      .mocked(useFocusEffect)
      .mockImplementation(function useMockFocus(effect) {
        useEffect(effect, [effect])
      })
    jest
      .mocked(syncManager.subscribeSyncStatus)
      .mockImplementation(callback => {
        listener = callback
        return jest.fn()
      })
    jest
      .mocked(syncStatusService.getSnapshot)
      .mockReset()
      .mockResolvedValue(snapshot(null))
    jest
      .mocked(syncManager.performSync)
      .mockReset()
      .mockResolvedValue(successfulSync)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    useApplicationStore.setState(originalState)
  })

  it.each(LEGAL_LINKS)('opens %s via HTTPS', async (label, url) => {
    const openURL = jest
      .spyOn(ReactNative.Linking, 'openURL')
      .mockResolvedValue(undefined)
    const screen = await render(<SettingsScreen />)
    await act(async () => fireEvent.press(screen.getByText(label)))
    expect(openURL).toHaveBeenCalledWith(url)
    expect(ToastService.show).not.toHaveBeenCalled()
  })

  it.each(LEGAL_LINKS)('handles rejection when opening %s', async label => {
    jest
      .spyOn(ReactNative.Linking, 'openURL')
      .mockRejectedValue(new Error('No browser available'))
    const screen = await render(<SettingsScreen />)
    await act(async () => fireEvent.press(screen.getByText(label)))
    expect(ToastService.show).toHaveBeenCalledWith(
      'Could not open link. Please try again.',
      ToastType.ERROR
    )
  })

  it.each([
    ['light', Colors.success.DEFAULT],
    ['dark', Colors.success.darkModeChipText],
  ] as const)(
    'uses an opaque success text token for the %s sync badge',
    async (theme, expectedColor) => {
      jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(theme)
      jest
        .mocked(syncStatusService.getSnapshot)
        .mockResolvedValue(snapshot(completedAt))
      const screen = await render(<SettingsScreen />)
      const badge = await screen.findByText(UP_TO_DATE_LABEL)
      expect(badge).toHaveStyle({ color: expectedColor })
      // A translucent chip-background token must never become the text color.
      expect(expectedColor).toMatch(/^#[\da-f]{6}$/i)
    }
  )

  it.each(['light', 'dark'] as const)(
    'updates the open %s screen on automatic synchronization',
    async theme => {
      jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(theme)
      const screen = await render(<SettingsScreen />)
      await waitFor(() =>
        expect(screen.getByText('No complete sync yet')).toBeTruthy()
      )
      expect(screen.getByText(NO_COMPLETE_SYNC_LABEL)).toBeTruthy()
      jest
        .mocked(syncStatusService.getSnapshot)
        .mockResolvedValue(snapshot(completedAt))
      await act(async () => listener(successfulSync))
      expect(screen.getByText(UP_TO_DATE_LABEL)).toBeTruthy()
      expect(screen.queryByText(NO_COMPLETE_SYNC_LABEL)).toBeNull()
      expect(syncManager.performSync).not.toHaveBeenCalled()
    }
  )

  it.each(['light', 'dark'] as const)(
    'shows pending hydration after a failed sync and recovery in %s mode',
    async theme => {
      jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(theme)
      jest
        .mocked(syncStatusService.getSnapshot)
        .mockResolvedValue(snapshot(completedAt))
      const screen = await render(<SettingsScreen />)
      await screen.findByText(UP_TO_DATE_LABEL)
      jest.mocked(syncStatusService.getSnapshot).mockResolvedValue({
        ...snapshot(completedAt),
        pendingWords: 1,
        pendingDownloads: 1,
        totalPending: 1,
      })
      await act(async () =>
        listener({
          ...successfulSync,
          success: false,
          error: 'Missing revision',
        })
      )
      expect(screen.getByText('1 pending')).toBeTruthy()
      expect(screen.queryByText(UP_TO_DATE_LABEL)).toBeNull()
      expect(screen.queryByText(NO_COMPLETE_SYNC_LABEL)).toBeNull()
      jest
        .mocked(syncStatusService.getSnapshot)
        .mockResolvedValue(snapshot(completedAt))
      await act(async () => listener(successfulSync))
      expect(screen.getByText(UP_TO_DATE_LABEL)).toBeTruthy()
      expect(screen.queryByText('1 pending')).toBeNull()
    }
  )

  it.each(['light', 'dark'] as const)(
    'distinguishes pending downloads from uploads before any complete sync in %s mode',
    async theme => {
      jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(theme)
      jest.mocked(syncStatusService.getSnapshot).mockResolvedValue({
        ...snapshot(null),
        totalLocalWords: 2105,
        totalLocalCollections: 22,
        pendingWords: 2105,
        pendingDownloads: 2105,
        totalPending: 2105,
      })
      const screen = await render(<SettingsScreen />)
      await screen.findByText('2105 pending')
      expect(screen.getByTestId('sync-upload-count')).toHaveTextContent('0')
      expect(screen.getByTestId('sync-download-count')).toHaveTextContent(
        '2105'
      )
      expect(screen.getByText('To upload')).toBeTruthy()
      expect(screen.getByText('To download')).toBeTruthy()
      expect(screen.getByText('Last complete sync')).toBeTruthy()
      expect(screen.getByText(NO_COMPLETE_SYNC_LABEL)).toBeTruthy()
      expect(screen.queryByText(UP_TO_DATE_LABEL)).toBeNull()
      expect(syncManager.performSync).not.toHaveBeenCalled()
      jest.mocked(syncStatusService.getSnapshot).mockResolvedValue({
        ...snapshot(null),
        pendingWords: 1,
        pendingUploads: 1,
        pendingDownloads: 1,
        totalPending: 1,
      })
      await act(async () =>
        listener({
          ...successfulSync,
          success: false,
          error: 'Content unavailable',
        })
      )
      expect(screen.getByText('1 pending')).toBeTruthy()
      expect(screen.getByTestId('sync-upload-count')).toHaveTextContent('1')
      expect(screen.getByTestId('sync-download-count')).toHaveTextContent('1')
      expect(screen.getByText(NO_COMPLETE_SYNC_LABEL)).toBeTruthy()
    }
  )

  it('refreshes after manual sync and keeps the previous success after a failed retry', async () => {
    const screen = await render(<SettingsScreen />)
    await waitFor(() =>
      expect(screen.getByTestId(SYNC_BUTTON_ID)).toBeEnabled()
    )
    jest
      .mocked(syncStatusService.getSnapshot)
      .mockResolvedValue(snapshot(completedAt))
    await fireEvent.press(screen.getByTestId(SYNC_BUTTON_ID))
    await waitFor(() => expect(screen.getByText(UP_TO_DATE_LABEL)).toBeTruthy())
    expect(syncManager.performSync).toHaveBeenCalledWith('qa-settings-user')
    jest.mocked(syncManager.performSync).mockResolvedValueOnce({
      ...successfulSync,
      success: false,
      error: 'Network unavailable',
    })
    await fireEvent.press(screen.getByTestId(SYNC_BUTTON_ID))
    await waitFor(() =>
      expect(screen.getByTestId(SYNC_BUTTON_ID)).toBeEnabled()
    )
    expect(syncManager.performSync).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(NO_COMPLETE_SYNC_LABEL)).toBeNull()
  })
})

// These fixtures exercise pre-profile sessions and have no profile endpoint.
jest.mock('@/hooks/useLearningProfile', () => ({
  ...jest.requireActual('@/hooks/useLearningProfile'),
  profileEditable: false,
  useLearningProfile: () => ({
    loading: false,
    store: null,
    profile: jest.requireActual('@woordenaar/domain').openScope,
  }),
}))
