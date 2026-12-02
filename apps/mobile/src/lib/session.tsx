import {
  ApiClientError,
  CLIENT_ROLES,
  isMfaChallenge,
  type AuthUser,
  type LoginResponse,
  type LoginResult,
} from '@smart-light/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, loadStoredTokens, saveTokens, setSessionExpiredHandler } from './api';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface SessionValue {
  status: Status;
  user: AuthUser | null;
  signIn: (email: string, password: string) => Promise<void>;
  /** Second sign-in step for accounts with an authenticator app. */
  verifyMfa: (challengeToken: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const ALLOWED = new Set<string>(CLIENT_ROLES.mobile);
/** How often to ask for the profile again after starting offline. */
const PROFILE_RETRY_MS = 15_000;
const SessionContext = createContext<SessionValue | null>(null);

export class WrongAppError extends Error {}

/** The password was right; the account also needs its authenticator code. */
export class MfaRequiredError extends Error {
  constructor(readonly challengeToken: string) {
    super('MFA required');
  }
}

/** The account must first set up an authenticator, which is done on the web console. */
export class MfaSetupRequiredError extends Error {}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);

  const clear = useCallback(() => {
    setUser(null);
    setStatus('signedOut');
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setSessionExpiredHandler(clear);
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function loadMe(): Promise<void> {
      try {
        const me = await api.request<AuthUser>('/v1/auth/me');
        if (stopped) return;
        setUser(me);
        setStatus(ALLOWED.has(me.role) ? 'signedIn' : 'signedOut');
      } catch (error) {
        if (stopped) return;
        // Offline at launch: keep the stored session so the app opens, and keep
        // asking for the profile until the network is back (screens need it to
        // tell which jobs are yours).
        if (error instanceof ApiClientError && error.code === 'NETWORK_ERROR') {
          setStatus('signedIn');
          retry = setTimeout(() => void loadMe(), PROFILE_RETRY_MS);
        } else {
          await saveTokens(null);
          setStatus('signedOut');
        }
      }
    }

    void (async () => {
      if (!(await loadStoredTokens())) {
        setStatus('signedOut');
        return;
      }
      await loadMe();
    })();
    return () => {
      stopped = true;
      clearTimeout(retry);
      setSessionExpiredHandler(null);
    };
  }, [clear]);

  const finish = useCallback(async (response: LoginResponse) => {
    if (!response.tokens) {
      throw new Error('Missing tokens');
    }
    await saveTokens(response.tokens);
    if (!ALLOWED.has(response.user.role)) {
      await api.request('/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
      await saveTokens(null);
      throw new WrongAppError();
    }
    setUser(response.user);
    setStatus('signedIn');
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const result = await api.request<LoginResult>('/v1/auth/login', {
        method: 'POST',
        body: { email, password, client: 'mobile' },
      });
      if (isMfaChallenge(result)) {
        if (result.mfa.status === 'setup') throw new MfaSetupRequiredError();
        throw new MfaRequiredError(result.mfa.challengeToken);
      }
      await finish(result);
    },
    [finish],
  );

  const verifyMfa = useCallback(
    async (challengeToken: string, code: string) => {
      await finish(
        await api.request<LoginResponse>('/v1/auth/login/mfa', {
          method: 'POST',
          body: { challengeToken, code },
        }),
      );
    },
    [finish],
  );

  const signOut = useCallback(async () => {
    await api.request('/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    await saveTokens(null);
    clear();
  }, [clear]);

  const value = useMemo(
    () => ({ status, user, signIn, verifyMfa, signOut }),
    [status, user, signIn, verifyMfa, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error('useSession must be used inside SessionProvider');
  }
  return value;
}
