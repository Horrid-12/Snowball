import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { providerPlaceholderEmail } from './oauthProviders.js';

export const getIdentities = async (db, userId) => {
    const { data, error } = await db
        .from('auth_identities')
        .select(
            'id, provider, provider_user_id, provider_email, provider_username, provider_avatar_url, created_at, updated_at'
        )
        .eq('user_id', userId)
        .order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
};

export const findIdentity = async (db, provider, providerUserId) => {
    const { data, error } = await db
        .from('auth_identities')
        .select('id, user_id, provider, provider_user_id, provider_email, provider_username, provider_avatar_url')
        .eq('provider', provider)
        .eq('provider_user_id', String(providerUserId))
        .maybeSingle();
    if (error) throw error;
    return data || null;
};

export const findUserByEmail = async (db, email) => {
    if (!email || String(email).endsWith('@snowball.local')) return null;
    const { data, error } = await db
        .from('users')
        .select('id, username, email, password, password_enabled')
        .eq('email', String(email).trim().toLowerCase())
        .maybeSingle();
    if (error) throw error;
    return data || null;
};

export const ensureUniqueUsername = async (db, base) => {
    const root = String(base || 'snowball').slice(0, 40) || 'snowball';
    for (let suffix = 0; suffix < 100; suffix += 1) {
        const candidate = suffix === 0 ? root : `${root.slice(0, 40 - String(suffix).length - 1)}_${suffix}`;
        const { data, error } = await db.from('users').select('id').eq('username', candidate).maybeSingle();
        if (error) throw error;
        if (!data) return candidate;
    }
    return `${root.slice(0, 30)}_${randomUUID().slice(0, 8)}`;
};

export const createOAuthUser = async (db, details) => {
    const password = await bcrypt.hash(randomUUID(), 10);
    const { data, error } = await db.rpc('create_oauth_user', {
        p_username: details.username,
        p_email: details.email || providerPlaceholderEmail(details.provider, details.providerUserId),
        p_password: password,
        p_provider: details.provider,
        p_provider_user_id: String(details.providerUserId),
        p_provider_email: details.providerEmail || null,
        p_provider_username: details.providerUsername || null,
        p_provider_avatar_url: details.providerAvatarUrl || null
    });
    if (error) throw error;
    return Number(Array.isArray(data) ? data[0] : data);
};

export const linkIdentity = async (db, userId, details) => {
    const { data, error } = await db
        .from('auth_identities')
        .insert({
            user_id: userId,
            provider: details.provider,
            provider_user_id: String(details.providerUserId),
            provider_email: details.providerEmail || null,
            provider_username: details.providerUsername || null,
            provider_avatar_url: details.providerAvatarUrl || null,
            updated_at: new Date().toISOString()
        })
        .select('id, provider, provider_email, provider_username, provider_avatar_url')
        .single();
    if (error) throw error;
    return data;
};

export const isUniqueViolation = (error) => error?.code === '23505';

export const recordAudit = async (db, { userId = null, eventType, provider = null, metadata = {} }) => {
    try {
        await db.from('auth_audit_events').insert({
            user_id: userId,
            event_type: eventType,
            provider,
            metadata
        });
    } catch (error) {
        console.warn('Auth audit event was not recorded:', error?.message || error);
    }
};
