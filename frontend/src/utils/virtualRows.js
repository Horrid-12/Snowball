// Visible slice for fixed-height virtual lists.
export const getVirtualRows = ({
    scrollOffset = 0,
    viewportSize = 0,
    itemCount = 0,
    itemSize = 1,
    overscan = 6
} = {}) => {
    const count = Math.max(0, Math.floor(itemCount));
    const size = Number.isFinite(itemSize) && itemSize > 0 ? itemSize : 1;
    if (!count) return { start: 0, end: 0, offsetTop: 0, offsetBottom: 0 };

    const visibleStart = Math.min(count, Math.max(0, Math.floor(Math.max(0, scrollOffset) / size)));
    const visibleEnd = Math.min(count, Math.ceil((Math.max(0, scrollOffset) + Math.max(0, viewportSize)) / size));
    const extra = Math.max(0, Math.floor(overscan));
    const start = Math.max(0, visibleStart - extra);
    const end = Math.min(count, visibleEnd + extra);

    return {
        start,
        end,
        offsetTop: start * size,
        offsetBottom: (count - end) * size
    };
};
