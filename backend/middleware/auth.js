import jwt from 'jsonwebtoken';
import { getUserSentinelJti, isTokenRevoked } from './sessionStore.js';
import { getAnonClient } from '../db.js';

const getEnv = (name) => {
    const upper = name.toUpperCase();
    for (const key of Object.keys(process.env)) {
        if (key.toUpperCase() === upper) return process.env[key];
    }
    return undefined;
};

const getJwtSecret = () => {
    const secret = getEnv('JWT_SECRET');
    if (!secret) {
        throw new Error('JWT_SECRET environment variable is required.');
    }

    return secret;
};

export const parseCookies = (cookieHeader = '') => cookieHeader
    .split(';')
    .map(part => part.trim())
    .filter(Boolean)
    .reduce((acc, part) => {
        const separatorIndex = part.indexOf('=');
        if (separatorIndex === -1) return acc;

        const key = part.slice(0, separatorIndex);
        const value = decodeURIComponent(part.slice(separatorIndex + 1));
        acc[key] = value;
        return acc;
    }, {});

const verifyToken = async (token) => {
    try {
        const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
        const [revoked, userRevoked] = await Promise.all([
            isTokenRevoked(decoded.jti),
            isTokenRevoked(getUserSentinelJti(decoded.id))
        ]);
        if (revoked || userRevoked) {
            return { error: 'revoked' };
        }
        return { decoded, token };
    } catch {
        return { error: 'invalid' };
    }
};

// Candidate tokens in priority order. The HttpOnly cookie is the primary
// browser credential and is refreshed on every login; a Bearer token from
// IndexedDB is the native fallback. Trying both means a stale Bearer token
// left in storage can never mask a valid cookie (or vice versa).
export const getTokenCandidates = (req) => {
    const authHeader = req.headers.authorization;
    const cookies = parseCookies(req.headers.cookie);
    const bearerToken = authHeader?.startsWith('Bearer ')
        ? authHeader.split(' ')[1]
        : null;
    return [cookies.snowball_token, bearerToken].filter(Boolean);
};

// Resolves every valid token on the request. Used by /api/auth/logout so it
// can revoke all of them and clear the cookie even when one is already invalid.
export const resolveRequestAuth = async (req) => {
    const candidates = getTokenCandidates(req);
    const valid = [];
    for (const candidate of candidates) {
        const result = await verifyToken(candidate);
        if (result.decoded) valid.push(result);
    }
    return valid;
};

export const requireAuth = async (req, res, next) => {
    const candidates = getTokenCandidates(req);
    if (!candidates.length) {
        return res.status(401).json({ error: 'Unauthorized: No token provided' });
    }

    let lastError = 'invalid';
    let valid = null;
    for (const candidate of candidates) {
        const result = await verifyToken(candidate);
        if (result.decoded) {
            valid = result;
            break;
        }
        lastError = result.error;
    }

    if (!valid) {
        return res.status(401).json({
            error: lastError === 'revoked'
                ? 'Unauthorized: Session expired'
                : 'Unauthorized: Invalid token'
        });
    }

    req.user = valid.decoded;
    req.authToken = valid.token;

    // Attach per-request anon client with the user's JWT
    // so Supabase RLS policies can identify who the user is
    try {
        req.anonDb = getAnonClient(req.authToken);
    } catch {
        // anon key not configured — routes will fall back to serviceDb
    }

    next();
};
