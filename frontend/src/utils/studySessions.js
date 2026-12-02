const isUuid = (value) => (
    typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
);

const timestamp = (value) => new Date(value).getTime();

/**
 * Collapse copies of one completed timer session.
 *
 * Older clients can retain a local client id while the server returns a UUID;
 * timestamps can also be serialized as either `Z` or `+00:00`. Both forms are
 * one session, not two rows in the history editor.
 */
export const mergeStudySessions = (localSessions = [], remoteSessions = []) => {
    const byStart = new Map();

    [...localSessions, ...remoteSessions].forEach((session) => {
        const startedAt = timestamp(session?.startedAt);
        const endedAt = timestamp(session?.endedAt);
        if (!session?.id || !session?.subject || !Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return;

        const existing = byStart.get(startedAt);
        const shouldReplace = !existing
            || endedAt > timestamp(existing.endedAt)
            || (endedAt === timestamp(existing.endedAt) && isUuid(session.id) && !isUuid(existing.id));

        if (shouldReplace) {
            byStart.set(startedAt, {
                ...session,
                startedAt: new Date(startedAt).toISOString(),
                endedAt: new Date(endedAt).toISOString()
            });
        }
    });

    return [...byStart.values()]
        .sort((a, b) => timestamp(a.startedAt) - timestamp(b.startedAt))
        .slice(-500);
};
