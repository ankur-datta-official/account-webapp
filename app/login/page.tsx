'use client';

import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { getMeFromWorkspaceSession, type MeResponse } from '@/utils/api/me';
import { createClient, signInWithPassword } from '@/utils/supabase/client';

const workspaceContextKey = 'account:me';
const workspaceLoadError =
  'We signed you in, but could not load your workspace. Please try again.';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingAccessToken, setPendingAccessToken] = useState<string | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  const openWorkspace = (me: MeResponse) => {
    window.sessionStorage.setItem(workspaceContextKey, JSON.stringify(me));
    router.replace('/dashboard');
    router.refresh();
  };

  const loadWorkspace = async (accessToken: string) => {
    try {
      const me = await getMeFromWorkspaceSession(accessToken);
      setPendingAccessToken(null);
      setErrorMessage(null);
      openWorkspace(me);
    } catch {
      setPendingAccessToken(accessToken);
      setErrorMessage(workspaceLoadError);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();

    console.log('[Login] Checking session...');

    supabase.auth.getSession()
      .then(async ({ data, error }) => {
        if (!isMounted) {
          return;
        }

        if (error) {
          console.error('[Login] Session error:', error);
          setIsCheckingSession(false);
          return;
        }

        const accessToken = data.session?.access_token;
        console.log('[Login] Has access token:', !!accessToken);

        if (accessToken) {
          try {
            await loadWorkspace(accessToken);
          } catch (err) {
            console.error('[Login] loadWorkspace error:', err);
          }
        }

        if (isMounted) {
          setIsCheckingSession(false);
        }
      })
      .catch((err) => {
        console.error('[Login] getSession failed:', err);
        if (isMounted) {
          setIsCheckingSession(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setErrorMessage(null);

    const { data, error } = await signInWithPassword(email, password);

    if (error) {
      setErrorMessage('Unable to sign in with those credentials.');
      setIsSubmitting(false);
      return;
    }

    const accessToken = data.session?.access_token;

    if (!accessToken) {
      setErrorMessage('Sign-in completed, but no session was returned.');
      setIsSubmitting(false);
      return;
    }

    await loadWorkspace(accessToken);
    setIsSubmitting(false);
  };

  const handleRetry = async () => {
    if (!pendingAccessToken) {
      return;
    }

    setIsRetrying(true);
    setErrorMessage(null);
    await loadWorkspace(pendingAccessToken);
    setIsRetrying(false);
  };

  return (
    <main className="login-page">
      <section className="login-panel">
        <div className="login-heading">
          <p className="eyebrow">Enterprise Accounting</p>
          <h1>Sign in to your workspace</h1>
          <p>
            Use your company account to continue to the dashboard.
          </p>
        </div>

        <form className="login-form" onSubmit={handleLogin}>
          <label>
            Email
            <input
              autoComplete="email"
              disabled={isCheckingSession || isSubmitting}
              name="email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              required
              type="email"
              value={email}
            />
          </label>

          <label>
            Password
            <input
              autoComplete="current-password"
              disabled={isCheckingSession || isSubmitting}
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Your password"
              required
              type="password"
              value={password}
            />
          </label>

          <button disabled={isCheckingSession || isSubmitting} type="submit">
            {isCheckingSession
              ? 'Checking session...'
              : isSubmitting
                ? 'Signing in...'
                : 'Sign in'}
          </button>
        </form>

        {errorMessage ? (
          <div className="login-alert" role="alert">
            <p>{errorMessage}</p>
            {pendingAccessToken ? (
              <button
                className="secondary-action"
                disabled={isRetrying}
                onClick={handleRetry}
                type="button"
              >
                {isRetrying ? 'Retrying...' : 'Retry workspace'}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    </main>
  );
}
