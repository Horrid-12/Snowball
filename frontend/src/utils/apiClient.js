import { API_URL, isTauriDesktop } from '../config.js';

// In-memory auth store — never persisted to localStorage directly.
// For cross-session persistence (needed by Tauri/Capacitor Bearer auth),
// the token is stored in IndexedDB via the init/save helpers below.
let _authToken = null;
let _userData = null;
let _authInitPromise = null;

const SESSION_FLAG_KEY = 'snowball_session_active';

export const setAuthToken = (token) => {
    _authToken = token;
    _authInitPromise = Promise.resolve(!!token);
    if (token) saveTokenToDB(token);
};
export const getAuthToken = () => _authToken;
export const clearAuthToken = () => {
    _authToken = null;
    _authInitPromise = Promise.resolve(false);
    removeTokenFromDB();
};

export const setUserData = (user) => { _userData = user; };
export const getUserData = () => _userData;
export const clearUserData = () => { _userData = null; };

// Persist the token to IndexedDB so it survives page reload (for Tauri/Capacitor Bearer auth)
const DB_NAME = 'SnowballDB';
const STORE_NAME = 'stats';
const TOKEN_KEY = '_snowball_auth_token';

const openDB = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
            req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
    };
});

const saveTokenToDB = async (token) => {
    try {
        const db = await openDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put({ id: TOKEN_KEY, value: token });
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        });
    } catch { /* IndexedDB unavailable */ }
};

// Decode the JWT payload (no signature check needed client-side) to drop
// tokens that are already expired before they can shadow a valid cookie.
const isTokenExpired = (token) => {
    try {
        const payload = String(token).split('.')[1];
        if (!payload) return false;
        const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
        const decoded = JSON.parse(atob(padded));
        return typeof decoded.exp === 'number' && decoded.exp * 1000 <= Date.now() + 5000;
    } catch {
        return false;
    }
};

const loadTokenFromDB = async () => {
    try {
        const db = await openDB();
        const result = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(TOKEN_KEY);
            req.onsuccess = () => { db.close(); resolve(req.result); };
            req.onerror = () => { db.close(); reject(req.error); };
        });
        const token = result?.value || null;
        if (token && isTokenExpired(token)) {
            removeTokenFromDB();
            return null;
        }
        return token;
    } catch { return null; }
};

const removeTokenFromDB = async () => {
    try {
        const db = await openDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(TOKEN_KEY);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        });
    } catch { /* noop */ }
};

export const persistSession = () => {
    try { localStorage.setItem(SESSION_FLAG_KEY, '1'); } catch { /* noop */ }
};

export const clearSession = () => {
    try { localStorage.removeItem(SESSION_FLAG_KEY); } catch { /* noop */ }
    _authToken = null;
    _userData = null;
    _authInitPromise = Promise.resolve(false);
    removeTokenFromDB();
};

export const hasPersistedSession = () => {
    try {
        if (localStorage.getItem(SESSION_FLAG_KEY)) return true;
        // Migrate from legacy key
        const legacy = localStorage.getItem('snowball_user');
        if (legacy) {
            localStorage.setItem(SESSION_FLAG_KEY, '1');
            return true;
        }
        return false;
    } catch { return false; }
};

// Called once on app startup (or on demand) to restore the Bearer token from IndexedDB
export const initAuthFromStorage = () => {
    if (!_authInitPromise) {
        _authInitPromise = (async () => {
            const token = await loadTokenFromDB();
            if (token) {
                _authToken = token;
            }
            return !!token;
        })();
    }
    return _authInitPromise;
};

const toUrl = (input) => {
    if (typeof input !== 'string') return input;
    if (/^https?:\/\//i.test(input)) return input;
    return `${API_URL}${input.startsWith('/') ? input : `/${input}`}`;
};

let _tauriFetchModule = null;

const getFetcher = async () => {
    if (_tauriFetchModule) return _tauriFetchModule;
    if (isTauriDesktop) {
        try {
            _tauriFetchModule = (await import('@tauri-apps/plugin-http')).fetch;
            return _tauriFetchModule;
        } catch {
            // Fall back to native fetch if plugin not available
        }
    }
    _tauriFetchModule = fetch;
    return _tauriFetchModule;
};

export const apiFetch = async (input, init = {}) => {
    // Restore any persisted Bearer token from IndexedDB before sending the
    // request, even if the localStorage session flag is missing (cookie-only
    // sessions, cleared storage, native builds).
    if (!_authToken) {
        await initAuthFromStorage();
    }

    const headers = new Headers(init.headers || {});
    headers.set('X-Requested-With', 'XMLHttpRequest');

    const token = _authToken;
    if (token && !isTokenExpired(token)) {
        headers.set('Authorization', `Bearer ${token}`);
    }

    const requestInit = {
        ...init,
        headers,
    };

    // Browser fetch needs credentials to send HttpOnly cookie; Tauri HTTP plugin
    // uses the Rust reqwest client which bypasses the webview (no cookie jar).
    if (!isTauriDesktop) {
        requestInit.credentials = 'include';
    }

    const url = toUrl(input);
    const reqMethod = init.method || 'GET';
    const isAndroid = typeof window !== 'undefined' && /Android/i.test(navigator.userAgent);

    if (isAndroid) {
        console.log(`[apiFetch] Requesting: ${reqMethod} ${url}`);
    }

    try {
        const fetcher = await getFetcher();
        return await fetcher(url, requestInit);
    } catch (err) {
        const isAbort = err?.name === 'AbortError' || /aborted/i.test(err?.message || '');
        if (!isAbort) {
            const errMsg = typeof err === 'string' ? err : (err.message || err.toString?.() || 'Unknown error');
            console.error(`[apiFetch] ${reqMethod} ${url} failed:`, errMsg);
        }
        throw err;
    }
};
