import { createSupabaseAuthDeadlineFetch } from './supabaseDeadlineFetch'
import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface SupabaseBrowserConfig {
  readonly url: string
  readonly publishableKey: string
}

export function readSupabaseBrowserConfig(): SupabaseBrowserConfig | null {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim() ?? ''
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''
  if (!url || !publishableKey) return null
  return { url, publishableKey }
}

let browserClient: SupabaseClient | null = null
let browserClientConfigKey: string | null = null

/**
 * Singleton browser client. The official SDK owns token persistence and refresh;
 * application code only supplies the public project URL and publishable key.
 */
export function getSupabaseBrowserClient(
  config = readSupabaseBrowserConfig(),
): SupabaseClient | null {
  if (!config) return null
  const configKey = config.url + '\n' + config.publishableKey
  if (browserClient && browserClientConfigKey === configKey) return browserClient

  browserClient = createClient(config.url, config.publishableKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    },
    global: {
      fetch: createSupabaseAuthDeadlineFetch(),
    },
  })
  browserClientConfigKey = configKey
  return browserClient
}
