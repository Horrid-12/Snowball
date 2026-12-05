import { Capacitor } from '@capacitor/core';
import { Bell, CalendarDays, Github, Link2, Music, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { islandActivityService } from '../../services/IslandActivityService.js';
import { notificationService } from '../../services/NotificationService.js';
import { apiFetch } from '../../utils/apiClient.js';
import { checkSpotifyStatus } from '../../utils/spotifyStatus.js';
import PhaseLayout from '../components/PhaseLayout.jsx';
import ToggleRow from '../components/ToggleRow.jsx';

const SURFACE_LABELS = {
    originOS: 'vivo / iQOO Origin Island',
    vivo: 'vivo / iQOO Origin Island',
    samsung: 'Samsung Now Bar',
    oneplus: 'OnePlus Live Alerts',
    standard: 'Standard Android notifications',
    androidx: 'Android Live Updates'
};

const formatSurface = (capabilities) => {
    if (!capabilities) return 'Detecting…';
    const key = String(capabilities.platform || '').toLowerCase();
    if (SURFACE_LABELS[key]) return SURFACE_LABELS[key];
    if (capabilities.originOSExtras) return SURFACE_LABELS.originOS;
    if (capabilities.liveUpdates) return 'Android Live Updates';
    return SURFACE_LABELS.standard;
};

export default function IntegrationsSetup({ state, update, saveNow }) {
    const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    const [calendarStatus, setCalendarStatus] = useState({ loading: true, connected: false, email: null });
    const [spotifyStatus, setSpotifyStatus] = useState({ loading: true, connected: false });
    const [spotifyClientId, setSpotifyClientId] = useState('');
    const [spotifyClientSecret, setSpotifyClientSecret] = useState('');
    const [spotifyRedirectUri, setSpotifyRedirectUri] = useState('');
    const [spotifyCredentialsSaved, setSpotifyCredentialsSaved] = useState(false);
    const [spotifyCredentialsMessage, setSpotifyCredentialsMessage] = useState('');
    const [providers, setProviders] = useState({ loading: true, passwordEnabled: true, identities: [] });
    const [permission, setPermission] = useState('unknown');
    const [capabilities, setCapabilities] = useState(null);
    const [busy, setBusy] = useState('');
    const [feedback, setFeedback] = useState('');
    const [notificationFeedback, setNotificationFeedback] = useState('');

    const notifications = state.integrations.notifications;

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            const [calendarResult, providerResult, spotifyResult, spotifyCredentialsResult] = await Promise.allSettled([
                apiFetch('/api/calendar/google/status').then((response) => (response.ok ? response.json() : null)),
                apiFetch('/api/auth/providers/identities').then((response) => (response.ok ? response.json() : null)),
                checkSpotifyStatus(),
                apiFetch('/api/spotify/credentials').then((response) => (response.ok ? response.json() : null))
            ]);

            if (cancelled) return;

            if (calendarResult.status === 'fulfilled' && calendarResult.value) {
                const connected = Boolean(calendarResult.value.connected);
                setCalendarStatus({ loading: false, connected, email: calendarResult.value.email || null });
                update((current) => ({
                    ...current,
                    integrations: {
                        ...current.integrations,
                        googleCalendar: { status: connected ? 'connected' : current.integrations.googleCalendar.status }
                    }
                }));
            } else {
                setCalendarStatus({ loading: false, connected: false, email: null });
            }

            if (spotifyResult.status === 'fulfilled' && spotifyResult.value) {
                setSpotifyStatus({ loading: false, connected: Boolean(spotifyResult.value.connected) });
            } else {
                setSpotifyStatus({ loading: false, connected: false });
            }

            if (spotifyCredentialsResult.status === 'fulfilled' && spotifyCredentialsResult.value) {
                const credentials = spotifyCredentialsResult.value;
                setSpotifyClientId(credentials.clientId || '');
                setSpotifyRedirectUri(credentials.redirectUri || '');
                setSpotifyCredentialsSaved(Boolean(credentials.hasClientSecret));
            }

            if (providerResult.status === 'fulfilled' && providerResult.value) {
                const identities = Array.isArray(providerResult.value.identities)
                    ? providerResult.value.identities
                    : [];
                setProviders({
                    loading: false,
                    passwordEnabled: providerResult.value.passwordEnabled !== false,
                    identities
                });
                update((current) => ({
                    ...current,
                    integrations: {
                        ...current.integrations,
                        linkedProviders: identities.map((identity) => identity.provider)
                    }
                }));
            } else {
                setProviders({ loading: false, passwordEnabled: true, identities: [] });
            }
        };

        load();

        const localSettings = notificationService.loadSettings();
        update((current) => ({
            ...current,
            integrations: {
                ...current.integrations,
                notifications: {
                    enabled: Boolean(localSettings.enabled),
                    habitReminderTime: localSettings.habitReminderTime || '08:00',
                    googleCalendarAlerts: localSettings.googleCalendarAlerts !== false
                }
            }
        }));

        notificationService
            .getPermissionStatus()
            .then((status) => !cancelled && setPermission(status))
            .catch(() => !cancelled && setPermission('unsupported'));

        if (isAndroid) {
            islandActivityService
                .getCapabilities()
                .then((result) => !cancelled && setCapabilities(result))
                .catch(() => !cancelled && setCapabilities({ platform: 'standard' }));
        }

        return () => {
            cancelled = true;
        };
    }, [isAndroid, update]);

    const patchNotifications = (patch) => {
        update((current) => ({
            ...current,
            integrations: {
                ...current.integrations,
                notifications: { ...current.integrations.notifications, ...patch }
            }
        }));
    };

    const toggleNotifications = async (enabled) => {
        setNotificationFeedback('');
        setBusy('notifications');

        try {
            if (enabled) {
                const nextPermission = await notificationService.requestPermission();
                setPermission(nextPermission);
                if (nextPermission !== 'granted') {
                    setNotificationFeedback(
                        nextPermission === 'denied'
                            ? 'Permission was denied. You can enable notifications later in your device settings.'
                            : 'Notifications are not available on this device. Your other settings will still save.'
                    );
                    notificationService.saveSettings({ enabled: false });
                    patchNotifications({ enabled: false });
                    return;
                }
                notificationService.saveSettings({
                    enabled: true,
                    habitReminderTime: notifications.habitReminderTime,
                    googleCalendarAlerts: notifications.googleCalendarAlerts
                });
                patchNotifications({ enabled: true });
                setNotificationFeedback('Notifications enabled for this device.');
            } else {
                notificationService.saveSettings({ enabled: false });
                patchNotifications({ enabled: false });
                setNotificationFeedback('Notifications disabled. You can re-enable them later.');
            }
        } catch (error) {
            setNotificationFeedback(error?.message || 'Could not update notification permission.');
        } finally {
            setBusy('');
        }
    };

    const updateNotificationSetting = (patch) => {
        notificationService.saveSettings(patch);
        patchNotifications(patch);
    };

    const connectCalendar = async () => {
        setBusy('calendar');
        setFeedback('');
        try {
            await saveNow?.();
            const response = await apiFetch('/api/calendar/google/auth-url');
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.url) {
                throw new Error(payload.error || 'Could not start Google Calendar connection.');
            }
            window.location.assign(payload.url);
        } catch (error) {
            setFeedback(error.message || 'Could not connect Google Calendar.');
            setBusy('');
        }
    };

    const linkProvider = async (provider) => {
        setBusy(provider);
        setFeedback('');
        try {
            await saveNow?.();
            const query = new URLSearchParams({ return_to: window.location.origin });
            const response = await apiFetch(`/api/auth/providers/${provider}/link?${query}`);
            const payload = await response.json().catch(() => ({}));
            if (response.status === 428) {
                throw new Error('Please sign out and sign in again before linking a provider.');
            }
            if (!response.ok || !payload.url) {
                throw new Error(payload.error || `Could not start ${provider} linking.`);
            }
            sessionStorage.setItem('snowball_return_to_onboarding', '1');
            window.location.assign(payload.url);
        } catch (error) {
            setFeedback(error.message || 'Could not link this provider.');
            setBusy('');
        }
    };

    const saveSpotifyCredentials = async () => {
        setBusy('spotify-credentials');
        setSpotifyCredentialsMessage('');
        try {
            const response = await apiFetch('/api/spotify/credentials', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    clientId: spotifyClientId.trim(),
                    clientSecret: spotifyClientSecret.trim()
                })
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
                throw new Error(payload?.error || 'Failed to save Spotify credentials.');
            }
            setSpotifyClientId(payload?.clientId || spotifyClientId.trim());
            setSpotifyRedirectUri(payload?.redirectUri || spotifyRedirectUri);
            setSpotifyClientSecret('');
            setSpotifyCredentialsSaved(true);
            setSpotifyCredentialsMessage('Spotify app credentials saved. Now connect Spotify below.');
        } catch (error) {
            setSpotifyCredentialsMessage(error.message || 'Failed to save Spotify credentials.');
        } finally {
            setBusy('');
        }
    };

    const connectSpotify = async () => {
        setBusy('spotify');
        setFeedback('');
        try {
            await saveNow?.();
            const response = await apiFetch('/api/spotify/auth');
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.url) {
                throw new Error(payload.error || 'Could not start Spotify connection.');
            }
            sessionStorage.setItem('snowball_return_to_onboarding', '1');
            window.location.assign(payload.url);
        } catch (error) {
            setFeedback(error.message || 'Could not connect Spotify.');
            setBusy('');
        }
    };

    const providerIcon = (provider) =>
        provider === 'google' ? <span aria-hidden="true">G</span> : <Github size={16} aria-hidden="true" />;

    return (
        <PhaseLayout
            phase={{
                id: 'integrations',
                shortTitle: 'Integrations',
                title: 'Integrations & notifications',
                description: ''
            }}
            eyebrow="Phase 6 · Optional"
            title="Connect only what you need"
            description="Everything on this page is optional. Skipping keeps Snowball fully usable, and no permission prompt appears until you ask for it."
        >
            <div className="onboarding-grid two">
                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <CalendarDays size={18} />
                        <div>
                            <h3>Google Calendar</h3>
                            <p>Two-way sync, daily schedule summary, and new-event alerts.</p>
                        </div>
                    </div>

                    <div className="onboarding-scope-box">
                        <strong>Snowball requests</strong>
                        <span>Read your calendar events</span>
                        <span>Create and update events you choose</span>
                        <span>Your Google account email, to show the connection</span>
                        <small>
                            Connecting Calendar is separate from signing in with Google. Snowball never reads mail,
                            files, or contacts.
                        </small>
                    </div>

                    {calendarStatus.loading ? (
                        <p className="onboarding-hint">Checking Google Calendar status…</p>
                    ) : calendarStatus.connected ? (
                        <p className="onboarding-success">
                            Connected{calendarStatus.email ? ` as ${calendarStatus.email}` : ''}. Events sync both ways.
                        </p>
                    ) : (
                        <button
                            type="button"
                            className="riff-btn riff-btn-primary"
                            onClick={connectCalendar}
                            disabled={busy === 'calendar'}
                        >
                            {busy === 'calendar' ? 'Opening Google…' : 'Connect Google Calendar'}
                        </button>
                    )}

                    <p className="onboarding-hint">
                        {state.integrations.googleCalendar.status === 'connected'
                            ? 'You can disconnect it later from Calendar or Settings.'
                            : 'You can skip this and connect later from Calendar.'}
                    </p>

                    <div className="onboarding-panel-title spaced">
                        <Music size={18} />
                        <div>
                            <h3>Spotify</h3>
                            <p>Now playing widget and playback controls on your dashboard.</p>
                        </div>
                    </div>

                    <div className="onboarding-scope-box">
                        <strong>Snowball requests</strong>
                        <span>See what's playing and control playback</span>
                        <span>Read your playlists and saved music</span>
                        <small>Separate from sign-in. Skipping keeps the rest of Snowball fully usable.</small>
                    </div>

                    {!spotifyStatus.loading && !spotifyStatus.connected ? (
                        <>
                            <div className="onboarding-field">
                                <label htmlFor="onboarding-spotify-client-id">Spotify Client ID</label>
                                <input
                                    id="onboarding-spotify-client-id"
                                    type="text"
                                    value={spotifyClientId}
                                    onChange={(event) => setSpotifyClientId(event.target.value)}
                                    placeholder="From your Spotify app dashboard"
                                    autoComplete="off"
                                    spellCheck={false}
                                />
                            </div>
                            <div className="onboarding-field">
                                <label htmlFor="onboarding-spotify-client-secret">Spotify Client Secret</label>
                                <input
                                    id="onboarding-spotify-client-secret"
                                    type="password"
                                    value={spotifyClientSecret}
                                    onChange={(event) => setSpotifyClientSecret(event.target.value)}
                                    placeholder={
                                        spotifyCredentialsSaved
                                            ? 'Saved — enter a new secret to replace it'
                                            : 'Paste your Spotify app secret'
                                    }
                                    autoComplete="off"
                                />
                            </div>
                            {spotifyRedirectUri ? (
                                <p className="onboarding-hint">
                                    Add this redirect URI in your Spotify app settings:{' '}
                                    <code>{spotifyRedirectUri}</code>
                                </p>
                            ) : null}
                            <button
                                type="button"
                                className="onboarding-small-button"
                                onClick={saveSpotifyCredentials}
                                disabled={
                                    busy === 'spotify-credentials' ||
                                    !spotifyClientId.trim() ||
                                    !spotifyClientSecret.trim()
                                }
                            >
                                {busy === 'spotify-credentials'
                                    ? 'Saving…'
                                    : spotifyCredentialsSaved
                                      ? 'Update credentials'
                                      : 'Save credentials'}
                            </button>
                            {spotifyCredentialsMessage ? (
                                <p className="onboarding-hint" role="status">
                                    {spotifyCredentialsMessage}
                                </p>
                            ) : null}
                        </>
                    ) : null}

                    {spotifyStatus.loading ? (
                        <p className="onboarding-hint">Checking Spotify status…</p>
                    ) : spotifyStatus.connected ? (
                        <p className="onboarding-success">
                            Spotify is connected. The player appears on your dashboard.
                        </p>
                    ) : (
                        <button
                            type="button"
                            className="riff-btn riff-btn-primary"
                            onClick={connectSpotify}
                            disabled={busy === 'spotify'}
                        >
                            {busy === 'spotify' ? 'Opening Spotify…' : 'Connect Spotify'}
                        </button>
                    )}

                    <p className="onboarding-hint">
                        {spotifyStatus.connected
                            ? 'You can disconnect it later from Settings.'
                            : 'You can skip this and connect later from Settings.'}
                    </p>

                    <div className="onboarding-panel-title spaced">
                        <Link2 size={18} />
                        <div>
                            <h3>Login methods</h3>
                            <p>Linking another provider never gives Calendar access.</p>
                        </div>
                    </div>

                    {providers.loading ? (
                        <p className="onboarding-hint">Checking linked providers…</p>
                    ) : (
                        <div className="provider-list">
                            <div className="provider-row">
                                <span className="provider-mark">@</span>
                                <div>
                                    <strong>Username & password</strong>
                                    <small>{providers.passwordEnabled ? 'Enabled' : 'Not enabled'}</small>
                                </div>
                                <span className="provider-state">{providers.passwordEnabled ? 'Ready' : 'Off'}</span>
                            </div>
                            {['google', 'github'].map((provider) => {
                                const identity = providers.identities.find((item) => item.provider === provider);
                                return (
                                    <div key={provider} className="provider-row">
                                        <span className="provider-mark">{providerIcon(provider)}</span>
                                        <div>
                                            <strong>{provider === 'google' ? 'Google' : 'GitHub'}</strong>
                                            <small>
                                                {identity
                                                    ? [identity.provider_username, identity.provider_email]
                                                          .filter(Boolean)
                                                          .join(' · ') || 'Linked'
                                                    : 'Not linked'}
                                            </small>
                                        </div>
                                        {identity ? (
                                            <span className="provider-state is-linked">Linked</span>
                                        ) : (
                                            <button
                                                type="button"
                                                className="onboarding-small-button"
                                                onClick={() => linkProvider(provider)}
                                                disabled={Boolean(busy)}
                                            >
                                                {busy === provider ? 'Opening…' : 'Link'}
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    <p className="onboarding-hint">
                        Unlinking and password changes stay in Settings → Security & Login.
                    </p>
                </section>

                <section className="onboarding-panel">
                    <div className="onboarding-panel-title">
                        <Bell size={18} />
                        <div>
                            <h3>Notifications</h3>
                            <p>Snowball only asks the operating system after you switch this on.</p>
                        </div>
                    </div>

                    <ToggleRow
                        label="Task and habit reminders"
                        description="Due-task alerts and the daily habit reminder supported by this build."
                        checked={notifications.enabled}
                        onChange={toggleNotifications}
                        disabled={busy === 'notifications'}
                    />

                    <div className="notification-detail">
                        <label htmlFor="onboarding-habit-reminder">Daily habit reminder</label>
                        <input
                            id="onboarding-habit-reminder"
                            type="time"
                            value={notifications.habitReminderTime}
                            disabled={!notifications.enabled}
                            onChange={(event) => updateNotificationSetting({ habitReminderTime: event.target.value })}
                        />
                        <p className="onboarding-hint">This is the existing reminder time used by the habit tracker.</p>
                    </div>

                    <ToggleRow
                        label="New Google Calendar event alerts"
                        description="In-app alerts when a new event appears in your Google Calendar."
                        checked={notifications.googleCalendarAlerts}
                        onChange={(enabled) => updateNotificationSetting({ googleCalendarAlerts: enabled })}
                    />

                    <p className="onboarding-hint">
                        Current permission: <strong>{permission}</strong>. Daily summaries, break notifications, and
                        weekly review reminders are not part of this build, so they are not shown here.
                    </p>
                    {notificationFeedback ? (
                        <p className="onboarding-feedback" role="status">
                            {notificationFeedback}
                        </p>
                    ) : null}

                    {isAndroid ? (
                        <>
                            <div className="onboarding-panel-title spaced">
                                <Smartphone size={18} />
                                <div>
                                    <h3>This Android device</h3>
                                    <p>Snowball detects the active surface instead of guessing from the brand name.</p>
                                </div>
                            </div>
                            <div className="device-capability">
                                <span>Detected surface</span>
                                <strong>{formatSurface(capabilities)}</strong>
                                <small>
                                    {capabilities?.liveUpdates || capabilities?.originOSExtras
                                        ? 'Live timer updates can appear on the system surface while a session runs.'
                                        : 'Falls back to standard Android notifications when no live surface is available.'}
                                </small>
                            </div>
                            <p className="onboarding-hint">
                                No overlay or unnecessary background permission is requested.
                            </p>
                        </>
                    ) : null}

                    {feedback ? (
                        <p className="onboarding-error" role="alert">
                            {feedback}
                        </p>
                    ) : null}
                </section>
            </div>
        </PhaseLayout>
    );
}
