import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildSupabaseAuthorizationUrl,
    createOAuthState,
    createPkce,
    extractGoogleIdTokenIdentity,
    extractProviderIdentity,
    hashOAuthState,
    normalizeProvider,
    normalizeUsernameBase,
    providerPlaceholderEmail
} from '../backend/utils/oauthProviders.js';

test('OAuth state is random, opaque, and stored by one-way hash', () => {
    const first = createOAuthState();
    const second = createOAuthState();
    assert.notEqual(first, second);
    assert.match(first, /^[A-Za-z0-9_-]{40,}$/);
    assert.notEqual(hashOAuthState(first), first);
    assert.equal(hashOAuthState(first), hashOAuthState(first));
});

test('PKCE challenge matches S256 verifier encoding', () => {
    const { verifier, challenge } = createPkce();
    assert.match(verifier, /^[A-Za-z0-9_-]+$/);
    assert.match(challenge, /^[A-Za-z0-9_-]+$/);
    assert.notEqual(challenge, verifier);
});

test('Supabase Auth authorization keeps provider scopes narrow and callback fixed', () => {
    const common = {
        supabaseUrl: 'https://project.supabase.co',
        redirectUri: 'https://api.example.test/api/auth/providers/google/callback',
        state: 'opaque-state',
        challenge: 'pkce-challenge'
    };
    const google = new URL(buildSupabaseAuthorizationUrl({ provider: 'google', ...common }));
    assert.equal(google.origin, common.supabaseUrl);
    assert.equal(google.pathname, '/auth/v1/authorize');
    assert.equal(google.searchParams.get('provider'), 'google');
    assert.equal(google.searchParams.get('redirect_to'), `${common.redirectUri}?state=${common.state}`);
    assert.equal(google.searchParams.get('scopes'), 'openid email profile');
    assert.equal(google.searchParams.get('code_challenge_method'), 's256');

    const github = new URL(
        buildSupabaseAuthorizationUrl({
            ...common,
            provider: 'github',
            redirectUri: 'https://api.example.test/api/auth/providers/github/callback'
        })
    );
    assert.equal(github.searchParams.get('scopes'), 'read:user user:email');
    assert.equal(github.searchParams.has('repo'), false);
});

test('Supabase provider identities preserve stable ids and verified profile data', () => {
    assert.deepEqual(
        extractProviderIdentity(
            {
                email: 'person@example.com',
                email_confirmed_at: '2026-01-01T00:00:00Z',
                identities: [
                    {
                        id: '123456',
                        provider: 'github',
                        identity_data: {
                            email: 'person@example.com',
                            user_name: 'snowball-user',
                            avatar_url: 'https://img.example/avatar'
                        }
                    }
                ]
            },
            'github'
        ),
        {
            provider: 'github',
            providerUserId: '123456',
            providerEmail: 'person@example.com',
            email: 'person@example.com',
            providerUsername: 'snowball-user',
            providerAvatarUrl: 'https://img.example/avatar'
        }
    );
});

test('private or unverified GitHub email does not become the Snowball account email', () => {
    const identity = extractProviderIdentity(
        {
            email: 'private@example.com',
            identities: [{ id: '987', provider: 'github', identity_data: { user_name: 'private-user' } }]
        },
        'github'
    );
    assert.equal(identity.providerEmail, 'private@example.com');
    assert.equal(identity.email, null);

    const unverified = extractProviderIdentity(
        {
            email: 'unverified@example.com',
            identities: [{ id: '988', provider: 'github', identity_data: { email: 'unverified@example.com' } }]
        },
        'github'
    );
    assert.equal(unverified.email, null);
});

test('Google sign-in requires a verified email from Supabase Auth', () => {
    assert.throws(
        () =>
            extractProviderIdentity(
                {
                    email: 'person@example.com',
                    identities: [{ id: 'google-sub', provider: 'google', identity_data: { email_verified: false } }]
                },
                'google'
            ),
        /verified email/
    );
});

test('provider ids, usernames, and fallback email are normalized', () => {
    assert.equal(normalizeProvider(' GitHub '), 'github');
    assert.equal(normalizeProvider('calendar'), null);
    assert.equal(normalizeUsernameBase(' Name With spaces! '), 'name_with_spaces');
    assert.equal(normalizeUsernameBase(''), 'snowball');
    assert.equal(providerPlaceholderEmail('github', 123), 'github_123@snowball.local');
});

test('native Google ID token payload maps to the existing identity shape', () => {
    assert.deepEqual(
        extractGoogleIdTokenIdentity(
            {
                sub: 'google-subject',
                email: ' Person@Example.COM ',
                email_verified: true,
                name: 'Person Example',
                picture: 'https://img.example/person',
                nonce: 'nonce-123'
            },
            'nonce-123'
        ),
        {
            provider: 'google',
            providerUserId: 'google-subject',
            providerEmail: 'person@example.com',
            email: 'person@example.com',
            providerUsername: 'Person Example',
            providerAvatarUrl: 'https://img.example/person'
        }
    );

    assert.equal(
        extractGoogleIdTokenIdentity(
            { sub: 'google-subject', email: 'person@example.com', email_verified: 'true' },
            null
        ).providerUsername,
        'person'
    );
});

test('native Google ID token rejects nonce mismatch and unverified email', () => {
    const payload = {
        sub: 'google-subject',
        email: 'person@example.com',
        email_verified: true,
        nonce: 'expected-nonce'
    };
    assert.throws(() => extractGoogleIdTokenIdentity(payload, 'wrong-nonce'), /nonce does not match/);
    assert.throws(
        () => extractGoogleIdTokenIdentity({ ...payload, email_verified: false }, 'expected-nonce'),
        /verified email/
    );
    assert.throws(
        () => extractGoogleIdTokenIdentity({ ...payload, sub: '' }, 'expected-nonce'),
        /stable subject/
    );
});
