import { createHash, randomBytes } from 'node:crypto';

export const AUTH_PROVIDERS = new Set(['google', 'github']);

export const normalizeProvider = (provider) => {
    const value = String(provider || '')
        .trim()
        .toLowerCase();
    return AUTH_PROVIDERS.has(value) ? value : null;
};

export const hashOAuthState = (state) => createHash('sha256').update(String(state), 'utf8').digest('hex');

export const createPkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
};

export const createOAuthState = () => randomBytes(32).toString('base64url');

export const providerPlaceholderEmail = (provider, providerUserId) =>
    `${provider}_${String(providerUserId).replace(/[^a-zA-Z0-9_-]/g, '_')}@snowball.local`;

export const normalizeUsernameBase = (value, fallback = 'snowball') => {
    const normalized = String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
    return normalized || fallback;
};

export const extractProviderIdentity = (user, provider) => {
    const identity = user?.identities?.find((item) => item.provider === provider && item.id);
    if (!identity) throw new Error('Supabase did not return the requested provider identity');
    const identityData = identity.identity_data || {};
    const emailVerified = Boolean(user.email_confirmed_at || identityData.email_verified === true);
    const providerEmail =
        String(identityData.email || user.email || '')
            .trim()
            .toLowerCase() || null;
    const email = emailVerified && user.email ? String(user.email).trim().toLowerCase() : null;
    if (provider === 'google' && (!email || identityData.email_verified === false)) {
        throw new Error('Google did not return a verified email');
    }
    return {
        provider,
        providerUserId: String(identity.id),
        providerEmail,
        email,
        providerUsername:
            identityData.user_name ||
            identityData.preferred_username ||
            identityData.name ||
            identityData.full_name ||
            (provider === 'google' ? email?.split('@')[0] : null),
        providerAvatarUrl: identityData.avatar_url || identityData.picture || null
    };
};

export const extractGoogleIdTokenIdentity = (payload, expectedNonce) => {
    if (!payload || typeof payload !== 'object') {
        throw new Error('Google ID token payload is invalid');
    }

    if (expectedNonce && payload.nonce !== expectedNonce) {
        throw new Error('Google ID token nonce does not match');
    }

    const providerUserId = String(payload.sub || '').trim();
    const email = String(payload.email || '').trim().toLowerCase();
    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';

    if (!providerUserId) {
        throw new Error('Google ID token did not include a stable subject');
    }
    if (!email || !emailVerified) {
        throw new Error('Google did not return a verified email');
    }

    return {
        provider: 'google',
        providerUserId,
        providerEmail: email,
        email,
        providerUsername:
            payload.name ||
            [payload.given_name, payload.family_name].filter(Boolean).join(' ') ||
            email.split('@')[0],
        providerAvatarUrl: payload.picture || null
    };
};

export const buildSupabaseAuthorizationUrl = ({ supabaseUrl, provider, redirectUri, state, challenge }) => {
    const params = new URLSearchParams({
        provider,
        redirect_to: `${redirectUri}?state=${encodeURIComponent(state)}`,
        code_challenge: challenge,
        code_challenge_method: 's256'
    });

    if (provider === 'google') {
        params.set('scopes', 'openid email profile');
    } else {
        params.set('scopes', 'read:user user:email');
    }
    return `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/authorize?${params}`;
};
