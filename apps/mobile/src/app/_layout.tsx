import FontAwesome from '@expo/vector-icons/FontAwesome'
import {
  DarkTheme as NavigationDarkTheme,
  DefaultTheme,
  ThemeProvider,
} from 'expo-router/react-navigation'
import { useFonts } from 'expo-font'
import {
  ErrorBoundary as ExpoRouterErrorBoundary,
  type ErrorBoundaryProps,
  Stack,
  useRouter,
} from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import * as Linking from 'expo-linking'
import { useEffect, useRef } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import 'react-native-reanimated'
import { Sentry } from '@/lib/sentry'
import { listenForReminder } from '@/services/dailyReminder'
import { useRuntimeDiagnostics } from '@/hooks/useRuntimeDiagnostics'
import { AppToast } from '@/components/AppToast'
import { Colors } from '@/constants/Colors'
import { ROUTES } from '@/constants/Routes'

import { Platform, useColorScheme } from 'react-native'
import {
  SimpleAuthProvider,
  useSimpleAuth,
} from '@/contexts/SimpleAuthProvider'
import { AudioProvider } from '@/contexts/AudioContext'
import { parseAuthDeepLink } from '@/lib/authDeepLink'
import { handleOAuthCallback } from '@/lib/googleAuth'

// Capture navigation-tree errors in Sentry while keeping Expo Router fallback UI.
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const lastCapturedSignature = useRef<string | null>(null)

  useEffect(() => {
    const signature = `${error.name}:${error.message}:${error.stack ?? ''}`
    if (lastCapturedSignature.current === signature) {
      return
    }

    lastCapturedSignature.current = signature

    Sentry.captureException(error, {
      tags: {
        operation: 'expoRouterErrorBoundary',
        errorBoundary: 'rootLayout',
      },
      extra: {
        message: error.message,
        stack: error.stack,
        stackPreview: error.stack?.split('\n').slice(0, 5).join('\n'),
      },
      fingerprint: ['root-layout-error-boundary', error.name, error.message],
    })
  }, [error])

  return <ExpoRouterErrorBoundary error={error} retry={retry} />
}

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync()

export default Sentry.wrap(function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    ...FontAwesome.font,
  })

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error
  }, [error])

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync()
    }
  }, [loaded])

  if (!loaded) {
    return null
  }

  // SIMPLE: No session handling, just show auth screens with a simple provider
  return (
    <SimpleAuthProvider>
      <AudioProvider>
        <RootLayoutNav />
      </AudioProvider>
    </SimpleAuthProvider>
  )
})

function RootLayoutNav() {
  useRuntimeDiagnostics()
  const colorScheme = useColorScheme()
  const router = useRouter()
  const { preparePasswordRecovery } = useSimpleAuth()

  useEffect(
    () => listenForReminder(() => router.navigate(ROUTES.TABS.REVIEW)),
    [router]
  )

  // Handle deep links
  useEffect(() => {
    const handleDeepLink = async (url: string) => {
      const authCallback = parseAuthDeepLink(url)

      if (authCallback.kind === 'password-recovery') {
        await preparePasswordRecovery(authCallback.tokens)
        router.replace(ROUTES.AUTH.RESET_PASSWORD)
        return
      }

      if (authCallback.kind === 'primary-session') {
        // A warm app can still be on the confirmation screen after setSession.
        if (await handleOAuthCallback(url)) router.replace('/')
        return
      }

      if (authCallback.kind === 'invalid-auth-callback') {
        Sentry.addBreadcrumb({
          category: 'auth.callback',
          level: 'warning',
          message: 'Invalid auth callback ignored',
          data: { reason: authCallback.reason },
        })
        return
      }

      const { hostname, path } = Linking.parse(url)

      // Handle dutchlearning://share/TOKEN - redirect directly to the import screen
      if (hostname === 'share' && path) {
        const token = path.replace('/', '') // Remove the leading slash
        if (token) {
          router.push(ROUTES.IMPORT_COLLECTION(token))
        }
      }
    }

    // Handle initial URL if app was opened by a deep link
    Linking.getInitialURL().then(url => {
      if (url) {
        handleDeepLink(url)
      }
    })

    // Handle later deep links while the app is running
    const subscription = Linking.addEventListener('url', ({ url }) => {
      handleDeepLink(url)
    })

    return () => subscription?.remove()
  }, [preparePasswordRecovery, router])

  // Create a custom dark theme with our color palette
  const CustomDarkTheme = {
    ...NavigationDarkTheme,
    colors: {
      ...NavigationDarkTheme.colors,
      background: Colors.dark.background, // Our main background #1C1C1E
      card: Colors.dark.backgroundSecondary, // Navigation card background
      text: Colors.dark.text, // Main text
      border: Colors.neutral[700], // Borders (e.g., header bottom)
      primary: Colors.dark.tint, // Active elements
    },
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider
        value={colorScheme === 'dark' ? CustomDarkTheme : DefaultTheme}
      >
        {Platform.OS === 'android' && <StatusBar style="auto" />}
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="collection/[id]"
            options={{ headerShown: true }}
          />
          <Stack.Screen name="import/[token]" options={{ headerShown: true }} />
          <Stack.Screen
            name="official-content"
            options={{ headerShown: true }}
          />
          <Stack.Screen name="starter-pack" options={{ headerShown: true }} />
          <Stack.Screen
            name="batch-capture"
            options={{
              headerShown: true,
              title: 'Batch Quick Capture',
              headerBackTitle: 'Add Word',
            }}
          />
          <Stack.Screen name="audio-review" options={{ headerShown: false }} />
          <Stack.Screen name="teacher" options={{ headerShown: true }} />
          <Stack.Screen
            name="vocabulary-practice"
            options={{ headerShown: true }}
          />
          <Stack.Screen
            name="learning-guide"
            options={{
              headerShown: true,
              title: 'Learning Guide',
              headerBackTitle: 'Back',
            }}
          />
          <Stack.Screen
            name="insights"
            options={{ headerShown: true, title: 'Review Insights' }}
          />
          <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
        </Stack>
        <AppToast />
      </ThemeProvider>
    </GestureHandlerRootView>
  )
}
