'use client';

/**
 * Sign-in and consent for connecting an AI assistant (MCP, read-only). The
 * assistant sends the user here through the API's OAuth server; every decision
 * (password, two-factor, lockout, role, scopes, grant) is made by the API at
 * /api/oauth/interaction. This page only shows the steps.
 */
import {
  ApiClientError,
  createApiClient,
  type McpScope,
  type OAuthInteraction,
  type OAuthStepResponse,
} from '@smart-light/shared';
import {
  Alert,
  BrandMark,
  Button,
  Card,
  CodeForm,
  Field,
  Input,
  SkipLink,
  Spinner,
} from '@smart-light/ui';
import { Bot, Check, ShieldCheck, X } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';

/** Always same-origin: the OAuth issuer is this site's /api/oauth. */
const interactionApi = createApiClient({
  baseUrl: '/api/oauth/interaction',
  credentials: 'include',
});

const KNOWN_ERRORS = new Set([
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'ACCOUNT_DISABLED',
  'TENANT_SUSPENDED',
  'ROLE_NOT_ALLOWED',
  'MFA_SETUP_REQUIRED',
  'INVALID_MFA_CODE',
  'MFA_CHALLENGE_INVALID',
  'OAUTH_INTERACTION_EXPIRED',
  'OAUTH_NO_SCOPE',
  'TOO_MANY_REQUESTS',
  'NETWORK_ERROR',
]);

const SCOPE_KEYS: Record<McpScope, string> = {
  'lighting:read': 'lighting',
  'alerts:read': 'alerts',
  'reports:read': 'reports',
  'workorders:read': 'workorders',
  'inventory:read': 'inventory',
};

type Step =
  | { kind: 'loading' }
  | { kind: 'expired' }
  | { kind: 'login' }
  | { kind: 'mfa'; challengeToken: string }
  | { kind: 'consent'; interaction: OAuthInteraction }
  | { kind: 'leaving' };

