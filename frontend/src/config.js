import { Capacitor } from '@capacitor/core';

const isTauri = typeof window !== 'undefined' && (
    !!window.__TAURI__ ||              // Tauri v1
    !!window.__TAURI_INTERNALS__        // Tauri v2
);
const isNativeAndroid = Capacitor?.isNativePlatform() && Capacitor.getPlatform() === 'android';
const localApiUrl = isNativeAndroid ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
const productionApiUrl = 'https://snowball-ruddy.vercel.app';

export const isTauriDesktop = isTauri;

// The dev Android preview runs the web build inside a same-origin iframe. It
// opts in with this query param so Android-only UI (Material You) can be
// exercised without a native shell.
export const ANDROID_PREVIEW_PARAM = 'androidPreview';
export const isAndroidPreview = (() => {
    try {
        return (
            typeof window !== 'undefined' &&
            new URLSearchParams(window.location.search).get(ANDROID_PREVIEW_PARAM) === '1'
        );
    } catch {
        return false;
    }
})();

// Discord application client ID, baked into the bundle so the CI-built
// desktop app works without a gitignored .env. VITE_DISCORD_CLIENT_ID
// still overrides it when present.
export const DISCORD_CLIENT_ID = '1487509274207981718';

export const API_URL = import.meta.env?.PROD
    ? productionApiUrl
    : localApiUrl;




