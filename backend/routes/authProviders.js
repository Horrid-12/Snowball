import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import { google } from 'googleapis';
import jwt from 'jsonwebtoken';
import { supabase } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { schemas, validate } from '../middleware/validate.js';
import {
    createOAuthUser,
    ensureUniqueUsername,
    findIdentity,
    findUserByEmail,
    getIdentities,
    isUniqueViolation,
    linkIdentity,
    recordAudit
} from '../utils/authIdentities.js';
import {
    buildSupabaseAuthorizationUrl,
    createOAuthState,
    createPkce,
    extractGoogleIdTokenIdentity,
    extractProviderIdentity,
    hashOAuthState,
    normalizeProvider,
    normalizeUsernameBase
} from '../utils/oauthProviders.js';

const router = express.Router();
const recentAuthSeconds = 10 * 60;
const callbackLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
    message: 'Too many authentication callbacks. Please try again later.'
});
const startLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    message: 'Too many authentication attempts. Please try again later.'
});

const env = (name) => {
    const key = Object.keys(process.env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
    return key ? process.env[key] : undefined;
};

const getFrontendUrl = () => (env('FRONTEND_URL') || 'http://localhost:5173').replace(/\/+$/, '');
const allowedReturnOrigins = () =>
    new Set([
        getFrontendUrl(),
        'https://snowball-ruddy.vercel.app',
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'capacitor://localhost',
        'https://localhost',
        'https://tauri.localhost',
        'http://tauri.localhost',
        'tauri://localhost'
    ]);
const getSafeReturnTo = (candidate) => {
    try {
        const url = new URL(candidate || getFrontendUrl());
        const origin = url.origin === 'null' ? `${url.protocol}//${url.host}` : url.origin;
        return allowedReturnOrigins().has(origin) ? origin : getFrontendUrl();
    } catch {
        return getFrontendUrl();
    }
};
const getBackendUrl = () => {
    const configured = env('BACKEND_URL');
    const productionDomain = env('VERCEL_PROJECT_PRODUCTION_URL');
    if (configured) {
        const url = new URL(configured);
        if ((process.env.NODE_ENV === 'production' || env('VERCEL')) && url.protocol !== 'https:') {
            throw new Error('Backend OAuth callbacks require HTTPS');
        }
        return url.origin;
    }
    if (productionDomain) return `https://${productionDomain.replace(/^https?:\/\//, '')}`;
    if (process.env.NODE_ENV === 'production' || env('VERCEL')) {
        throw new Error('Backend public URL is not configured');
    }
    return 'http://localhost:3000';
};
const isRecentAuth = (req) => {
    if (!Number.isInteger(req.user?.auth_time)) return false;
    const age = Math.floor(Date.now() / 1000) - req.user.auth_time;
    return age >= 0 && age <= recentAuthSeconds;
};
const setAuthCookie = (res, token) => {
    const production = process.env.NODE_ENV === 'production';
    res.setHeader(
        'Set-Cookie',
        `snowball_token=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=604800; ${production ? 'Secure; SameSite=None' : 'SameSite=Lax'}`
    );
};
const issueAuthToken = (user) =>
    jwt.sign({ id: user.id, username: user.username, auth_time: Math.floor(Date.now() / 1000) }, env('JWT_SECRET'), {
        expiresIn: '7d',
        jwtid: randomBytes(16).toString('hex')
    });
const hashResultCode = (code) => createHash('sha256').update(code, 'utf8').digest('hex');

const jsonError = (res, status, message) => res.status(status).json({ error: message });
const authError = (status, code, message) => {
    const error = new Error(message);
    error.status = status;
    error.code = code;
    return error;
};
const mapAuthUser = (user) => ({
    id: user.id,
    username: user.username,
    email: user.email,
    created_at: user.created_at ?? null,
    reset_offset_hours: user.reset_offset_hours,
    timezone_offset_minutes: user.timezone_offset_minutes,
    penalty_buffer_hours: user.penalty_buffer_hours ?? 3,
    appearance_settings: user.appearance_settings ?? null,
    profile_icon: user.profile_icon || 'snowball',
    tag_colors: user.tag_colors ?? {},
    study_timer_state: user.study_timer_state ?? null
});
const redirectResult = (res, result, returnTo = null) => {
    const url = new URL('/', `${getSafeReturnTo(returnTo)}/`);
    url.searchParams.set('auth', result);
    res.redirect(url.toString());
};

const logAudit = (args) => recordAudit(supabase, args);

const seedOnboardingForNewAccount = async (userId) => {
    const now = new Date().toISOString();
    const onboarding = {
        version: 1,
        required: true,
        status: 'in_progress',
        startedAt: now,
        updatedAt: now,
        completedAt: null,
        pausedAt: null,
        currentPhase: 'profile',
        completedPhases: [],
        skippedPhases: []
    };
    try {
        const { data: existing, error: readError } = await supabase
            .from('users')
            .select('appearance_settings')
            .eq('id', userId)
            .maybeSingle();
        if (readError) throw readError;
        const base =
            existing?.appearance_settings &&
            typeof existing.appearance_settings === 'object' &&
            !Array.isArray(existing.appearance_settings)
                ? existing.appearance_settings
                : {};
        const { data: updated, error } = await supabase
            .from('users')
            .update({ appearance_settings: { ...base, onboarding } })
            .eq('id', userId)
            .select('id');
        if (error) throw error;
        if (!updated?.length) throw new Error('Seed update matched no user row');
    } catch (error) {
        // Onboarding is optional metadata. A missing/mismatched column must not
        // block a successful OAuth sign-in.
        console.warn('Could not seed onboarding for OAuth account:', error?.message || error);
    }
};

// A provider sign-in only counts as a fresh sign-up when both the account and
// its provider identity were created very recently. The frontend uses this to
// seed/open first-time setup without interrupting long-standing accounts that
// simply have no onboarding object yet.
const NEW_OAUTH_ACCOUNT_WINDOW_MS = 24 * 60 * 60 * 1000;
const isWithinNewAccountWindow = (timestamp, now = Date.now()) => {
    const parsed = Date.parse(timestamp || '');
    return Number.isFinite(parsed) && now - parsed >= 0 && now - parsed < NEW_OAUTH_ACCOUNT_WINDOW_MS;
};

const resolveProviderUser = async (provider, identityDetails) => {
    const identity = await findIdentity(supabase, provider, identityDetails.providerUserId);
    if (identity) return { userId: identity.user_id, isNewUser: false };

    const emailOwner = await findUserByEmail(supabase, identityDetails.email);
    if (emailOwner) {
        await logAudit({ userId: emailOwner.id, provider, eventType: 'identity_email_collision' });
        throw authError(
            409,
            'email_conflict',
            'That email belongs to a different Snowball account. Sign in with that account, then link this provider in Security & Login.'
        );
    }

    const base = normalizeUsernameBase(identityDetails.providerUsername);
    const username = await ensureUniqueUsername(supabase, base);
    const userId = await createOAuthUser(supabase, {
        ...identityDetails,
        provider,
        username,
        email: identityDetails.email
    });
    await seedOnboardingForNewAccount(userId);
    await logAudit({ userId, provider, eventType: 'oauth_account_created' });
    return { userId, isNewUser: true };
};

const createState = async ({ provider, intent, userId, returnTo }) => {
    const now = new Date().toISOString();
    await Promise.all([
        supabase.from('auth_oauth_states').delete().lt('expires_at', now),
        supabase.from('auth_oauth_results').delete().lt('expires_at', now)
    ]);
    const state = createOAuthState();
    const { verifier, challenge } = createPkce();
    const { error } = await supabase.from('auth_oauth_states').insert({
        state_hash: hashOAuthState(state),
        provider,
        intent,
        user_id: userId || null,
        return_to: getSafeReturnTo(returnTo),
        code_verifier: verifier,
        nonce: null,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
    });
    if (error) throw error;
    return { state, challenge };
};

const providerConfig = (provider) => {
    const supabaseUrl = env('SUPABASE_URL');
    const supabaseAnonKey = env('SUPABASE_ANON_KEY') || env('SUPABASE_KEY');
    let parsedUrl;
    try {
        parsedUrl = new URL(supabaseUrl);
    } catch {
        parsedUrl = null;
    }
    if (
        !parsedUrl ||
        !supabaseAnonKey ||
        ((process.env.NODE_ENV === 'production' || env('VERCEL')) && parsedUrl.protocol !== 'https:')
    ) {
        const err = new Error('Supabase Auth is not configured');
        err.status = 503;
        throw err;
    }
    const redirectUri = `${getBackendUrl()}/api/auth/providers/${provider}/callback`;
    return { supabaseUrl: parsedUrl.origin, supabaseAnonKey, redirectUri };
};

const start = async (provider, intent, userId, returnTo, res) => {
    try {
        const normalizedProvider = normalizeProvider(provider);
        if (!normalizedProvider) return jsonError(res, 404, 'Unknown authentication provider');
        const config = providerConfig(normalizedProvider);
        const { state, challenge } = await createState({ provider: normalizedProvider, intent, userId, returnTo });
        return res.json({
            url: buildSupabaseAuthorizationUrl({ provider: normalizedProvider, ...config, state, challenge })
        });
    } catch (error) {
        return jsonError(
            res,
            error.status || 503,
            error.status ? error.message : 'Could not start provider authentication'
        );
    }
};

router.get('/:provider/start', startLimiter, async (req, res) =>
    start(req.params.provider, 'login', null, req.query.return_to, res)
);
router.get('/:provider/link', requireAuth, startLimiter, async (req, res) => {
    if (!isRecentAuth(req)) return jsonError(res, 428, 'Please sign in again before linking an account');
    return start(req.params.provider, 'link', req.user.id, req.query.return_to, res);
});

const consumeState = async (provider, rawState) => {
    const { data, error } = await supabase.rpc('consume_auth_oauth_state', {
        p_state_hash: hashOAuthState(rawState)
    });
    if (error) throw error;
    const state = Array.isArray(data) ? data[0] : data;
    if (!state || state.provider !== provider) return null;
    return state;
};

const exchangeSupabaseCode = async (code, state, provider, config) => {
    const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
        method: 'POST',
        headers: {
            apikey: config.supabaseAnonKey,
            Authorization: `Bearer ${config.supabaseAnonKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            auth_code: code,
            code_verifier: state.code_verifier
        }),
        signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) throw new Error('Supabase rejected the authorization code');
    const session = await response.json();
    if (!session.access_token) throw new Error('Supabase did not return an authenticated session');
    const { data, error } = await supabase.auth.getUser(session.access_token);
    if (error || !data?.user) throw new Error('Supabase could not verify the authenticated identity');
    return extractProviderIdentity(data.user, provider);
};

const getGoogleNativeAudiences = () => [
    ...new Set(
        [env('GOOGLE_SIGN_IN_WEB_CLIENT_IDS'), env('GOOGLE_WEB_CLIENT_ID')]
            .flatMap((value) => String(value || '').split(','))
            .map((value) => value.trim())
            .filter(Boolean)
    )
];

const verifyGoogleNativeIdToken = async (idToken, nonce) => {
    const audiences = getGoogleNativeAudiences();
    if (audiences.length === 0) {
        throw authError(503, 'native_google_not_configured', 'Native Google sign-in is not configured on the server');
    }

    let payload;
    try {
        const client = new google.auth.OAuth2(audiences[0]);
        const ticket = await client.verifyIdToken({ idToken, audience: audiences });
        payload = ticket.getPayload();
    } catch {
        throw authError(401, 'invalid_google_token', 'Google sign-in token is invalid or expired');
    }

    try {
        return extractGoogleIdTokenIdentity(payload, nonce);
    } catch (error) {
        throw authError(401, 'invalid_google_token', error.message);
    }
};

router.get('/:provider/callback', callbackLimiter, async (req, res) => {
    const provider = normalizeProvider(req.params.provider);
    const rawState = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!provider || !rawState) return redirectResult(res, 'cancelled');

    let state;
    try {
        state = await consumeState(provider, rawState);
    } catch {
        return redirectResult(res, 'error');
    }
    if (!state) return redirectResult(res, 'invalid_state');
    if (!code || req.query.error) return redirectResult(res, 'cancelled', state.return_to);

    try {
        const config = providerConfig(provider);
        const identityDetails = await exchangeSupabaseCode(code, state, provider, config);
        identityDetails.provider = provider;

        if (state.intent === 'link') {
            const owned = await findIdentity(supabase, provider, identityDetails.providerUserId);
            if (owned && Number(owned.user_id) !== Number(state.user_id)) {
                await logAudit({ userId: state.user_id, provider, eventType: 'identity_link_conflict' });
                return redirectResult(res, 'conflict', state.return_to);
            }
            if (!owned) {
                await linkIdentity(supabase, state.user_id, identityDetails);
                await logAudit({ userId: state.user_id, provider, eventType: 'identity_linked' });
            }
            return redirectResult(res, 'linked', state.return_to);
        }

        const { userId } = await resolveProviderUser(provider, identityDetails);

        const { data: user, error } = await supabase.from('users').select('id, username').eq('id', userId).single();
        if (error || !user) throw new Error('Snowball account could not be loaded');
        setAuthCookie(res, issueAuthToken(user));
        const resultCode = randomBytes(32).toString('base64url');
        const { error: resultError } = await supabase.from('auth_oauth_results').insert({
            code_hash: hashResultCode(resultCode),
            user_id: user.id,
            expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString()
        });
        if (resultError) throw resultError;
        await logAudit({ userId, provider, eventType: 'oauth_login_succeeded' });
        const url = new URL('/', `${getSafeReturnTo(state.return_to)}/`);
        url.searchParams.set('auth', 'success');
        url.searchParams.set('auth_code', resultCode);
        return res.redirect(url.toString());
    } catch (error) {
        await logAudit({ userId: state.user_id || null, provider, eventType: 'oauth_callback_failed' });
        return redirectResult(
            res,
            isUniqueViolation(error) ? 'conflict' : error.code === 'email_conflict' ? 'email_conflict' : 'error',
            state.return_to
        );
    }
});

router.post('/google/native', startLimiter, async (req, res) => {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken : '';
    const nonce = typeof req.body?.nonce === 'string' ? req.body.nonce : '';
    if (
        idToken.length < 100 ||
        idToken.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(idToken) ||
        !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)
    ) {
        return jsonError(res, 400, 'Invalid Google sign-in request');
    }

    try {
        const identityDetails = await verifyGoogleNativeIdToken(idToken, nonce);
        const { userId, isNewUser } = await resolveProviderUser('google', identityDetails);
        const { data: user, error } = await supabase.from('users').select('*').eq('id', userId).single();
        if (error || !user) throw new Error('Snowball account could not be loaded');

        const token = issueAuthToken(user);
        setAuthCookie(res, token);
        await logAudit({ userId, provider: 'google', eventType: 'oauth_login_succeeded', metadata: { native: true } });
        return res.json({ token, isNewUser, user: mapAuthUser(user) });
    } catch (error) {
        await logAudit({ provider: 'google', eventType: 'oauth_callback_failed', metadata: { native: true } });
        const uniqueViolation = isUniqueViolation(error);
        const status = error.status || (uniqueViolation ? 409 : 500);
        const code = error.code || (uniqueViolation ? 'conflict' : 'native_google_failed');
        const message =
            status === 500
                ? 'Could not complete Google sign-in'
                : uniqueViolation
                  ? 'This Google account is already linked to another Snowball account.'
                  : error.message;
        return res.status(status).json({ error: message, code });
    }
});

router.post('/exchange', startLimiter, async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(code)) return jsonError(res, 400, 'Invalid or expired sign-in code');
    try {
        const { data, error } = await supabase.rpc('consume_auth_oauth_result', {
            p_code_hash: hashResultCode(code)
        });
        if (error) throw error;
        const userId = Array.isArray(data) ? data[0] : data;
        if (!userId) return jsonError(res, 401, 'Invalid or expired sign-in code');
        const { data: user, error: userError } = await supabase.from('users').select('*').eq('id', userId).single();
        if (userError || !user) return jsonError(res, 401, 'Snowball account is unavailable');
        const token = issueAuthToken(user);
        setAuthCookie(res, token);
        // The result code only carries the user id, so derive "just signed
        // up" here. No single timestamp is trusted (RPC-created rows may
        // carry nulls depending on column defaults), so any of these counts
        // as fresh: provider identity created in the last day, account
        // created in the last day, account-creation audit event in the last
        // day, or identity+account timestamps within 5 minutes of each
        // other (created together by the OAuth RPC; linked-later
        // identities are far apart from the account).
        let isNewUser = false;
        try {
            const { data: identities } = await supabase
                .from('auth_identities')
                .select('created_at')
                .eq('user_id', user.id);
            const identityTimes = (identities || [])
                .map((identity) => Date.parse(identity.created_at || ''))
                .filter((value) => Number.isFinite(value));
            const accountTime = Date.parse(user.created_at || '');
            isNewUser =
                identityTimes.some((value) => isWithinNewAccountWindow(new Date(value).toISOString())) ||
                isWithinNewAccountWindow(user.created_at) ||
                (Number.isFinite(accountTime) &&
                    identityTimes.some((value) => Math.abs(value - accountTime) < 5 * 60 * 1000));
            if (!isNewUser) {
                const { data: auditEvent } = await supabase
                    .from('auth_audit_events')
                    .select('created_at')
                    .eq('user_id', user.id)
                    .eq('event_type', 'oauth_account_created')
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                isNewUser = isWithinNewAccountWindow(auditEvent?.created_at);
            }
        } catch {
            isNewUser = false;
        }
        res.json({ token, isNewUser, user: mapAuthUser(user) });
    } catch {
        return jsonError(res, 500, 'Could not complete provider sign-in');
    }
});

router.get('/identities', requireAuth, async (req, res) => {
    try {
        const [identitiesResult, userResult] = await Promise.all([
            getIdentities(supabase, req.user.id),
            supabase.from('users').select('password_enabled').eq('id', req.user.id).single()
        ]);
        if (userResult.error) throw userResult.error;
        res.json({
            passwordEnabled: userResult.data.password_enabled !== false,
            identities: identitiesResult
        });
    } catch {
        jsonError(res, 500, 'Could not load authentication methods');
    }
});

router.post('/password', requireAuth, validate(schemas.passwordSetup), async (req, res) => {
    if (!isRecentAuth(req)) return jsonError(res, 428, 'Please sign in again before changing password login');
    try {
        const { data: user, error: selectError } = await supabase
            .from('users')
            .select('password_enabled')
            .eq('id', req.user.id)
            .single();
        if (selectError) throw selectError;
        const { error } = await supabase
            .from('users')
            .update({
                password: await bcrypt.hash(req.validatedBody.password, 10),
                password_enabled: true
            })
            .eq('id', req.user.id);
        if (error) throw error;
        await logAudit({
            userId: req.user.id,
            eventType: user.password_enabled ? 'password_changed' : 'password_login_enabled'
        });
        res.json({ ok: true });
    } catch {
        jsonError(res, 500, 'Could not save password');
    }
});

router.delete('/password', requireAuth, validate(schemas.passwordRemoval), async (req, res) => {
    if (!isRecentAuth(req)) return jsonError(res, 428, 'Please sign in again before removing password login');
    try {
        const { data: user, error: userError } = await supabase
            .from('users')
            .select('password, password_enabled')
            .eq('id', req.user.id)
            .single();
        if (userError) throw userError;
        if (!user.password_enabled || !(await bcrypt.compare(req.validatedBody.password, user.password))) {
            return jsonError(res, 401, 'Password confirmation is incorrect');
        }
        const { error } = await supabase.rpc('remove_password_login', { p_user_id: req.user.id });
        if (error) {
            if (error.code === 'P0001')
                return jsonError(res, 409, 'Link another login method before removing password login');
            throw error;
        }
        await logAudit({ userId: req.user.id, eventType: 'password_login_removed' });
        res.json({ ok: true });
    } catch {
        jsonError(res, 500, 'Could not remove password login');
    }
});

router.delete('/:provider', requireAuth, async (req, res) => {
    const provider = normalizeProvider(req.params.provider);
    if (!provider) return jsonError(res, 404, 'Unknown authentication provider');
    if (!isRecentAuth(req)) return jsonError(res, 428, 'Please sign in again before unlinking an account');
    try {
        const { error } = await supabase.rpc('unlink_auth_identity', {
            p_user_id: req.user.id,
            p_provider: provider
        });
        if (error) {
            if (error.code === 'P0001') return jsonError(res, 409, 'You cannot remove your only login method');
            throw error;
        }
        await logAudit({ userId: req.user.id, provider, eventType: 'identity_unlinked' });
        res.json({ ok: true });
    } catch {
        jsonError(res, 500, 'Could not unlink this provider');
    }
});

export default router;
