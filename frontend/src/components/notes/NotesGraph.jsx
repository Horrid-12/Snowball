import { Network, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildGraph, compareText, getNoteTitle } from '../../utils/noteMeta.js';

const VIEW_WIDTH = 860;
const VIEW_HEIGHT = 620;

const layoutGraph = (graph, focusId, width = VIEW_WIDTH, height = VIEW_HEIGHT) => {
    const nodes = [...graph.nodes];
    const positions = new Map();
    const centerX = width / 2;
    const centerY = height / 2;
    const maxRadiusX = Math.max(0, width / 2 - 60);
    const maxRadiusY = Math.max(0, height / 2 - 50);

    if (focusId && nodes.some((node) => node.id === String(focusId))) {
        const focus = nodes.find((node) => node.id === String(focusId));
        const others = nodes.filter((node) => node !== focus).sort((a, b) => b.degree - a.degree);
        positions.set(focus.id, { x: centerX, y: centerY });
        const baseRadius = 90 + others.length * 12;
        const radiusX = Math.min(maxRadiusX, 220, baseRadius);
        const radiusY = Math.min(maxRadiusY, 220, baseRadius);
        others.forEach((node, index) => {
            const angle = (index / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2;
            positions.set(node.id, {
                x: centerX + Math.cos(angle) * radiusX,
                y: centerY + Math.sin(angle) * radiusY
            });
        });
        return positions;
    }

    const sorted = nodes.sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title));
    const baseRadius = Math.min(260, 110 + sorted.length * 7);
    const radiusX = Math.min(maxRadiusX, baseRadius);
    const radiusY = Math.min(maxRadiusY, Math.max(baseRadius, height * 0.36));
    sorted.forEach((node, index) => {
        const angle = (index / Math.max(1, sorted.length)) * Math.PI * 2 - Math.PI / 2;
        // Higher-degree notes sit closer to the centre.
        const distance = 1 - Math.min(0.45, node.degree * 0.06);
        positions.set(node.id, {
            x: centerX + Math.cos(angle) * radiusX * distance,
            y: centerY + Math.sin(angle) * radiusY * distance
        });
    });
    return positions;
};

const graphTransform = (offset, scale, width, height) =>
    `translate(${offset.x} ${offset.y}) translate(${width / 2} ${height / 2}) scale(${scale}) translate(${-width / 2} ${-height / 2})`;

