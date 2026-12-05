import { Capacitor } from '@capacitor/core';
import { ErrorCode, GoogleSignIn } from '@capawesome/capacitor-google-sign-in';

const WEB_CLIENT_ID = import.meta.env?.VITE_GOOGLE_WEB_CLIENT_ID?.trim() || '';
let initializePromise = null;

// Credential Manager does not expose a dedicated "not a test user" code: Google
// surfaces Testing-mode and account-authorization failures as provider
// configuration errors, generic credential errors, or cancellations whose
// message still describes the authorization failure. Those cases should fall
// back to the browser flow instead of dead-ending on the login card.
const BROWSER_FALLBACK_MESSAGE_PATTERNS = [
    /access[_\s-]*(blocked|denied)/i,
    /not\s+(?:a\s+)?test\s+user/i,
    /\btest\s+users?\b/i,
    /developer\s+hasn'?t\s+given\s+you\s+access/i,
    /org_internal/i,
    /unauthorized[_\s-]*client/i,
    /account\s+reauth\s+failed/i,
    /\b28444\b/,
    /developer\s+console\s+is\s+not\s+set\s+up\s+correctly/i,
    /unregistered_on_api_console/i,
    /not\s+registered\s+to\s+use\s+oauth/i,
    /package\s+name\s+and\s+sha-1/i
];

const matchesBrowserFallback = (error) => {
    const text = `${error?.code || ''} ${error?.message || ''}`;
    return BROWSER_FALLBACK_MESSAGE_PATTERNS.some((pattern) => pattern.test(text));
};

function createNonce() {
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
}

function normalizeNativeError(error) {
    const nativeError = new Error(error?.message || 'Google sign-in failed');
    const accountNotAuthorized = matchesBrowserFallback(error);
    nativeError.code = accountNotAuthorized
        ? 'account_not_authorized'
        : error?.code === ErrorCode.SignInCanceled
          ? 'cancelled'
          : error?.code === ErrorCode.NoCredentialAvailable
            ? 'no_credential'
            : error?.code === ErrorCode.ProviderConfigurationError
              ? 'provider_configuration_error'
              : 'native_sign_in_failed';
    nativeError.fallbackToBrowser =
        accountNotAuthorized ||
        nativeError.code === 'provider_configuration_error' ||
        nativeError.code === 'no_credential';
    return nativeError;
}

export const isNativeGoogleSignInAvailable = () =>
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && Boolean(WEB_CLIENT_ID);

export const signInWithGoogleNative = async () => {
    if (!isNativeGoogleSignInAvailable()) return null;

    if (!initializePromise) {
        initializePromise = GoogleSignIn.initialize({ clientId: WEB_CLIENT_ID }).catch((error) => {
            initializePromise = null;
            throw normalizeNativeError(error);
        });
    }
    await initializePromise;

    const nonce = createNonce();
    try {
        const result = await GoogleSignIn.signIn({ nonce });
        if (!result?.idToken) {
            const error = new Error('Google did not return a sign-in token');
            error.code = 'native_sign_in_failed';
            throw error;
        }
        return { idToken: result.idToken, nonce };
    } catch (error) {
        throw error?.code ? error : normalizeNativeError(error);
    }
};
