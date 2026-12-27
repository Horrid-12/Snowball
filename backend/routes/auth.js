import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { supabase } from '../db.js';
import { requireAuth, resolveRequestAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { revokeToken, revokeUserTokens } from '../middleware/sessionStore.js';
import { validate, schemas } from '../middleware/validate.js';
import { clearUserOffsetCache, withUserLock } from '../utils.js';

const getEnv = (name) => {
    const upper = name.toUpperCase();
    for (const key of Object.keys(process.env)) {
        if (key.toUpperCase() === upper) return process.env[key];
    }
    return undefined;
};
const router = express.Router();
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const authRateLimit = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 5,
    message: 'Too many authentication attempts. Please try again later.'
});

const getCookieOptions = () => {
    const isProduction = process.env.NODE_ENV === 'production';

    return [
        'HttpOnly',
        'Path=/',
        `Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`,
        isProduction ? 'Secure' : null,
        `SameSite=${isProduction ? 'None' : 'Lax'}`
    ].filter(Boolean).join('; ');
};

const setAuthCookie = (res, token) => {
    res.setHeader('Set-Cookie', `snowball_token=${encodeURIComponent(token)}; ${getCookieOptions()}`);
};

const clearAuthCookie = (res) => {
    const isProduction = process.env.NODE_ENV === 'production';
    res.setHeader(
        'Set-Cookie',
        `snowball_token=; HttpOnly; Path=/; Max-Age=0; ${isProduction ? 'Secure; SameSite=None' : 'SameSite=Lax'}`
    );
};

const issueAuthToken = (user) => jwt.sign(
    { id: user.id, username: user.username, auth_time: Math.floor(Date.now() / 1000) },
    getEnv('JWT_SECRET'),
    {
        expiresIn: '7d',
        jwtid: randomUUID()
    }
);

const buildMissingUserRecord = async (req, extraFields = {}) => ({
    id: req.user.id,
    username: req.user.username || 'guest',
    email: req.user.email || `${req.user.id}@snowball.local`,
    password: await bcrypt.hash(randomUUID(), 10),
    ...extraFields
});

const USER_BASE_FIELDS = ['id', 'username', 'email', 'reset_offset_hours'];
const USER_OPTIONAL_FIELDS = ['timezone_offset_minutes', 'penalty_buffer_hours', 'appearance_settings', 'profile_icon', 'tag_colors', 'study_timer_state'];

const getUserSelectClause = (optionalFields = USER_OPTIONAL_FIELDS) => [
    ...USER_BASE_FIELDS,
    ...optionalFields
].join(', ');

const getMissingColumnFromError = (error) => {
    const message = error?.message || '';
    const match = message.match(/Could not find the '([^']+)' column/i);
    return match ? match[1] : null;
};

const selectUserWithFallback = async (userId, optionalFields = USER_OPTIONAL_FIELDS) => {
    let remainingFields = [...optionalFields];

    while (true) {
        const result = await supabase
            .from('users')
            .select(getUserSelectClause(remainingFields))
            .eq('id', userId)
            .single();

        if (result.error?.code !== '42703') {
            return result;
        }

        const missingColumn = getMissingColumnFromError(result.error);
        if (!missingColumn || !remainingFields.includes(missingColumn)) {
            return result;
        }

        remainingFields = remainingFields.filter(field => field !== missingColumn);
    }
};

const updateUserWithFallback = async (userId, updateFields, optionalFields = USER_OPTIONAL_FIELDS) => {
    let remainingFields = [...optionalFields];
    const mutableFields = { ...updateFields };

    while (true) {
        const result = await supabase
            .from('users')
            .update(mutableFields)
            .eq('id', userId)
            .select(getUserSelectClause(remainingFields))
            .single();

        if (result.error?.code !== '42703') {
            return result;
        }

        const missingColumn = getMissingColumnFromError(result.error);
        if (!missingColumn) {
            return result;
        }

        delete mutableFields[missingColumn];
        remainingFields = remainingFields.filter(field => field !== missingColumn);
    }
};

const mapUserSettings = (user) => ({
    id: user.id,
    username: user.username,
    email: user.email,
    reset_offset_hours: user.reset_offset_hours,
    timezone_offset_minutes: user.timezone_offset_minutes,
    penalty_buffer_hours: user.penalty_buffer_hours ?? 3,
    appearance_settings: user.appearance_settings ?? null,
    profile_icon: user.profile_icon || 'snowball',
    tag_colors: user.tag_colors ?? {},
    study_timer_state: user.study_timer_state ?? null
});

