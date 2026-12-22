import webpush from 'npm:web-push@3.6.7'

type Delivery = { lease: string; endpoint: string; day: string }
type Vapid = { publicKey: string; privateKey: string }

export function endpointAllowed(endpoint: string) {
  if (
    !/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9._~:/%+=?-]+$/.test(endpoint) ||
    endpoint.length > 1800
  )
    return false
  try {
    const { hostname, pathname } = new URL(endpoint)
    if (pathname === '/') return false
    return (
      [
        'fcm.googleapis.com',
        'updates.push.services.mozilla.com',
        'web.push.apple.com',
      ].includes(hostname) ||
      /^[a-z0-9-]+\.notify\.windows\.com$/.test(hostname)
    )
  } catch {
    return false
  }
}

export async function send(
  { lease, endpoint, day }: Delivery,
  keys: Vapid,
  transport: typeof fetch = fetch
) {
  if (!endpointAllowed(endpoint)) return { lease, day, status: 410 }
  try {
    // A payload-free push wakes a fixed notification in our worker. No
    // subscription encryption keys, user IDs, counts or card data are sent.
    const request = webpush.generateRequestDetails({ endpoint }, null, {
      TTL: 900,
      urgency: 'normal',
      topic: 'woordenaar-daily',
      vapidDetails: { subject: 'https://woordenaar.app', ...keys },
    })
    const response = await transport(endpoint, {
      method: 'POST',
      headers: request.headers,
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    await response.body?.cancel()
    return { lease, day, status: response.status }
  } catch {
    return { lease, day, status: 503 }
  }
}
export type { Delivery }
