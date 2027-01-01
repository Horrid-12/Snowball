import { Github } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isNativeGoogleSignInAvailable, signInWithGoogleNative } from '../services/GoogleSignInService.js';
import { getApiErrorMessage } from '../utils/api.js';
import { apiFetch, persistSession, setAuthToken } from '../utils/apiClient.js';
import { DoodleLayer, SnowballMark } from './Doodles.jsx';

const AuthModal = ({ onLogin }) => {
    const [isRegister, setIsRegister] = useState(false);
    const [formData, setFormData] = useState({ username: '', email: '', password: '' });
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        const messages = {
            cancelled: 'Sign-in was cancelled.',
            invalid_state: 'This sign-in link expired or was already used. Please try again.',
            email_conflict:
                'That email belongs to a different Snowball account. Sign in with that account, then link this provider in Security & Login.',
            conflict:
                'This provider is already linked to another Snowball account. Sign in to that account to manage it.',
            error: 'Provider sign-in failed. Please try again.'
        };
        const callback = new URLSearchParams(window.location.search).get('auth');
        if (messages[callback]) {
            setError(messages[callback]);
            const params = new URLSearchParams(window.location.search);
            params.delete('auth');
            params.delete('auth_code');
            const query = params.toString();
            window.history.replaceState(
                window.history.state,
                '',
                `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
            );
        }
        const handleCallbackFailure = (event) => setError(event.detail || messages.error);
        window.addEventListener('snowball-auth-callback-failed', handleCallbackFailure);
        return () => window.removeEventListener('snowball-auth-callback-failed', handleCallbackFailure);
    }, []);

    const startBrowserProviderSignIn = async (provider) => {
        try {
            const query = new URLSearchParams({ return_to: window.location.origin });
            const response = await apiFetch(`/api/auth/providers/${provider}/start?${query}`);
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.url) {
                throw new Error(data.error || `Could not start ${provider} sign-in`);
            }
            window.location.assign(data.url);
        } catch (err) {
            const message = typeof err === 'string' ? err : err?.message || '';
            setError(message || 'Could not reach the server. Make sure the backend is running.');
            setLoading(false);
        }
    };

    const handleProviderSignIn = async (provider) => {
        if (loading) return;
        setError('');

        if (provider === 'google' && isNativeGoogleSignInAvailable()) {
            setLoading(true);

            let nativeSignIn;
            try {
                nativeSignIn = await signInWithGoogleNative();
            } catch (err) {
                // Non-testers (Testing-mode consent screen), missing
                // credentials, and provider configuration failures can still
                // sign in through the browser flow. A genuine user cancel stays put.
                if (err.fallbackToBrowser) {
                    await startBrowserProviderSignIn(provider);
                    return;
                }
                if (err.code === 'cancelled') {
                    setError('Sign-in was cancelled.');
                } else {
                    setError(err.message || 'Google sign-in failed. Please try again.');
                }
                setLoading(false);
                return;
            }

            if (!nativeSignIn) {
                await startBrowserProviderSignIn(provider);
                return;
            }

            try {
                const response = await apiFetch('/api/auth/providers/google/native', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(nativeSignIn)
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok || !data.token || !data.user) {
                    const error = new Error(data.error || 'Google sign-in failed');
                    error.code = data.code;
                    throw error;
                }

                setAuthToken(data.token);
                persistSession();
                const createdAtMs = Date.parse(data.user?.created_at || '');
                const accountIsRecent =
                    Number.isFinite(createdAtMs) &&
                    Date.now() - createdAtMs >= 0 &&
                    Date.now() - createdAtMs < 24 * 60 * 60 * 1000;
                onLogin(data.user, { isNewUser: data.isNewUser !== false || accountIsRecent });
            } catch (err) {
                if (err.code === 'native_google_not_configured') {
                    await startBrowserProviderSignIn(provider);
                } else if (err.code === 'email_conflict') {
                    setError(
                        'That email belongs to a different Snowball account. Sign in with that account, then link Google in Security & Login.'
                    );
                    setLoading(false);
                } else {
                    setError(err.message || 'Google sign-in failed. Please try again.');
                    setLoading(false);
                }
            }
            return;
        }

        setLoading(true);
        await startBrowserProviderSignIn(provider);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';

        try {
            const response = await apiFetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(formData)
            });
            const data = await response.json();

            if (response.ok) {
                if (data.token) {
                    setAuthToken(data.token);
                    persistSession();
                }
                onLogin(data.user, { isNewUser: isRegister });
            } else {
                setError(getApiErrorMessage(data, 'Authentication failed'));
            }
        } catch (err) {
            const msg =
                typeof err === 'string'
                    ? err
                    : err.message || (err.toString && err.toString() !== '[object Object]' ? err.toString() : '') || '';
            if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Network')) {
                setError('Could not connect to server');
            } else if (msg.includes('abort')) {
                setError('Request timed out');
            } else if (!msg) {
                setError('Could not connect to server (Unknown)');
            } else {
                setError(`Connection error: ${msg}`);
            }
            console.error('[AuthModal] Login error:', err);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="auth-screen">
            <DoodleLayer />
            <div className="auth-brand">
                <SnowballMark size={38} />
                <span className="auth-wordmark">Snowball.</span>
            </div>

            <div className="auth-card card-container">
                <div className="auth-heading">
                    <span className="auth-kicker">{isRegister ? 'New account' : 'Sign in'}</span>
                    <h2 className="auth-title">{isRegister ? 'Create Account' : 'Welcome to Snowball'}</h2>
                    <p className="auth-subtitle">
                        {isRegister
                            ? 'One account for tasks, habits, notes, and deep work.'
                            : 'Sign in to pick up right where you left off.'}
                    </p>
                </div>

                {error && (
                    <p className="auth-error" role="alert">
                        {error}
                    </p>
                )}

                <div className="auth-provider-buttons">
                    <button
                        type="button"
                        className="auth-provider-button"
                        onClick={() => handleProviderSignIn('google')}
                        disabled={loading}
                    >
                        <span className="auth-google-mark" aria-hidden="true">
                            G
                        </span>
                        Continue with Google
                    </button>
                    <button
                        type="button"
                        className="auth-provider-button"
                        onClick={() => handleProviderSignIn('github')}
                        disabled={loading}
                    >
                        <Github size={19} aria-hidden="true" />
                        Continue with GitHub
                    </button>
                </div>
                <div className="auth-divider" aria-hidden="true">
                    <span>or</span>
                </div>

                <form onSubmit={handleSubmit} className="auth-form">
                    <input
                        type="text"
                        name="username"
                        autoComplete="username"
                        className="auth-input"
                        placeholder="Username or Email"
                        aria-label="Username or Email"
                        required
                        value={formData.username}
                        onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    />
                    {isRegister && (
                        <input
                            type="email"
                            name="email"
                            autoComplete="email"
                            className="auth-input"
                            placeholder="Email"
                            aria-label="Email"
                            required
                            value={formData.email}
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        />
                    )}
                    <input
                        type="password"
                        name="password"
                        autoComplete={isRegister ? 'new-password' : 'current-password'}
                        className="auth-input"
                        placeholder="Password"
                        aria-label="Password"
                        required
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    />

                    <button type="submit" className="riff-btn riff-btn-primary auth-submit" disabled={loading}>
                        {loading ? 'Processing...' : isRegister ? 'Register' : 'Login'}
                    </button>
                </form>

                <p className="auth-switch">
                    {isRegister ? 'Already have an account?' : "Don't have an account?"}
                    <button type="button" className="auth-link" onClick={() => setIsRegister(!isRegister)}>
                        {isRegister ? 'Login' : 'Register'}
                    </button>
                </p>
            </div>
        </div>
    );
};

export default AuthModal;
