/**
 * Sign in with Google and with Apple (OpenID Connect authorization code flow).
 *
 * Both providers are optional: without credentials the buttons are not shown
 * and the routes answer "not configured". The state of a sign-in in progress
 * (PKCE verifier, nonce, where to return) lives in a short-lived signed cookie
 * rather than in the database, so nothing has to be cleaned up afterwards.
 *
 * The identity token is read without fetching the provider's signing keys: it
 * is taken straight from the token endpoint over TLS, which OpenID Connect
 * (core, 3.1.3.7) accepts as proof of origin. Issuer, audience, expiry and the
 * nonce are still checked.
 */
import { createPrivateKey, createSign, randomBytes, createHash } from 'node:crypto';
import type { Config } from './config.js';
import type { Provider } from './store/users.js';

export interface ProviderInfo {
  id: Provider;
  authorizeUrl: string;
  tokenUrl: string;
  issuers: string[];
  scope: string;
  /** Apple answers with a cross-site form POST; Google with a plain redirect. */
  formPost: boolean;
  usesPkce: boolean;
}

const PROVIDER_INFO: Record<Provider, ProviderInfo> = {
  google: {
    id: 'google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    scope: 'openid email profile',
    formPost: false,
    usesPkce: true,
  },
  apple: {
    id: 'apple',
    authorizeUrl: 'https://appleid.apple.com/auth/authorize',
    tokenUrl: 'https://appleid.apple.com/auth/token',
    issuers: ['https://appleid.apple.com'],
    scope: 'name email',
    formPost: true,
    usesPkce: false,
  },
};

export interface OauthIdentity {
  provider: Provider;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export class OauthError extends Error {
  constructor(
    message: string,
    readonly reason: 'not-configured' | 'state' | 'provider' | 'token' | 'email',
  ) {
    super(message);
    this.name = 'OauthError';
  }
}

export function providerInfo(provider: Provider): ProviderInfo {
  return PROVIDER_INFO[provider];
}

/** Which providers this deployment can actually use. */
export function enabledProviders(config: Config): Provider[] {
  const list: Provider[] = [];
  if (config.google) list.push('google');
  if (config.apple) list.push('apple');
  return list;
}

export const redirectUri = (config: Config, provider: Provider): string => `${config.publicUrl}/api/auth/${provider}/callback`;

const base64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/** The random values a sign-in needs; the caller keeps them in a signed cookie. */
export function startAuth(
  config: Config,
  provider: Provider,
): { url: string; state: string; verifier: string; nonce: string } {
  const info = PROVIDER_INFO[provider];
  const client = provider === 'google' ? config.google : config.apple;
  if (!client) throw new OauthError(`${provider} sign-in is not configured`, 'not-configured');
  const state = randomBytes(16).toString('base64url');
  const nonce = randomBytes(16).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri(config, provider),
    response_type: 'code',
    scope: info.scope,
    state,
    nonce,
  });
  if (info.formPost) params.set('response_mode', 'form_post');
  if (info.usesPkce) {
    params.set('code_challenge', base64url(createHash('sha256').update(verifier).digest()));
    params.set('code_challenge_method', 'S256');
  }
  if (provider === 'google') params.set('prompt', 'select_account');
  return { url: `${info.authorizeUrl}?${params}`, state, verifier, nonce };
}

/** Apple wants the client secret as a short-lived ES256 JWT it can verify. */
export function appleClientSecret(config: Config, now = Date.now()): string {
  const apple = config.apple;
  if (!apple) throw new OauthError('Apple sign-in is not configured', 'not-configured');
  const issuedAt = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: apple.keyId, typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iss: apple.teamId,
      iat: issuedAt,
      exp: issuedAt + 300,
      aud: 'https://appleid.apple.com',
      sub: apple.clientId,
    }),
  );
  const key = createPrivateKey(apple.privateKey);
  // JWT wants the raw r|s pair, not the DER encoding Node produces by default.
  const signature = createSign('SHA256').update(`${header}.${payload}`).sign({ key, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${base64url(signature)}`;
}

interface IdTokenClaims {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  exp?: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
}

function readIdToken(idToken: string): IdTokenClaims {
  const body = idToken.split('.')[1];
  if (!body) throw new OauthError('The identity token could not be read', 'token');
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as IdTokenClaims;
  } catch {
    throw new OauthError('The identity token could not be read', 'token');
  }
}

/**
 * Trades the one-time code for the signed-in identity.
 * `name` only arrives on the very first Apple sign-in, in the form POST.
 */
export async function finishAuth(
  config: Config,
  provider: Provider,
  input: { code: string; verifier: string; nonce: string; appleName?: string | null },
  now = Date.now(),
): Promise<OauthIdentity> {
  const info = PROVIDER_INFO[provider];
  const client = provider === 'google' ? config.google : config.apple;
  if (!client) throw new OauthError(`${provider} sign-in is not configured`, 'not-configured');
  const secret = provider === 'apple' ? appleClientSecret(config, now) : config.google!.clientSecret;
  const body = new URLSearchParams({
    client_id: client.clientId,
    client_secret: secret,
    code: input.code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri(config, provider),
  });
  if (info.usesPkce) body.set('code_verifier', input.verifier);

  let response: Response;
  try {
    response = await fetch(info.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    throw new OauthError(`${provider} could not be reached: ${(error as Error).message}`, 'provider');
  }
  const payload = (await response.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
  if (!response.ok || !payload.id_token) {
    throw new OauthError(`${provider} refused the sign-in: ${payload.error_description ?? payload.error ?? response.status}`, 'provider');
  }

  const claims = readIdToken(payload.id_token);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!claims.iss || !info.issuers.includes(claims.iss)) throw new OauthError('The identity token came from the wrong issuer', 'token');
  if (!audience.includes(client.clientId)) throw new OauthError('The identity token is for another application', 'token');
  if (!claims.sub) throw new OauthError('The identity token has no subject', 'token');
  if (typeof claims.exp === 'number' && claims.exp * 1000 <= now) throw new OauthError('The identity token has expired', 'token');
  if (claims.nonce !== input.nonce) throw new OauthError('The sign-in could not be matched to this browser', 'state');

  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null;
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  const name = input.appleName?.trim() || claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(' ') || null;
  const rawPicture = typeof claims.picture === 'string' ? claims.picture.trim() : '';
  const picture = rawPicture.startsWith('https://') && rawPicture.length <= 500 ? rawPicture : null;
  return { provider, subject: claims.sub, email, emailVerified: Boolean(email) && verified, name: name || null, picture };
}
