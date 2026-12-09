const handlers = new Map();
let nextHandlerId = 0;

export const registerBackHandler = (handler, priority = 0) => {
    const id = ++nextHandlerId;
    handlers.set(id, { handler, priority });
    return () => {
        handlers.delete(id);
    };
};

export const dispatchBackHandlers = (minimumPriority = Number.NEGATIVE_INFINITY) => {
    const orderedHandlers = [...handlers.entries()]
        .filter(([, entry]) => entry.priority >= minimumPriority)
        .sort(([leftId, left], [rightId, right]) => right.priority - left.priority || rightId - leftId);

    for (const [, { handler }] of orderedHandlers) {
        if (handler() === true) return true;
    }

    return false;
};
