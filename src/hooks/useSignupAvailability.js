import { useCallback, useEffect, useState } from 'react';
import { getLoginConfig } from '@/lib/api';
import { supabaseConfigured } from '@/lib/supabaseAuth';

/**
 * Whether companies can sign themselves up: the backend says so (`GET /api/auth/login-config`) and this build has a
 * Supabase project to create identities in.
 * → `{ status: 'loading' | 'open' | 'closed' | 'unreachable', retry }`.
 */
export default function useSignupAvailability() {
  const [status, setStatus] = useState(() => (supabaseConfigured() ? 'loading' : 'closed'));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!supabaseConfigured()) return undefined;
    let live = true;
    setStatus('loading');
    getLoginConfig()
      .then((response) => { if (live) setStatus(response?.data?.signup_enabled ? 'open' : 'closed'); })
      .catch((error) => { if (live) setStatus(error?.response ? 'closed' : 'unreachable'); });
    return () => { live = false; };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { status, retry };
}
