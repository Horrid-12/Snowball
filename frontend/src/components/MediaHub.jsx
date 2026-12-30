import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Music, Video, Play, Pause, SkipForward, SkipBack, Search, ChevronDown, ChevronUp } from 'lucide-react';
import { AppLauncher } from '@capacitor/app-launcher';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { apiFetch } from '../utils/apiClient';
import { nativeConfirm } from '../utils/confirm.js';
import { isTauriDesktop } from '../config.js';
import YouTubePanel from './YouTubePanel.jsx';
import { SkeletonBox, SkeletonCircle } from './Skeletons.jsx';
import { getCachedSpotifyStatus, setCachedSpotifyStatus, notifySpotifyStatusChanged } from '../utils/spotifyStatus.js';
import { stripUrlParams } from '../utils/urlParams.js';

const MediaHub = ({ onReady, showSpotifyTab = true, showYoutubeTab = true }) => {
    const [activeTab, setActiveTab] = useState(() => {
        if (!showSpotifyTab || !getCachedSpotifyStatus()) {
            return showYoutubeTab ? 'youtube' : 'spotify';
        }
        return 'spotify';
    });
    const [isExpanded, setIsExpanded] = useState(true);
    const [youtubeBackgroundPlayback, setYoutubeBackgroundPlayback] = useState(() => {
        try {
            return localStorage.getItem('snowball_yt_background_playback') === 'true';
        } catch (_error) {
            return false;
        }
    });

    useEffect(() => {
        localStorage.setItem('snowball_yt_background_playback', String(youtubeBackgroundPlayback));
    }, [youtubeBackgroundPlayback]);

    // Spotify State
    const [spotifyData, setSpotifyData] = useState(null);
    const [spotifyConnected, setSpotifyConnected] = useState(() => getCachedSpotifyStatus());

    const canShowSpotify = Boolean(showSpotifyTab && spotifyConnected);
    const canShowYoutube = Boolean(showYoutubeTab);

    useEffect(() => {
        if (!canShowSpotify && canShowYoutube) {
            setActiveTab('youtube');
        } else if (canShowSpotify && !canShowYoutube) {
            setActiveTab('spotify');
        }
    }, [canShowSpotify, canShowYoutube]);
    const [isCheckingStatus, setIsCheckingStatus] = useState(true);
    const [spotifyResults, setSpotifyResults] = useState([]);
    const [spotifyQuery, setSpotifyQuery] = useState('');
    const [spotifyLoading, setSpotifyLoading] = useState(false);
    const [spotifyProgress, setSpotifyProgress] = useState(0);
    const [playlists, setPlaylists] = useState([]);
    const [selectedPlaylist, setSelectedPlaylist] = useState('');
    const [lyrics, setLyrics] = useState('');
    const [showLyrics, setShowLyrics] = useState(false);
    const [retryInterval, setRetryInterval] = useState(30000); // Super slow default (30s)
    const [isSyncPaused, setIsSyncPaused] = useState(false);
    const [isRateLimited, setIsRateLimited] = useState(false);
    const [syncedLyrics, setSyncedLyrics] = useState(null); // [{ time: ms, text: string }]
    const [currentLyricIndex, setCurrentLyricIndex] = useState(-1);
    const lyricsContainerRef = useRef(null);
    const [spotifySearching, setSpotifySearching] = useState(false);
    const [spotifyCredentialSource, setSpotifyCredentialSource] = useState('shared');
    const [spotifyStatusError, setSpotifyStatusError] = useState('');
    
    // Playlists & Lyrics (These were already grouped, keeping them here)
    // const [playlists, setPlaylists] = useState([]); // Moved above
    // const [selectedPlaylist, setSelectedPlaylist] = useState(''); // Moved above
    // const [showLyrics, setShowLyrics] = useState(false); // Moved above
    // const [lyrics, setLyrics] = useState(''); // Moved above

    const [message, setMessage] = useState(null); // { type: 'success' | 'error', text: string }

    const refreshSpotifyStatus = useCallback(async () => {
        try {
            const response = await apiFetch('/api/spotify/status');
            if (!response.ok) return null;
            const data = await response.json();
            const isConn = Boolean(data.connected);
            setSpotifyConnected(isConn);
            setCachedSpotifyStatus(isConn);
            notifySpotifyStatusChanged(isConn);
            setSpotifyCredentialSource(data.credentialSource || 'shared');
            setSpotifyStatusError('');
            return isConn;
        } catch (_error) {
            setSpotifyStatusError('Could not check Spotify connection status.');
            return null;
        }
    }, []);

    // Scroll lyrics to active line
    useEffect(() => {
        if (!syncedLyrics || !showLyrics) return;
        
        const index = syncedLyrics.findLastIndex(l => l.time <= spotifyProgress);
        if (index !== currentLyricIndex) {
            setCurrentLyricIndex(index);
            const activeEl = document.getElementById(`lyric-${index}`);
            if (activeEl && lyricsContainerRef.current) {
                const container = lyricsContainerRef.current;
                const scrollPos = activeEl.offsetTop - container.offsetTop - (container.clientHeight / 2) + (activeEl.clientHeight / 2);
                container.scrollTo({ top: scrollPos, behavior: 'smooth' });
            }
        }
    }, [spotifyProgress, syncedLyrics, showLyrics, currentLyricIndex]);

    // Spotify Polling
    const pollInterval = useRef(null);
    const pollTimeouts = useRef([]);
    const lastPlaylistAttemptRef = useRef(0);

    const clearTimeouts = () => {
        pollTimeouts.current.forEach(clearTimeout);
        pollTimeouts.current = [];
    };

    const fetchSpotify = useCallback(async () => {
        try {
            const response = await apiFetch('/api/spotify/now-playing');

            if (response.status === 429) {
                const data = await response.json().catch(() => ({}));
                const retryAfter = data.retryAfter || response.headers.get('retry-after') || 10;
                
                if (retryAfter > 60) {
                    setIsSyncPaused(true);
                    setIsRateLimited(true);
                    setMessage({ type: 'error', text: `Spotify rate limit is high (${retryAfter}s). Sync paused to protect your account.` });
                    // Always resume: pausing without a resume timer left the player
                    // stuck on "Spotify Stopped" until the component remounted.
                    pollTimeouts.current.push(
                        setTimeout(() => {
                            setIsSyncPaused(false);
                            setIsRateLimited(false);
                        }, (retryAfter + 5) * 1000)
                    );
                } else {
                    setIsRateLimited(false);
                    setRetryInterval(retryAfter * 1000 + 1000);
                }
                console.warn(`Rate limited. retryAfter: ${retryAfter}s`);
                setSpotifyLoading(false);
                return;
            }
            
            if (response.ok) {
                const data = await response.json();
                setSpotifyConnected(true);
                setSpotifyData(data);
                setIsSyncPaused(false);
                setIsRateLimited(false);
                if (data.item) { // Only set progress if an item is playing
                    setSpotifyProgress(data.progress_ms);
                }
                setRetryInterval(3000); // Super snappy polling (3s) when active 🚀

                // Playlists: retry at most once a minute until one succeeds. The
                // old one-shot flag left the dropdown on "None found" forever
                // after a single 429/403.
                if (playlists.length === 0 && Date.now() - lastPlaylistAttemptRef.current > 60000) {
                    lastPlaylistAttemptRef.current = Date.now();
                    apiFetch('/api/spotify/playlists')
                        .then(async r => {
                            if (!r.ok) return;
                            const data = await r.json();
                            if (Array.isArray(data)) setPlaylists(data);
                        })
                        .catch(() => {});
                }

            } else if (response.status === 401) {
                const stillConnected = await refreshSpotifyStatus();
                if (stillConnected === false) {
                    setSpotifyConnected(false);
                    setSpotifyData(null);
                    setMessage(prev =>
                        prev?.text === 'Spotify is not connected. Reconnect it in Preferences.'
                            ? prev
                            : { type: 'error', text: 'Spotify is not connected. Reconnect it in Preferences.' }
                    );
                } else {
                    setMessage(prev =>
                        prev?.text === 'Spotify token expired and could not be refreshed. Reconnect Spotify in Preferences.'
                            ? prev
                            : {
                                  type: 'error',
                                  text: 'Spotify token expired and could not be refreshed. Reconnect Spotify in Preferences.'
                              }
                    );
                }
                setIsRateLimited(false);
                // No need to show persistent error for 401, it just means not connected
            } else {
                setIsRateLimited(false);
                if (response.status !== 401) {
                    const errData = await response.json().catch(() => ({}));
                    console.error('Spotify API error:', errData);
                    // Only show persistent error if it's serious (like 403 Forbidden)
                    if (response.status === 403) {
                        const text =
                            'Spotify access is limited on the shared app right now. Self-hosted users can swap in their own Spotify app credentials.';
                        setMessage(prev => (prev?.text === text ? prev : { type: 'error', text }));
                    }
                }
            }
        } catch (err) {
            console.error('Spotify fetch error:', err);
        } finally {
            setSpotifyLoading(false);
        }
    }, [playlists.length, refreshSpotifyStatus]);

    useEffect(() => {
        const handleStatusChanged = (e) => {
            if (typeof e.detail?.connected === 'boolean') {
                setSpotifyConnected(e.detail.connected);
            }
        };
        window.addEventListener('snowball-spotify-status-changed', handleStatusChanged);
        return () => window.removeEventListener('snowball-spotify-status-changed', handleStatusChanged);
    }, []);

    // Mount effect: check connection status once and process Spotify redirect callbacks
    useEffect(() => {
        let mounted = true;

        const initSpotify = async () => {
            try {
                const isConn = await refreshSpotifyStatus();
                if (isConn && mounted) {
                    await fetchSpotify();
                }
            } catch (err) {
                console.error('Spotify init error:', err);
            } finally {
                if (mounted) {
                    setIsCheckingStatus(false);
                    onReady?.();
                }
            }
        };

        initSpotify();

        // Check for URL params from Spotify redirect
        const params = new URLSearchParams(window.location.search);
        const spotifyStatus = params.get('spotify');
        const details = params.get('details');

        if (spotifyStatus === 'connected') {
            setMessage({ type: 'success', text: 'Spotify connected successfully!' });
            refreshSpotifyStatus();
            window.history.replaceState(window.history.state, document.title, stripUrlParams(['spotify', 'details']));
            pollTimeouts.current.push(setTimeout(() => setMessage(null), 5000));
        } else if (spotifyStatus === 'error') {
            setMessage({ type: 'error', text: `Spotify connection failed: ${details || 'Unknown error'}` });
            window.history.replaceState(window.history.state, document.title, stripUrlParams(['spotify', 'details']));
            pollTimeouts.current.push(setTimeout(() => setMessage(null), 10000));
        }

        return () => {
            mounted = false;
            clearTimeouts();
        };
    }, [refreshSpotifyStatus, fetchSpotify, onReady]);

    // Polling effect: ONLY active when Spotify is actually connected
    useEffect(() => {
        if (!spotifyConnected || isSyncPaused) {
            if (pollInterval.current) {
                clearInterval(pollInterval.current);
                pollInterval.current = null;
            }
            return;
        }

        const poll = () => {
            if (!document.hidden) {
                fetchSpotify();
            }
        };

        // Poll immediately when becoming connected / active
        poll();
        pollInterval.current = setInterval(poll, retryInterval);

        const handleVisibilityChange = () => {
            if (document.hidden) {
                if (pollInterval.current) {
                    clearInterval(pollInterval.current);
                    pollInterval.current = null;
                }
            } else {
                poll();
                if (!pollInterval.current) {
                    pollInterval.current = setInterval(poll, retryInterval);
                }
            }
        };

        const handleFocus = () => {
            if (!document.hidden) {
                poll();
            }
        };

        let appStateListener = null;
        if (Capacitor.isNativePlatform()) {
            CapacitorApp.addListener('appStateChange', ({ isActive }) => {
                if (isActive) {
                    poll();
                }
            }).then(listener => {
                appStateListener = listener;
            }).catch(() => {});
        }

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('focus', handleFocus);

        return () => {
            if (pollInterval.current) {
                clearInterval(pollInterval.current);
                pollInterval.current = null;
            }
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('focus', handleFocus);
            if (appStateListener) {
                appStateListener.remove();
            }
        };
    }, [spotifyConnected, isSyncPaused, retryInterval, fetchSpotify]);

    // Lyrics Fetching with cache
    const lyricsCacheRef = useRef(new Map());
    useEffect(() => {
        if (!showLyrics || !spotifyData?.item) return;
        const fetchLyrics = async () => {
            const artist = spotifyData.item.artists[0]?.name || '';
            const title = spotifyData.item.name || '';
            const cacheKey = `${artist}||${title}`;

            const cached = lyricsCacheRef.current.get(cacheKey);
            if (cached) {
                setLyrics(cached.lyrics);
                setSyncedLyrics(cached.syncedLyrics);
                return;
            }

            setLyrics('Loading lyrics...');
            try {
                const res = await apiFetch(`/api/spotify/lyrics?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`);
                if (res.ok) {
                    const data = await res.json();
                    const lyrics = data.lyrics || 'Lyrics not found';
                    let syncedLyrics = null;

                    if (data.syncedLyrics) {
                        syncedLyrics = data.syncedLyrics.split('\n').map(line => {
                            const match = line.match(/\[(\d+):(\d+\.\d+)\](.*)/);
                            if (match) {
                                const ms = (parseInt(match[1], 10) * 60 + parseFloat(match[2])) * 1000;
                                return { time: ms, text: match[3].trim() };
                            }
                            return null;
                        }).filter(l => l?.text);
                    }

                    lyricsCacheRef.current.set(cacheKey, { lyrics, syncedLyrics });
                    setLyrics(lyrics);
                    setSyncedLyrics(syncedLyrics);
                } else {
                    setLyrics('Lyrics unavailable');
                }
            } catch (err) {
                console.error('Frontend lyrics fetch error:', err);
                setLyrics(`Error fetching lyrics: ${err.message}`);
            }
        };
        fetchLyrics();
    }, [spotifyData?.item?.id, showLyrics]);

    // Spotify Progress Interpolation
    useEffect(() => {
        let timer;
        if (spotifyData?.is_playing) {
            timer = setInterval(() => setSpotifyProgress(p => p + 500), 500);
        }
        return () => clearInterval(timer);
    }, [spotifyData?.is_playing, spotifyData?.item?.id]);

    const progressPercent = useMemo(() => {
        if (!spotifyData?.item?.duration_ms) return 0;
        return Math.min((spotifyProgress / spotifyData.item.duration_ms) * 100, 100);
    }, [spotifyProgress, spotifyData?.item?.duration_ms]);

    const launchSpotifyApp = async () => {
        try {
            if (isTauriDesktop) {
                try {
                    // Fallback to let the OS handle the protocol via a standard anchor click
                    const a = document.createElement('a');
                    a.href = 'spotify://';
                    a.target = '_blank';
                    a.click();
                    return;
                } catch (e) {
                    console.error("Tauri shell open failed", e);
                }
            }
            if (window.Capacitor && Capacitor.isNativePlatform()) {
                const { value: canOpen } = await AppLauncher.canOpenUrl({ url: 'spotify:' });
                if (canOpen) {
                    await AppLauncher.openUrl({ url: 'spotify:' });
                } else {
                    window.open('https://open.spotify.com', '_blank');
                }
            } else {
                window.open('https://open.spotify.com', '_blank');
            }
        } catch (_err) {
            window.open('https://open.spotify.com', '_blank');
        }
    };

    const describeSpotifyFailure = async (res) => {
        const data = await res.json().catch(() => ({}));
        const raw = data?.error;
        const detail = typeof raw === 'string' ? raw : raw?.message || data?.detail || '';
        if (res.status === 404) return 'No active Spotify device. Open Spotify, start a track, then try again.';
        if (res.status === 401) return 'Spotify is not connected. Reconnect it in Preferences.';
        if (res.status === 403) return 'Spotify refused that command. Playback control needs Premium, or this device is restricted.';
        if (res.status === 429) return 'Spotify is rate limiting playback. Try again in a moment.';
        return detail ? `Spotify: ${detail}` : `Spotify request failed (${res.status}).`;
    };

    // Playback errors used to be swallowed, so a failed control looked like the
    // player doing nothing at all.
    const showSpotifyFailure = async (res) => {
        const text = await describeSpotifyFailure(res);
        setMessage({ type: 'error', text });
        pollTimeouts.current.push(setTimeout(() => setMessage(null), 8000));
        return text;
    };

    const handleSpotifyControl = async (action, method = 'PUT', params = '') => {
        try {
            const res = await apiFetch(`/api/spotify/${action}${params}`, { method });
            if (res.ok) {
                if (action === 'play') setSpotifyData(prev => ({ ...prev, is_playing: true }));
                if (action === 'pause') setSpotifyData(prev => ({ ...prev, is_playing: false }));
                pollTimeouts.current.push(setTimeout(fetchSpotify, 300));
            } else {
                await showSpotifyFailure(res);
                if (res.status === 404) launchSpotifyApp();
            }
        } catch (err) {
            console.error(`Failed to ${action}`, err);
            setMessage({ type: 'error', text: `Could not reach Spotify to ${action}.` });
        }
    };

    const handleSpotifySearch = async (e) => {
        e.preventDefault();
        if (!spotifyQuery.trim()) return;

        setSpotifySearching(true);
        try {
            const res = await apiFetch(`/api/spotify/search?q=${encodeURIComponent(spotifyQuery)}`);
            if (res.ok) {
                const data = await res.json();
                setSpotifyResults(Array.isArray(data) ? data : []);
                if (!Array.isArray(data) || data.length === 0) {
                    setMessage({ type: 'error', text: 'No Spotify tracks matched that search.' });
                }
            } else {
                await showSpotifyFailure(res);
            }
        } catch (err) {
            console.error('Spotify search error:', err);
            setMessage({ type: 'error', text: 'Spotify search failed. Check your connection.' });
        } finally {
            setSpotifySearching(false);
        }
    };

    const playSpotifyTrack = async (uri) => {
        try {
            // Spotify play API can take a context_uri or uris array
            const res = await apiFetch('/api/spotify/play', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ uris: [uri] })
            });
            if (!res.ok) {
                await showSpotifyFailure(res);
                if (res.status === 404) launchSpotifyApp();
                return;
            }
            setSpotifyResults([]);
            setSpotifyQuery('');
            pollTimeouts.current.push(setTimeout(fetchSpotify, 300));
        } catch (err) {
            console.error('Failed to play track', err);
            setMessage({ type: 'error', text: 'Could not start that track.' });
        }
    };
    
    const handleSpotifyDisconnect = async () => {
        if (!(await nativeConfirm('Disconnect Spotify account?'))) return;
        try {
            const res = await apiFetch('/api/spotify/disconnect', { method: 'DELETE' });
            if (res.ok) {
                setSpotifyConnected(false);
                setSpotifyData(null);
                setPlaylists([]);
                setCachedSpotifyStatus(false);
                notifySpotifyStatusChanged(false);
                setMessage({ type: 'success', text: 'Spotify disconnected' });
                pollTimeouts.current.push(setTimeout(() => setMessage(null), 3000));
            }
        } catch (err) {
            console.error('Failed to disconnect Spotify', err);
        }
    };

    const renderSpotify = () => {
        const messageBanner = message ? (
            <div style={{
                fontSize: '0.7rem',
                padding: '0.4rem',
                borderRadius: '0.4rem',
                backgroundColor: message.type === 'success' ? 'rgba(var(--accent-rgb), 0.1)' : 'rgba(220, 38, 38, 0.1)',
                color: message.type === 'success' ? 'var(--accent-color)' : '#ef4444',
                border: `1px solid ${message.type === 'success' ? 'var(--accent-color)' : 'rgba(220, 38, 38, 0.2)'}`,
                opacity: 0.9,
                marginBottom: '1rem'
            }}>
                {message.text}
            </div>
        ) : null;

        if (isCheckingStatus || (spotifyLoading && !spotifyData)) {
            return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', padding: '0.25rem 0' }}>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <SkeletonBox width="100%" height="32px" borderRadius="0.5rem" />
                        <SkeletonBox width="32px" height="32px" borderRadius="0.5rem" />
                    </div>
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                        <SkeletonBox width="48px" height="48px" borderRadius="0.4rem" />
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.45rem', minWidth: 0 }}>
                            <SkeletonBox width="65%" height="15px" />
                            <SkeletonBox width="40%" height="12px" />
                        </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem' }}>
                            <SkeletonCircle size={24} />
                            <SkeletonCircle size={32} />
                            <SkeletonCircle size={24} />
                        </div>
                        <SkeletonBox width="100%" height="4px" borderRadius="2px" />
                    </div>
                </div>
            );
        }

        if (!spotifyConnected) {
            return (
                <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                    <Music size={24} style={{ color: 'var(--accent-color)', marginBottom: '0.5rem' }} />
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.6rem' }}>Connect Spotify for live sync.</p>
                    <p style={{
                        fontSize: '0.7rem',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.5,
                        marginBottom: '1rem',
                        maxWidth: '22rem',
                        marginInline: 'auto',
                    }}>
                        {spotifyCredentialSource === 'personal'
                            ? 'Using your personal Spotify app credentials. Connect again to authorize this Spotify account.'
                            : 'The shared Spotify integration can be capped by Spotify development-mode limits. If you are building from source, you can plug in your own Spotify app credentials in Settings.'}
                    </p>
                    {spotifyStatusError && (
                        <div style={{
                            fontSize: '0.7rem',
                            padding: '0.4rem',
                            borderRadius: '0.4rem',
                            marginBottom: '1rem',
                            backgroundColor: 'color-mix(in srgb, var(--danger-color) 10%, transparent)',
                            color: 'var(--danger-color)',
                            border: '1px solid color-mix(in srgb, var(--danger-color) 20%, transparent)'
                        }}>
                            {spotifyStatusError}
                        </div>
                    )}
                    {messageBanner}
                    <button
                        onClick={() => {
                            apiFetch('/api/spotify/auth')
                                .then(r => r.json())
                                .then(d => {
                                    if (d.url) window.location.href = d.url;
                                });
                        }}
                        style={{ background: 'var(--btn-primary-bg)', color: 'var(--btn-primary-text)', padding: '0.4rem 1rem', borderRadius: '1rem', fontSize: '0.75rem', fontWeight: 'bold' }}
                    >
                        Connect
                    </button>
                </div>
            );
        }

        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {messageBanner}
                {/* Spotify Search Bar */}
                <form onSubmit={handleSpotifySearch} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
                    <div style={{ display: 'flex', gap: '0.25rem', alignItems: 'center' }}>
                        <select 
                            value={selectedPlaylist} 
                            onChange={async (e) => {
                                const value = e.target.value;
                                setSelectedPlaylist(value);
                                if (!value) return;
                                const res = await apiFetch('/api/spotify/play', {
                                    method: 'PUT',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ context_uri: value })
                                });
                                if (!res.ok) {
                                    await showSpotifyFailure(res);
                                    if (res.status === 404) launchSpotifyApp();
                                    return;
                                }
                                pollTimeouts.current.push(setTimeout(fetchSpotify, 1000));
                            }}
                            style={{ background: 'var(--bg-secondary)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.4rem', fontSize: '0.75rem', minWidth: '80px', maxWidth: '120px', textOverflow: 'ellipsis' }}
                        >
                            <option value="">{playlists.length > 0 ? `Playlists (${playlists.length})` : 'None found'}</option>
                            {playlists.map(p => <option key={p.id} value={p.uri}>{p.name}</option>)}
                        </select>
                        <button 
                            type="button"
                            onClick={() => {
                                console.log('Manual refresh triggered');
                                apiFetch('/api/spotify/playlists')
                                    .then(async r => { 
                                        if (r.ok) {
                                            const data = await r.json();
                                            setPlaylists(data);
                                            setMessage({ type: 'success', text: `Found ${data.length} playlist${data.length === 1 ? '' : 's'}.` });
                                            pollTimeouts.current.push(setTimeout(() => setMessage(null), 4000));
                                        } else {
                                            const err = await r.json().catch(() => ({ error: 'Unknown Error' }));
                                            setMessage({ type: 'error', text: `${err.error || 'Could not fetch playlists.'}${err.detail ? ` (${err.detail})` : ''}` });
                                            pollTimeouts.current.push(setTimeout(() => setMessage(null), 8000));
                                        }
                                    });
                            }}
                            title="Refresh Playlists"
                            style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', padding: '2px', cursor: 'pointer' }}
                        >
                            <Music size={12} />
                        </button>
                    </div>
                    <input
                        type="text"
                        placeholder="Search Spotify..."
                        value={spotifyQuery}
                        onChange={(e) => setSpotifyQuery(e.target.value)}
                        style={{ flex: 1, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.4rem 0.75rem', color: 'var(--text-primary)', fontSize: '0.8rem', minWidth: 0 }}
                    />
                    <button type="submit" disabled={spotifySearching} style={{ background: 'var(--btn-primary-bg)', color: 'var(--btn-primary-text)', borderRadius: '0.5rem', width: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <Search size={16} />
                    </button>
                </form>

                {/* Search Results Overlay */}
                {spotifyResults.length > 0 && !spotifySearching && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '200px', overflowY: 'auto', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.5rem', position: 'absolute', top: '100px', left: '0.5rem', right: '0.5rem', zIndex: 10, boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                            <span style={{ fontSize: '0.65rem', fontWeight: 'bold', color: 'var(--text-secondary)' }}>Search Results</span>
                            <button onClick={() => setSpotifyResults([])} style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Close</button>
                        </div>
                        {spotifyResults.map(track => (
                            <button
                                key={track.id}
                                onClick={() => playSpotifyTrack(track.uri)}
                                style={{
                                    display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '0.4rem',
                                    borderRadius: '0.4rem', background: 'rgba(255,255,255,0.03)', border: '1px solid transparent',
                                    textAlign: 'left', cursor: 'pointer', transition: 'background-color 0.2s ease, border-color 0.2s ease'
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.borderColor = 'rgba(29,185,84,0.3)'}
                                onMouseLeave={(e) => e.currentTarget.style.borderColor = 'transparent'}
                            >
                                <img src={track.albumArt} loading="lazy" style={{ width: '40px', height: '40px', borderRadius: '2px', objectFit: 'cover' }} alt="" />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <p style={{ margin: 0, fontSize: '0.75rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-primary)' }}>{track.name}</p>
                                    <p style={{ margin: 0, fontSize: '0.65rem', color: 'var(--text-secondary)' }}>{track.artist}</p>
                                </div>
                            </button>
                        ))}
                    </div>
                )}

                {/* Now Playing or Paused */}
                {(!spotifyData?.item) ? (
                    <div className="spotify-stopped-row" style={{ display: 'flex', alignItems: 'center', padding: '0.5rem' }}>
                        <div style={{ background: 'rgba(255,255,255,0.05)', padding: '0.75rem', borderRadius: '0.5rem' }}>
                            <Music size={20} style={{ color: 'var(--text-secondary)' }} />
                        </div>
                        <div className="spotify-stopped-copy" style={{ minWidth: 0 }}>
                            <h4 style={{ margin: 0, fontSize: '0.85rem' }}>Spotify Stopped</h4>
                            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Search for a track above</p>
                        </div>
                        <div className="spotify-stopped-action-wrap" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <a 
                                href="spotify://"
                                onClick={(_e) => {
                                    setTimeout(() => {
                                        window.open("https://open.spotify.com", "_blank");
                                    }, 500);
                                }} 
                                style={{ 
                                    background: 'transparent', color: '#1DB954', border: '1px solid rgba(29, 185, 84, 0.3)', 
                                    padding: '0.4rem 0.8rem', borderRadius: '1rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', transition: 'background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease', fontSize: '0.75rem', fontWeight: 'bold', textDecoration: 'none'
                                }} 
                                onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(29, 185, 84, 0.1)'}
                                onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                                title="Open Spotify App"
                            >
                                <Music size={16} /> Open Spotify
                            </a>
                        </div>
                    </div>
                ) : (
                    <div style={{ position: 'relative' }}>
                        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', marginBottom: '1rem' }}>
                            <img src={spotifyData.item.album.images[0]?.url} loading="lazy" style={{ width: '48px', height: '48px', borderRadius: '0.25rem' }} alt="" />
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <h4 style={{ margin: 0, fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{spotifyData.item.name}</h4>
                                <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {spotifyData.item.artists.map(a => a.name).join(', ')}
                                </p>
                            </div>
                            <button 
                                onClick={() => setShowLyrics(!showLyrics)}
                                style={{ background: showLyrics ? 'var(--accent-color)' : 'rgba(255,255,255,0.1)', color: showLyrics ? 'white' : 'var(--text-secondary)', border: 'none', padding: '0.25rem 0.5rem', borderRadius: '0.25rem', fontSize: '0.65rem', cursor: 'pointer', transition: '0.2s' }}
                            >
                                Lyrics
                            </button>
                        </div>

                        {showLyrics && (
                            <div 
                                ref={lyricsContainerRef}
                                style={{ background: 'rgba(0,0,0,0.5)', padding: '0.75rem', borderRadius: '0.5rem', maxHeight: '180px', overflowY: 'auto', marginBottom: '0.75rem', fontSize: '0.85rem', color: 'white', whiteSpace: 'pre-wrap', border: '1px solid rgba(255,255,255,0.1)', scrollBehavior: 'smooth' }}
                            >
                                {syncedLyrics ? (
                                    syncedLyrics.map((line, i) => (
                                        <div 
                                            key={i} 
                                            id={`lyric-${i}`}
                                            style={{ 
                                                padding: '0.25rem 0', 
                                                transition: 'opacity 0.3s ease, transform 0.3s ease',
                                                opacity: i === currentLyricIndex ? 1 : 0.4,
                                                transform: i === currentLyricIndex ? 'scale(1.05)' : 'scale(1)',
                                                fontWeight: i === currentLyricIndex ? 'bold' : 'normal',
                                                color: i === currentLyricIndex ? 'var(--accent-color)' : 'inherit',
                                                textAlign: 'center'
                                            }}
                                        >
                                            {line.text}
                                        </div>
                                    ))
                                ) : (
                                    <div style={{ textAlign: 'center' }}>
                                        {lyrics}
                                        {lyrics.includes('Lyrics not found') && (
                                            <div style={{ marginTop: '0.5rem' }}>
                                                <a 
                                                    href={`https://www.google.com/search?q=${encodeURIComponent(`${spotifyData.item.artists[0]?.name} ${spotifyData.item.name} lyrics`)}`} 
                                                    target="_blank" 
                                                    rel="noopener noreferrer"
                                                    style={{ color: 'var(--accent-color)', textDecoration: 'underline' }}
                                                >
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                                                        <Search size={12} /> Search on Google
                                                    </span>
                                                </a>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {isSyncPaused && (
                            <p style={{ margin: '0 0 0.5rem 0', fontSize: '0.65rem', color: isRateLimited ? '#ff4d4d' : 'var(--text-secondary)', textAlign: 'center', fontWeight: 'bold' }}>
                                {isRateLimited ? 'Sync paused (rate limit)' : 'Sync paused'}
                            </p>
                        )}

                        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '0.75rem' }}>
                            {/* Left Wing (Stabilizer) */}
                            <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-start' }}>
                                {/* Placeholder or mini status */}
                                <div style={{ width: '16px', height: '16px', borderRadius: '50%', background: isSyncPaused ? (isRateLimited ? '#ff4d4d' : 'var(--text-secondary)') : 'var(--success-color)', opacity: 0.3 }} />
                            </div>

                            {/* Center Controls (The Hero) */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
                                <button onClick={() => handleSpotifyControl('previous', 'POST')} style={{ color: 'var(--text-secondary)' }}><SkipBack size={16} /></button>
                                <button 
                                    onClick={() => handleSpotifyControl(spotifyData.is_playing ? 'pause' : 'play')} 
                                    style={{ background: 'var(--text-primary)', color: 'var(--bg-card)', borderRadius: '50%', padding: '0.4rem', display: 'flex' }}
                                >
                                    {spotifyData.is_playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                                </button>
                                <button onClick={() => handleSpotifyControl('next', 'POST')} style={{ color: 'var(--text-secondary)' }}><SkipForward size={16} /></button>
                            </div>

                            <div style={{ flex: 1 }} />
                        </div>

                        <div style={{ height: '3px', background: 'rgba(255,255,255,0.1)', borderRadius: '2px' }}>
                            <div style={{ width: `${progressPercent}%`, height: '100%', background: 'var(--accent-color)', borderRadius: '2px', transition: 'width 0.1s linear' }} />
                        </div>
                    </div>
                )}

                {/* Always show disconnect if connected */}
                <div style={{ marginTop: '0.5rem', textAlign: 'right' }}>
                    <button 
                        onClick={handleSpotifyDisconnect}
                        style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', padding: '0.25rem 0.5rem', borderRadius: '0.25rem', fontSize: '0.65rem', cursor: 'pointer', transition: '0.2s' }}
                        onMouseEnter={(e) => e.currentTarget.style.borderColor = 'var(--danger-color)'}
                        onMouseLeave={(e) => e.currentTarget.style.borderColor = 'var(--border-color)'}
                    >
                        Disconnect Spotify
                    </button>
                </div>
            </div>
        );
    };

    const renderYouTube = () => {
        return (
            <YouTubePanel
                backgroundPlayback={youtubeBackgroundPlayback}
                onBackgroundPlaybackChange={setYoutubeBackgroundPlayback}
            />
        );
    };

    return (
        <div className="media-hub-card" style={{
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius)',
            border: '1px solid var(--border-color)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            textAlign: 'center',
            width: '100%',
            boxSizing: 'border-box',
            position: 'relative'
        }}>
            <div
                role="button"
                tabIndex={0}
                onClick={() => setIsExpanded(prev => !prev)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setIsExpanded(prev => !prev);
                    }
                }}
                style={{
                    width: '100%',
                    padding: '0.75rem 1rem',
                    background: 'var(--bg-secondary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    cursor: 'pointer',
                    border: 'none',
                    borderBottom: isExpanded ? '1px solid var(--border-color)' : 'none',
                    font: 'inherit',
                    color: 'inherit',
                    textAlign: 'inherit'
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    {canShowSpotify && !canShowYoutube ? (
                        <Music size={16} style={{ color: 'var(--accent-color)' }} />
                    ) : !canShowSpotify && canShowYoutube ? (
                        <Video size={16} style={{ color: 'var(--accent-color)' }} />
                    ) : activeTab === 'youtube' ? (
                        <Video size={16} style={{ color: 'var(--accent-color)' }} />
                    ) : (
                        <Music size={16} style={{ color: 'var(--accent-color)' }} />
                    )}
                    <h3 style={{ fontSize: '0.85rem', margin: 0, fontWeight: 'bold' }}>
                        {canShowSpotify && !canShowYoutube
                            ? 'Spotify Player'
                            : !canShowSpotify && canShowYoutube
                                ? 'YouTube Player'
                                : 'Media Hub'}
                    </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <span style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', opacity: 0.7 }}>
                        {activeTab === 'spotify'
                            ? (spotifyData?.item ? (spotifyData.is_playing ? 'Playing' : 'Paused') : (spotifyConnected ? 'Connected' : 'Disconnected'))
                            : 'YouTube'}
                    </span>
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </div>
            </div>

            {isExpanded && (
                <div style={{ padding: 'var(--card-padding)', display: 'flex', flexDirection: 'column', gap: '1rem', position: 'relative', zIndex: 1 }}>
                    {/* Tabs (only shown if both players are enabled and Spotify is connected) */}
                    {canShowSpotify && canShowYoutube && (
                        <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
                            <button
                                type="button"
                                onClick={() => setActiveTab('spotify')}
                                style={{
                                    flex: 1, fontSize: '0.75rem', padding: '0.4rem', borderRadius: '0.25rem',
                                    background: activeTab === 'spotify' ? 'rgba(var(--accent-rgb), 0.1)' : 'transparent',
                                    color: activeTab === 'spotify' ? 'var(--accent-color)' : 'var(--text-secondary)',
                                    fontWeight: activeTab === 'spotify' ? 'bold' : 'normal',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem'
                                }}
                            >
                                <Music size={14} /> Spotify
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('youtube')}
                                style={{
                                    flex: 1, fontSize: '0.75rem', padding: '0.4rem', borderRadius: '0.25rem',
                                    background: activeTab === 'youtube' ? 'rgba(var(--accent-rgb), 0.1)' : 'transparent',
                                    color: activeTab === 'youtube' ? 'var(--accent-color)' : 'var(--text-secondary)',
                                    fontWeight: activeTab === 'youtube' ? 'bold' : 'normal',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem'
                                }}
                            >
                                <Video size={14} /> YouTube
                            </button>
                        </div>
                    )}

                    {/* Content */}
                    <div style={{ minHeight: '100px', position: 'relative', zIndex: 1 }}>
                        {canShowSpotify && (
                            <div style={{ display: activeTab === 'spotify' ? 'block' : 'none' }}>
                                {renderSpotify()}
                            </div>
                        )}
                        {canShowYoutube && (activeTab === 'youtube' || youtubeBackgroundPlayback) && (
                            <div style={{ display: activeTab === 'youtube' ? 'block' : 'none' }}>
                                {renderYouTube()}
                            </div>
                        )}
                    </div>
                </div>
            )}

        </div>
    );
};

export default React.memo(MediaHub);