// Register
router.post('/register', authRateLimit, validate(schemas.register), async (req, res, next) => {
    try {
        const { username, email, password } = req.validatedBody;

        const hashedPassword = await bcrypt.hash(password, 10);

        const { data, error } = await supabase
            .from('users')
            .insert([{
                username: username.trim(),
                email: email.trim().toLowerCase(),
                password: hashedPassword
            }])
            .select()
            .single();

        if (error) {
            if (error.code === '23505') { // Unique constraint violation
                return res.status(400).json({ error: 'Username or email already exists' });
            }
            throw error;
        }

        const token = issueAuthToken(data);
        setAuthCookie(res, token);
        res.status(201).json({ token, user: mapUserSettings(data) });
    } catch (err) {
        next(err);
    }
});

// Login
router.post('/login', authRateLimit, validate(schemas.login), async (req, res, next) => {
    try {
        const { username, password } = req.validatedBody;
        const identifier = username.trim();

        // Use separate `.eq()` calls instead of `.or()` string interpolation
        // to prevent PostgREST filter injection (`,`, `)`, `.eq` in username)
        let user, error;

        const asEmail = identifier.toLowerCase();
        const asUsername = identifier;

        if (asEmail.includes('@')) {
            const result = await supabase
                .from('users')
                .select('*')
                .eq('email', asEmail)
                .single();
            user = result.data;
            error = result.error;
        } else {
            const result = await supabase
                .from('users')
                .select('*')
                .eq('username', asUsername)
                .single();
            user = result.data;
            error = result.error;
        }

        // Fallback: try the other field if first failed
        if (!user) {
            const secondField = asEmail.includes('@') ? 'username' : 'email';
            const secondValue = secondField === 'email' ? asEmail : asUsername;
            const result = await supabase
                .from('users')
                .select('*')
                .eq(secondField, secondValue)
                .single();
            user = result.data;
            error = result.error;
        }

        if (error || !user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        if (user.password_enabled === false) {
            return res.status(401).json({ error: 'Password login is disabled for this account' });
        }
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const token = issueAuthToken(user);
        setAuthCookie(res, token);
        res.json({ token, user: mapUserSettings(user) });
    } catch (err) {
        next(err);
    }
});

// Me (Check Session)
router.get('/me', requireAuth, async (req, res, next) => {
    try {
        const { data: user, error } = await selectUserWithFallback(req.user.id);

        if (error || !user) {
            // Auto-create user record if missing (e.g. database reset /
            // guest account not yet synced to Supabase)
            const { data: newUser, error: insertError } = await supabase
                .from('users')
                .insert(await buildMissingUserRecord(req))
                .select(getUserSelectClause())
                .single();
            if (insertError) {
                return res.status(404).json({ error: 'User not found' });
            }
            return res.json({ ...mapUserSettings(newUser), serverNow: new Date().toISOString() });
        }

        res.json({ ...mapUserSettings(user), serverNow: new Date().toISOString() });
    } catch (err) {
        next(err);
    }
});

// Update User Settings (Me)
router.put('/me', requireAuth, validate(schemas.userSettings), async (req, res, next) => {
    return withUserLock(req.user.id, async () => {
        try {
            const { reset_offset_hours, timezone_offset_minutes, penalty_buffer_hours, appearance_settings, profile_icon, tag_colors, study_timer_state } = req.validatedBody;
            const updateFields = {};
            if (reset_offset_hours !== undefined) updateFields.reset_offset_hours = reset_offset_hours;
            if (timezone_offset_minutes !== undefined) updateFields.timezone_offset_minutes = timezone_offset_minutes;
            if (penalty_buffer_hours !== undefined) updateFields.penalty_buffer_hours = penalty_buffer_hours;
            if (appearance_settings !== undefined) updateFields.appearance_settings = appearance_settings;
            if (profile_icon !== undefined) updateFields.profile_icon = String(profile_icon || 'snowball').trim().slice(0, 40);
            if (tag_colors !== undefined) updateFields.tag_colors = tag_colors;
            if (study_timer_state !== undefined) updateFields.study_timer_state = study_timer_state;

            // Timer-state synchronization with concurrency control and non-destructive CRDT union.
            // Two devices can write concurrently; requests are serialized per-user with withUserLock.
            if (updateFields.study_timer_state !== undefined) {
                const { data: storedUser } = await selectUserWithFallback(req.user.id, ['study_timer_state']);
                const storedState = storedUser?.study_timer_state ?? null;

                const MAX_STOPPED_IDS = 500;
                const MAX_ACTIVE_SESSION_AGE_MS = 48 * 60 * 60 * 1000;
                const MAX_CONCURRENT_TIMERS = 3;

                const storedStopped = Array.isArray(storedState?.stoppedIds) ? storedState.stoppedIds : [];
                const incomingStopped = Array.isArray(study_timer_state?.stoppedIds) ? study_timer_state.stoppedIds : [];
                const stoppedIds = [...new Set([...incomingStopped, ...storedStopped].filter(Boolean))].slice(0, MAX_STOPPED_IDS);
                const stopped = new Set(stoppedIds);

                const resetAt = study_timer_state?.resetAt || storedState?.resetAt || null;
                const resetAtMs = resetAt ? new Date(resetAt).getTime() : 0;

                const getSessionKey = (s) => (
                    s?.id || (s?.startedAt && s?.subject ? `active_${new Date(s.startedAt).getTime() || 0}_${String(s.subject).trim()}` : null)
                );

                const isSessionActive = (s) => {
                    if (!s?.startedAt || !s?.subject) return false;
                    const startedAtMs = new Date(s.startedAt).getTime();
                    if (!Number.isFinite(startedAtMs)) return false;
                    const now = Date.now();
                    // Reject sessions older than 48 hours or > 5 minutes in future
                    if (now - startedAtMs > MAX_ACTIVE_SESSION_AGE_MS || startedAtMs - now > 5 * 60 * 1000) return false;
                    if (s.id && stopped.has(s.id)) return false;
                    const canonical = getSessionKey(s);
                    if (canonical && stopped.has(canonical)) return false;
                    if (resetAtMs && startedAtMs <= resetAtMs) return false;
                    return true;
                };

                const incomingActive = Array.isArray(study_timer_state?.activeSessions)
                    ? study_timer_state.activeSessions.filter(isSessionActive).map((s) => ({
                        id: getSessionKey(s),
                        subject: String(s.subject).trim(),
                        startedAt: new Date(s.startedAt).toISOString()
                    }))
                    : [];

                const storedActive = Array.isArray(storedState?.activeSessions)
                    ? storedState.activeSessions.filter(isSessionActive)
                    : [];

                let activeSessions;
                // Explicit reset: if incoming resetAt is strictly newer than stored resetAt, clear prior active sessions
                if (study_timer_state?.resetAt && (!storedState?.resetAt || new Date(study_timer_state.resetAt) > new Date(storedState.resetAt))) {
                    activeSessions = incomingActive;
                } else {
                    // Union incoming and stored active sessions by canonical key (CRDT union).
                    // Put incomingActive first so newly started timers aren't dropped by stale server slots.
                    const byKey = new Map();
                    [...incomingActive, ...storedActive].forEach((s) => {
                        const key = getSessionKey(s);
                        if (key && !byKey.has(key)) {
                            byKey.set(key, s);
                        }
                    });
                    activeSessions = [...byKey.values()].slice(0, MAX_CONCURRENT_TIMERS);
                }

                const storedCustom = Array.isArray(storedState?.customSubjects) ? storedState.customSubjects : [];
                const incomingCustom = Array.isArray(study_timer_state?.customSubjects) ? study_timer_state.customSubjects : [];
                const customSubjects = [...new Set([...storedCustom, ...incomingCustom].filter(Boolean))];

                // Merge timerControls per active session (newer updatedAt wins) and prune stopped/expired entries.
                const storedControls = (storedState?.timerControls && typeof storedState.timerControls === 'object')
                    ? storedState.timerControls
                    : {};
                const incomingControls = (study_timer_state?.timerControls && typeof study_timer_state.timerControls === 'object')
                    ? study_timer_state.timerControls
                    : {};
                const activeIds = new Set(activeSessions.map((s) => getSessionKey(s)).filter(Boolean));
                const timerControls = {};
                activeIds.forEach((id) => {
                    const inc = incomingControls[id];
                    const sto = storedControls[id];
                    if (inc && sto) {
                        const incUpdated = inc.updatedAt ? new Date(inc.updatedAt).getTime() : NaN;
                        const stoUpdated = sto.updatedAt ? new Date(sto.updatedAt).getTime() : NaN;
                        if (Number.isFinite(incUpdated) && Number.isFinite(stoUpdated)) {
                            timerControls[id] = incUpdated >= stoUpdated ? inc : sto;
                        } else {
                            timerControls[id] = inc;
                        }
                    } else if (inc || sto) {
                        timerControls[id] = inc || sto;
                    }
                });

                updateFields.study_timer_state = {
                    ...study_timer_state,
                    activeSessions,
                    activeSession: activeSessions[0] || null,
                    customSubjects,
                    timerControls,
                    stoppedIds,
                    resetAt,
                    updatedAt: new Date().toISOString()
                };
            }

        if (Object.keys(updateFields).length === 0) {
            const { data: user, error } = await selectUserWithFallback(req.user.id);

            if (error || !user) return res.status(404).json({ error: 'User not found' });
            return res.json({ ...mapUserSettings(user), serverNow: new Date().toISOString() });
        }

        // Backward compatibility: If an old client sends sessions in the blob, 
        // migrate them on-the-fly to the new table so offline/outdated clients don't lose data.
        // Guard: skip sessions whose started_at already exists — without this every
        // debounced state PUT from an old client re-inserted its whole history.
        if (study_timer_state?.sessions && Array.isArray(study_timer_state.sessions)) {
            const legacySessions = study_timer_state.sessions
                .filter(s => s?.subject && s?.startedAt && s?.endedAt && s?.durationMs)
                .map(s => ({
                    user_id: req.user.id,
                    subject: s.subject,
                    started_at: s.startedAt,
                    ended_at: s.endedAt,
                    duration_ms: s.durationMs
                }));

            if (legacySessions.length > 0) {
                try {
                    const startedAts = [...new Set(legacySessions.map(s => s.started_at))];
                    const { data: existingRows } = await supabase
                        .from('study_sessions')
                        .select('started_at')
                        .eq('user_id', req.user.id)
                        .in('started_at', startedAts);
                    const existingSet = new Set((existingRows || []).map(r => r.started_at));
                    const toInsert = legacySessions.filter(s => !existingSet.has(s.started_at));
                    if (toInsert.length > 0) {
                        await supabase.from('study_sessions').insert(toInsert);
                    }
                } catch (legacyErr) {
                    console.warn('Legacy study session migration skipped:', legacyErr?.message || legacyErr);
                }
            }
        }

        const { data: user, error } = await updateUserWithFallback(req.user.id, updateFields);

        if (error) throw error;
        
        if (updateFields.reset_offset_hours !== undefined || updateFields.timezone_offset_minutes !== undefined) {
            clearUserOffsetCache(req.user.id);
        }

        if (!user) {
            // User didn't exist in Supabase — create with the data we have
            const { data: newUser, error: insertError } = await supabase
                .from('users')
                .insert(await buildMissingUserRecord(req, updateFields))
                .select(getUserSelectClause())
                .single();
            if (insertError) throw insertError;
            return res.json({ ...mapUserSettings(newUser), serverNow: new Date().toISOString() });
        }

        res.json({ ...mapUserSettings(user), serverNow: new Date().toISOString() });
        } catch (err) {
            next(err);
        }
    });
});

// Tables that hold user-owned rows. Deleting an account must remove these
// before the users row, since most of them are not guaranteed to declare
// ON DELETE CASCADE in the deployed schema. Missing tables/columns are
// tolerated so this keeps working in partially migrated environments.
const TOLERATED_MISSING_RELATION_CODES = new Set([
    '42P01', // Postgres: relation missing
    '42703', // Postgres: column missing
    'PGRST204', // PostgREST: column not in schema cache
    'PGRST205' // PostgREST: table not in schema cache
]);

const deleteAccountRowsForUser = async (table, column, userId) => {
    const { error } = await supabase.from(table).delete().eq(column, userId);
    if (error && !TOLERATED_MISSING_RELATION_CODES.has(error.code)) {
        throw error;
    }
};

const deleteAccountRows = async (userId) => {
    // Children first where a FK may exist without cascade, then parents.
    // Independent deletions run in parallel so a slow remote database does
    // not push the request past the serverless execution limit.
    await Promise.all(
        [
            ['friend_messages', 'sender_id'],
            ['friend_presence', 'user_id'],
            ['tasks', 'user_id'],
            ['notes', 'user_id'],
            ['habit_logs', 'user_id'],
            ['activity_logs', 'user_id'],
            ['daily_productivity', 'user_id'],
            ['study_sessions', 'user_id'],
            ['spotify_tokens', 'user_id'],
            ['spotify_credentials', 'user_id'],
            ['calendar_events', 'user_id'],
            ['calendar_sync_changes', 'user_id'],
            ['calendar_sync_state', 'user_id'],
            ['google_calendar_tokens', 'user_id'],
            ['auth_oauth_states', 'user_id'],
            ['auth_oauth_results', 'user_id'],
            ['auth_identities', 'user_id']
        ].map(([table, column]) => deleteAccountRowsForUser(table, column, userId))
    );

    await deleteAccountRowsForUser('friendships', 'requester_id', userId);
    await deleteAccountRowsForUser('friendships', 'addressee_id', userId);
    await deleteAccountRowsForUser('habits', 'user_id', userId);
};

// Delete account (irreversible)
router.delete('/account', authRateLimit, requireAuth, validate(schemas.deleteAccount), async (req, res, next) => {
    try {
        const { password, confirm } = req.validatedBody;

        const { data: user, error } = await supabase
            .from('users')
            .select('id, username, email, password, password_enabled')
            .eq('id', req.user.id)
            .single();

        if (error || !user) {
            return res.status(404).json({ error: 'User not found' });
        }

        const requiresPassword = user.password_enabled !== false && Boolean(user.password);
        if (requiresPassword) {
            const passwordMatches = password && (await bcrypt.compare(password, user.password));
            if (!passwordMatches) {
                return res.status(401).json({ error: 'Password confirmation is incorrect' });
            }
        } else if (String(confirm || '').trim() !== String(user.username)) {
            return res.status(400).json({ error: 'Type your username to confirm account deletion' });
        }

        await deleteAccountRows(req.user.id);

        // Support requests are keyed by the submitted identifier rather than
        // user_id, so remove the user's identifying rows explicitly.
        const identifiers = [user.username, user.email].filter(Boolean);
        if (identifiers.length > 0) {
            const { error: supportError } = await supabase
                .from('support_requests')
                .delete()
                .in('user_identifier', identifiers);
            if (supportError && !TOLERATED_MISSING_RELATION_CODES.has(supportError.code)) {
                throw supportError;
            }
        }

        const { data: deleted, error: deleteError } = await supabase
            .from('users')
            .delete()
            .eq('id', req.user.id)
            .select('id');

        if (deleteError) throw deleteError;
        if (!deleted?.length) {
            return res.status(500).json({ error: 'Could not delete account' });
        }

        await revokeToken(req.user.jti, req.user.exp);
        await revokeUserTokens(req.user.id);
        clearAuthCookie(res);
        res.json({ message: 'Account deleted' });
    } catch (err) {
        next(err);
    }
});

// Logout — always clears the browser cookie and revokes whatever tokens are
// still valid. Never reject an expired/stale session: the client is logging
// out either way and must not be left holding a live cookie.
router.post('/logout', async (req, res) => {
    try {
        const validTokens = await resolveRequestAuth(req);
        for (const auth of validTokens) {
            await revokeToken(auth.decoded.jti, auth.decoded.exp);
        }
    } catch (err) {
        console.warn('Logout token revocation failed:', err?.message || err);
    }
    clearAuthCookie(res);
    res.json({ message: 'Logged out successfully' });
});

// Forgot Password Request
router.post('/forgot-password', authRateLimit, validate(schemas.forgotPassword), async (req, res, next) => {
    try {
        const { identifier } = req.validatedBody;

        const { error } = await supabase
            .from('support_requests')
            .insert([{
                user_identifier: identifier,
                type: 'PASSWORD_RESET',
                status: 'PENDING'
            }]);

        if (error) throw error;

        res.json({ message: 'Reset request submitted. Please contact the admin for a manual reset.' });
    } catch (err) {
        next(err);
    }
});

export default router;
