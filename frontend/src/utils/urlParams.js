export const stripUrlParams = (names) => {
    const params = new URLSearchParams(window.location.search);
    for (const name of names) params.delete(name);
    const query = params.toString();
    return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
};