/** Only follow redirects back into this site's OAuth server. */
function safeRedirect(target: string): string | null {
  try {
    const url = new URL(target, window.location.origin);
    return url.origin === window.location.origin && url.pathname.startsWith('/api/oauth/')
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export default function OAuthPage() {
  const t = useTranslations('OAuth');
  const tMfa = useTranslations('Mfa');
  const tCommon = useTranslations('Common');
  const params = useParams<{ uid: string }>();
  const uid = useMemo(() => (/^[\w-]{10,64}$/.test(params.uid) ? params.uid : null), [params.uid]);

  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [details, setDetails] = useState<OAuthInteraction | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const errorText = (code: string | null) =>
    code ? t(`errors.${(KNOWN_ERRORS.has(code) ? code : 'generic') as 'generic'}`) : null;

  useEffect(() => {
    if (!uid) {
      setStep({ kind: 'expired' });
      return;
    }
    interactionApi
      .request<OAuthInteraction>(`/${uid}/details`)
      .then((interaction) => {
        setDetails(interaction);
        setStep(
          interaction.step === 'consent' ? { kind: 'consent', interaction } : { kind: 'login' },
        );
      })
      .catch(() => setStep({ kind: 'expired' }));
  }, [uid]);

  function follow(result: OAuthStepResponse) {
    if (result.step === 'mfa') {
      setStep({ kind: 'mfa', challengeToken: result.challengeToken });
    } else if (result.step === 'consent') {
      setDetails(result.interaction);
      setStep({ kind: 'consent', interaction: result.interaction });
    } else {
      const target = safeRedirect(result.redirectTo);
      if (!target) {
        setErrorCode('generic');
        return;
      }
      setStep({ kind: 'leaving' });
      window.location.assign(target);
    }
  }

  async function post(path: string, body: unknown) {
    setBusy(true);
    setErrorCode(null);
    try {
      follow(
        await interactionApi.request<OAuthStepResponse>(`/${uid}${path}`, { method: 'POST', body }),
      );
    } catch (error) {
      const code = error instanceof ApiClientError ? error.code : 'generic';
      if (code === 'OAUTH_INTERACTION_EXPIRED') {
        setStep({ kind: 'expired' });
      } else if (code === 'MFA_CHALLENGE_INVALID' || code === 'ACCOUNT_LOCKED') {
        setPassword('');
        setStep({ kind: 'login' });
      }
      setErrorCode(code);
    } finally {
      setBusy(false);
    }
  }

  function onLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void post('/login', { email, password });
  }

  const clientName = details?.client.name ?? null;

  return (
    <>
      <SkipLink label={tCommon('skipToContent')} />
      <main id="main-content" className="grid min-h-dvh place-items-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <BrandMark className="size-11" />
              <div className="leading-tight">
                <p className="font-semibold">{tCommon('productName')}</p>
                <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
              </div>
            </div>
            <LocaleSwitcher />
          </div>

          <Card className="p-6 sm:p-8">
            {step.kind === 'loading' || step.kind === 'leaving' ? (
              <>
                <h1 className="sr-only">{t('title')}</h1>
                <Spinner label={step.kind === 'leaving' ? t('returning') : tCommon('loading')} />
              </>
            ) : step.kind === 'expired' ? (
              <>
                <h1 className="text-2xl font-semibold">{t('expiredTitle')}</h1>
                <p className="mt-2 text-muted-foreground">{t('expiredBody')}</p>
              </>
            ) : step.kind === 'login' ? (
              <>
                <h1 className="text-2xl font-semibold">{t('title')}</h1>
                <p className="mt-1 text-muted-foreground">{t('loginBody')}</p>
                {details ? (
                  <p className="mt-3 flex items-start gap-2 text-sm">
                    <Bot aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    <span>
                      {t('requestedBy', { name: clientName ?? t('unnamedClient') })}{' '}
                      <span className="text-muted-foreground">({t('clientUnverified')})</span>
                    </span>
                  </p>
                ) : null}
                <form className="mt-6 grid gap-4" onSubmit={onLogin} noValidate>
                  {errorText(errorCode) ? (
                    <Alert tone="danger">{errorText(errorCode)}</Alert>
                  ) : null}
                  <Field label={t('email')} required>
                    {({ id, describedBy }) => (
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        type="email"
                        autoComplete="username"
                        inputMode="email"
                        required
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label={t('password')} required>
                    {({ id, describedBy }) => (
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        type="password"
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                    )}
                  </Field>
                  <Button type="submit" size="lg" disabled={busy || !email || !password}>
                    {busy ? t('signingIn') : t('signIn')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void post('/abort', {})}
                  >
                    {t('deny')}
                  </Button>
                </form>
              </>
            ) : step.kind === 'mfa' ? (
              <>
                <h1 className="text-2xl font-semibold">{tMfa('verifyTitle')}</h1>
                <p className="mt-1 mb-6 text-muted-foreground">{tMfa('verifyBody')}</p>
                <CodeForm
                  labels={{
                    code: tMfa('code'),
                    codeHint: tMfa('codeHint'),
                    submit: tMfa('verify'),
                    submitting: tMfa('verifying'),
                  }}
                  error={errorText(errorCode)}
                  onSubmit={(code) => post('/mfa', { challengeToken: step.challengeToken, code })}
                />
              </>
            ) : (
              <>
                <h1 className="text-2xl font-semibold">{t('consentTitle')}</h1>
                <p className="mt-3 flex items-start gap-2">
                  <Bot aria-hidden="true" className="mt-1 size-4 shrink-0" />
                  <span>
                    <span className="font-medium">{clientName ?? t('unnamedClient')}</span>{' '}
                    <span className="text-sm text-muted-foreground">({t('clientUnverified')})</span>
                  </span>
                </p>
                {step.interaction.signedInAs ? (
                  <dl className="mt-4 grid gap-1 text-sm">
                    <div>
                      <dt className="inline text-muted-foreground">{t('signedInAs')}: </dt>
                      <dd className="inline">
                        {step.interaction.signedInAs.name} ({step.interaction.signedInAs.email})
                      </dd>
                    </div>
                    <div>
                      <dt className="inline text-muted-foreground">{t('municipality')}: </dt>
                      <dd className="inline">
                        {step.interaction.signedInAs.tenantName ?? t('platformAccount')}
                      </dd>
                    </div>
                  </dl>
                ) : null}

                <h2 className="mt-6 font-semibold">{t('permissionsTitle')}</h2>
                <ul className="mt-2 grid gap-2">
                  {step.interaction.scopes.map(({ scope }) => (
                    <li key={scope} className="flex items-start gap-2 text-sm">
                      <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                      {t(`scopes.${SCOPE_KEYS[scope]}` as 'scopes.lighting')}
                    </li>
                  ))}
                </ul>
                {step.interaction.scopes.length === 0 ? (
                  <Alert tone="warning" className="mt-3">
                    {t('errors.OAUTH_NO_SCOPE')}
                  </Alert>
                ) : null}
                {step.interaction.withheldScopes.length > 0 ||
                step.interaction.roleLimits.length > 0 ? (
                  <>
                    <h2 className="mt-5 font-semibold">{t('withheldTitle')}</h2>
                    <ul className="mt-2 grid gap-2">
                      {step.interaction.withheldScopes.map((scope) => (
                        <li key={scope} className="flex items-start gap-2 text-sm">
                          <X aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
                          {t(`scopes.${SCOPE_KEYS[scope]}` as 'scopes.lighting')}
                        </li>
                      ))}
                      {step.interaction.roleLimits.map((limit) => (
                        <li key={limit} className="flex items-start gap-2 text-sm">
                          <X aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
                          {t(`roleLimits.${limit}`)}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-sm text-muted-foreground">{t('withheldReason')}</p>
                  </>
                ) : null}
                <Alert tone="info" className="mt-4">
                  {t('readOnly')}
                </Alert>
                <p className="mt-3 text-sm text-muted-foreground">
                  {t('returnTo', { host: step.interaction.client.redirectHost })}
                </p>
                {errorText(errorCode) ? (
                  <Alert tone="danger" className="mt-4">
                    {errorText(errorCode)}
                  </Alert>
                ) : null}
                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  <Button
                    type="button"
                    size="lg"
                    disabled={busy || step.interaction.scopes.length === 0}
                    onClick={() => void post('/consent', {})}
                  >
                    {busy ? t('allowing') : t('allow')}
                  </Button>
                  <Button
                    type="button"
                    size="lg"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void post('/abort', {})}
                  >
                    {t('deny')}
                  </Button>
                </div>
              </>
            )}
          </Card>

          <p className="mt-4 flex items-start gap-2 text-sm text-muted-foreground">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('revokeHint')}
          </p>
        </div>
      </main>
    </>
  );
}