const NotesGraph = ({ notes, focusNote, onOpen, onClose }) => {
    const [mode, setMode] = useState(focusNote ? 'local' : 'global');
    const [search, setSearch] = useState('');
    const [showIsolated, setShowIsolated] = useState(true);
    const [scale, setScale] = useState(1);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [viewport, setViewport] = useState({ width: VIEW_WIDTH, height: VIEW_HEIGHT });
    const dragRef = useRef(null);
    const graphGroupRef = useRef(null);
    const canvasRef = useRef(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || typeof ResizeObserver === 'undefined') return;

        const updateViewport = () => {
            const rect = canvas.getBoundingClientRect();
            const width = Math.max(1, Math.round(rect.width));
            const height = Math.max(1, Math.round(rect.height));
            setViewport((current) =>
                current.width === width && current.height === height ? current : { width, height }
            );
        };

        const observer = new ResizeObserver(updateViewport);
        observer.observe(canvas);
        updateViewport();
        return () => observer.disconnect();
    }, []);

    const graph = useMemo(
        () => buildGraph(notes, { focusId: mode === 'local' ? focusNote?.id : null }),
        [notes, mode, focusNote?.id]
    );

    const filtered = useMemo(() => {
        if (showIsolated) return graph;
        const connected = new Set();
        graph.edges.forEach((edge) => {
            connected.add(edge.source);
            connected.add(edge.target);
        });
        return {
            nodes: graph.nodes.filter((node) => connected.has(node.id)),
            edges: graph.edges
        };
    }, [graph, showIsolated]);

    const positions = useMemo(
        () => layoutGraph(filtered, mode === 'local' ? focusNote?.id : null, viewport.width, viewport.height),
        [filtered, mode, focusNote?.id, viewport.width, viewport.height]
    );
    const needle = compareText(search);

    const edgeLines = useMemo(
        () =>
            filtered.edges
                .map((edge) => ({
                    edge,
                    from: positions.get(edge.source),
                    to: positions.get(edge.target)
                }))
                .filter((entry) => entry.from && entry.to),
        [filtered.edges, positions]
    );

    const graphElements = useMemo(
        () => (
            <>
                {edgeLines.map(({ edge, from, to }) => (
                    <line
                        key={`${edge.source}-${edge.target}`}
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        className="nb-graph-edge"
                    />
                ))}
                {filtered.nodes.map((node) => {
                    const point = positions.get(node.id);
                    if (!point) return null;
                    const isFocus = String(focusNote?.id) === node.id;
                    const dimmed = needle && !compareText(node.title).includes(needle);
                    const radius = 7 + Math.min(9, node.degree * 2);
                    return (
                        // biome-ignore lint/a11y/useSemanticElements: SVG graph nodes cannot be <button> elements.
                        <g
                            key={node.id}
                            data-node
                            transform={`translate(${point.x} ${point.y})`}
                            className={`nb-graph-node${isFocus ? ' focus' : ''}${dimmed ? ' dimmed' : ''}`}
                            onClick={() => onOpen(node.id)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    onOpen(node.id);
                                }
                            }}
                        >
                            <circle r={radius} />
                            <text y={radius + 14}>
                                {node.title.length > 26 ? `${node.title.slice(0, 25)}…` : node.title}
                            </text>
                        </g>
                    );
                })}
            </>
        ),
        [edgeLines, filtered.nodes, focusNote?.id, needle, onOpen, positions]
    );

    return (
        <div className="nb-graph-overlay" role="dialog" aria-modal="true" aria-label="Knowledge graph">
            <div className="nb-graph-panel">
                <header>
                    <div className="nb-graph-title">
                        <Network size={18} />
                        <strong>Knowledge graph</strong>
                        <span>
                            {filtered.nodes.length} notes · {filtered.edges.length} links
                        </span>
                    </div>
                    <div className="nb-graph-controls">
                        <button
                            type="button"
                            className={mode === 'local' ? 'active' : ''}
                            onClick={() => setMode('local')}
                            disabled={!focusNote}
                        >
                            Local
                        </button>
                        <button
                            type="button"
                            className={mode === 'global' ? 'active' : ''}
                            onClick={() => setMode('global')}
                        >
                            Global
                        </button>
                        <label className="nb-graph-toggle">
                            <input
                                type="checkbox"
                                checked={showIsolated}
                                onChange={(event) => setShowIsolated(event.target.checked)}
                            />
                            Isolated
                        </label>
                        <input
                            type="search"
                            placeholder="Filter notes"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            aria-label="Filter graph notes"
                        />
                        <button type="button" className="nb-icon-btn" onClick={onClose} aria-label="Close graph">
                            <X size={18} />
                        </button>
                    </div>
                </header>

                <div
                    ref={canvasRef}
                    className="nb-graph-canvas"
                    onWheel={(event) => {
                        setScale((current) => Math.min(2.5, Math.max(0.45, current - event.deltaY * 0.001)));
                    }}
                    onPointerDown={(event) => {
                        if (event.target.closest('[data-node]')) return;
                        dragRef.current = {
                            x: event.clientX,
                            y: event.clientY,
                            ox: offset.x,
                            oy: offset.y,
                            next: offset
                        };
                        event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                        if (!dragRef.current) return;
                        const next = {
                            x: dragRef.current.ox + event.clientX - dragRef.current.x,
                            y: dragRef.current.oy + event.clientY - dragRef.current.y
                        };
                        dragRef.current.next = next;
                        graphGroupRef.current?.setAttribute(
                            'transform',
                            graphTransform(next, scale, viewport.width, viewport.height)
                        );
                    }}
                    onPointerUp={() => {
                        if (!dragRef.current) return;
                        setOffset(dragRef.current.next);
                        dragRef.current = null;
                    }}
                    onPointerCancel={() => {
                        if (!dragRef.current) return;
                        setOffset(dragRef.current.next);
                        dragRef.current = null;
                    }}
                >
                    <svg
                        viewBox={`0 0 ${viewport.width} ${viewport.height}`}
                        role="img"
                        aria-label="Notes and their internal links"
                    >
                        <g
                            ref={graphGroupRef}
                            transform={graphTransform(offset, scale, viewport.width, viewport.height)}
                        >
                            {graphElements}
                        </g>
                    </svg>
                    {filtered.nodes.length === 0 && <p className="nb-graph-empty">No notes to graph yet.</p>}
                </div>

                <footer>
                    <span>Click a node to open it · scroll to zoom · drag to pan</span>
                    {mode === 'local' && focusNote && <span>Focused on {getNoteTitle(focusNote)}</span>}
                </footer>
            </div>
        </div>
    );
};

export default NotesGraph;
