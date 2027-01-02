import {
    AnnotationLayer,
    GlobalWorkerOptions,
    TextLayer,
    getDocument
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
    BookOpen,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Download,
    FileText,
    Image as ImageIcon,
    Maximize,
    Minimize,
    Minus,
    PanelLeft,
    Plus,
    Printer,
    RotateCw,
    Search,
    X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { registerBackHandler } from '../../utils/backNavigation.js';
import {
    PDF_READING_MODES,
    PDF_ZOOM_PRESETS,
    clampPdfScale,
    computePdfFitScale,
    getPdfReadingMode,
    persistPdfReadingMode,
    readStoredPdfReadingMode
} from '../../utils/pdfViewer.js';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PAGE_GAP = 14;
const PAGE_PADDING = 16;

function resolveDestinationPage(pdf, destination) {
    return (async () => {
        if (!pdf) return 1;
        let explicit = destination;
        if (typeof destination === 'string') {
            try {
                explicit = await pdf.getDestination(destination);
            } catch {
                return 1;
            }
        }
        if (!Array.isArray(explicit) || explicit.length === 0) return 1;
        const first = explicit[0];
        if (typeof first === 'number') {
            return Math.min(pdf.numPages, Math.max(1, first + 1));
        }
        if (first && typeof first === 'object') {
            try {
                const index = await pdf.getPageIndex(first);
                return Math.min(pdf.numPages, Math.max(1, index + 1));
            } catch {
                return 1;
            }
        }
        return 1;
    })();
}

function PdfPage({
    pdfDoc,
    pageNumber,
    width,
    height,
    scale,
    rotation,
    filter,
    rootRef,
    linkService,
    onElement,
    onDimensions
}) {
    const wrapperRef = useRef(null);
    const canvasRef = useRef(null);
    const textLayerRef = useRef(null);
    const annotationLayerRef = useRef(null);
    const [shouldRender, setShouldRender] = useState(false);
    const [pageError, setPageError] = useState('');

    const setWrapperRef = useCallback(
        (node) => {
            wrapperRef.current = node;
            onElement(pageNumber, node);
        },
        [onElement, pageNumber]
    );

    useEffect(() => {
        const element = wrapperRef.current;
        if (!element) return undefined;
        if (typeof IntersectionObserver === 'undefined') {
            setShouldRender(true);
            return undefined;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setShouldRender(true);
                    observer.disconnect();
                }
            },
            {
                root: rootRef?.current || null,
                rootMargin: '800px 0px',
                threshold: 0
            }
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, [rootRef]);

    useEffect(() => {
        if (!shouldRender || !pdfDoc) return undefined;

        let cancelled = false;
        let renderTask = null;
        let textLayer = null;
        let annotationLayer = null;

        const renderPage = async () => {
            try {
                const page = await pdfDoc.getPage(pageNumber);
                if (cancelled) return;
                const rawViewport = page.getViewport({ scale: 1 });
                onDimensions?.(pageNumber, {
                    width: rawViewport.width,
                    height: rawViewport.height,
                    rotate: page.rotate || 0
                });
                const viewport = page.getViewport({
                    scale,
                    rotation: (((page.rotate || 0) + rotation) % 360 + 360) % 360
                });
                const canvas = canvasRef.current;
                if (!canvas) return;
                const outputScale = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
                const pixelWidth = Math.max(1, Math.floor(viewport.width * outputScale));
                const pixelHeight = Math.max(1, Math.floor(viewport.height * outputScale));
                if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
                if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
                canvas.style.width = `${viewport.width}px`;
                canvas.style.height = `${viewport.height}px`;
                const canvasContext = canvas.getContext('2d', { alpha: false });
                if (!canvasContext) throw new Error('Canvas 2D context is not available.');
                renderTask = page.render({
                    canvas,
                    canvasContext,
                    viewport,
                    transform:
                        outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
                    background: 'rgb(255, 255, 255)'
                });
                await renderTask.promise;
                if (cancelled) return;
                renderTask = null;

                const textContainer = textLayerRef.current;
                if (textContainer) {
                    textContainer.replaceChildren();
                    textContainer.className = 'textLayer pv-text-layer';
                    textLayer = new TextLayer({
                        textContentSource: page.streamTextContent(),
                        container: textContainer,
                        viewport
                    });
                    textContainer.style.width = `${viewport.rawDims.pageWidth * scale}px`;
                    textContainer.style.height = `${viewport.rawDims.pageHeight * scale}px`;
                    await textLayer.render();
                    if (cancelled) return;
                    textLayer = null;
                }

                const annotationContainer = annotationLayerRef.current;
                if (annotationContainer) {
                    annotationContainer.replaceChildren();
                    annotationContainer.className = 'annotationLayer pv-annotation-layer';
                    const annotations = await page.getAnnotations({ intent: 'display' });
                    if (cancelled) return;
                    annotationLayer = new AnnotationLayer({
                        div: annotationContainer,
                        page,
                        viewport,
                        linkService,
                        annotationStorage: null,
                        accessibilityManager: null,
                        annotationCanvasMap: null,
                        annotationEditorUIManager: null,
                        structTreeLayer: null,
                        commentManager: null
                    });
                    await annotationLayer.render({
                        annotations,
                        viewport,
                        div: annotationContainer,
                        page,
                        linkService,
                        renderForms: false,
                        enableAnnotationEditing: false,
                        enableScripting: false
                    });
                    if (cancelled) return;
                    annotationContainer.style.width = `${viewport.rawDims.pageWidth * scale}px`;
                    annotationContainer.style.height = `${viewport.rawDims.pageHeight * scale}px`;
                }
                setPageError('');
            } catch (error) {
                const name = error?.name || '';
                if (
                    cancelled ||
                    name === 'RenderingCancelledException' ||
                    name === 'AbortException'
                ) {
                    return;
                }
                setPageError(error?.message || 'Could not render this page.');
            }
        };

        renderPage();

        return () => {
            cancelled = true;
            try {
                renderTask?.cancel();
            } catch {
                // Render task already finished.
            }
            try {
                textLayer?.cancel();
            } catch {
                // Text layer already finished.
            }
            try {
                annotationLayer?.destroy();
            } catch {
                // Annotation layer already destroyed.
            }
        };
    }, [shouldRender, pdfDoc, pageNumber, scale, rotation, linkService, onDimensions]);

    return (
        <div
            ref={setWrapperRef}
            className="pv-page"
            data-page-number={pageNumber}
            style={{
                width: `${width}px`,
                height: `${height}px`,
                '--scale-factor': scale,
                '--total-scale-factor': scale,
                '--scale-round-x': '1px',
                '--scale-round-y': '1px',
                '--user-unit': 1
            }}
        >
            <div className="pv-canvas-wrap" style={{ filter }}>
                <canvas ref={canvasRef} aria-label={`PDF page ${pageNumber}`} />
            </div>
            <div ref={textLayerRef} className="textLayer pv-text-layer" />
            <div ref={annotationLayerRef} className="annotationLayer pv-annotation-layer" />
            {pageError ? <div className="pv-page-error">{pageError}</div> : null}
        </div>
    );
}

function PdfThumbnail({ pdfDoc, pageNumber, width, height, active, onClick }) {
    const buttonRef = useRef(null);
    const canvasRef = useRef(null);
    const [visible, setVisible] = useState(false);
    const hasDims = width > 0 && height > 0;

    useEffect(() => {
        const element = buttonRef.current;
        if (!element) return undefined;
        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true);
            return undefined;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setVisible(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '300px 0px' }
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!visible || !hasDims || !pdfDoc) return undefined;
        let cancelled = false;
        let renderTask = null;
        const renderThumb = async () => {
            try {
                const page = await pdfDoc.getPage(pageNumber);
                if (cancelled) return;
                const viewport = page.getViewport({ scale: 150 / width });
                const canvas = canvasRef.current;
                if (!canvas) return;
                const outputScale = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
                canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
                canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
                const canvasContext = canvas.getContext('2d', { alpha: false });
                if (!canvasContext) return;
                renderTask = page.render({
                    canvas,
                    canvasContext,
                    viewport,
                    transform:
                        outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
                    background: 'rgb(255, 255, 255)'
                });
                await renderTask.promise;
            } catch (error) {
                if (
                    error?.name !== 'RenderingCancelledException' &&
                    error?.name !== 'AbortException'
                ) {
                    // Ignore thumbnail failures; the main page still renders.
                }
            }
        };
        renderThumb();
        return () => {
            cancelled = true;
            try {
                renderTask?.cancel();
            } catch {
                // Thumbnail render already finished.
            }
        };
    }, [visible, hasDims, width, height, pdfDoc, pageNumber]);

    return (
        <button
            ref={buttonRef}
            type="button"
            className={`pv-thumb${active ? ' active' : ''}`}
            onClick={onClick}
            aria-label={`Go to page ${pageNumber}`}
            aria-current={active ? 'page' : undefined}
        >
            <span
                className="pv-thumb-canvas"
                style={hasDims ? { aspectRatio: `${width} / ${height}` } : undefined}
            >
                {visible && hasDims ? <canvas ref={canvasRef} /> : null}
            </span>
            <span>{pageNumber}</span>
        </button>
    );
}

function OutlineItem({ item, depth, resolveDestination, onNavigate }) {
    const [open, setOpen] = useState(depth === 0);
    const children = Array.isArray(item.items) ? item.items : [];
    const hasChildren = children.length > 0;
    return (
        <li>
            <div className="pv-outline-row">
                {hasChildren ? (
                    <button
                        type="button"
                        className="pv-outline-caret"
                        onClick={() => setOpen((value) => !value)}
                        aria-label={open ? 'Collapse bookmark' : 'Expand bookmark'}
                        aria-expanded={open}
                    >
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>
                ) : (
                    <span className="pv-outline-spacer" />
                )}
                <button
                    type="button"
                    className="pv-outline-link"
                    onClick={async () => {
                        const page = await resolveDestination(item.dest);
                        onNavigate(page);
                    }}
                    title={item.title || 'Untitled bookmark'}
                >
                    {item.title || 'Untitled'}
                </button>
            </div>
            {hasChildren && open ? (
                <ul>
                    {children.map((child, index) => (
                        <OutlineItem
                            key={`${depth}-${index}-${child.title || ''}`}
                            item={child}
                            depth={depth + 1}
                            resolveDestination={resolveDestination}
                            onNavigate={onNavigate}
                        />
                    ))}
                </ul>
            ) : null}
        </li>
    );
}

const PdfViewer = ({ file, name = 'document.pdf', onClose }) => {
    const overlayRef = useRef(null);
    const scrollRef = useRef(null);
    const searchInputRef = useRef(null);
    const sourceBytesRef = useRef(null);
    const pageElementsRef = useRef(new Map());
    const textCacheRef = useRef(new Map());
    const numPagesRef = useRef(0);
    const currentPageRef = useRef(1);

    const [pdfDoc, setPdfDoc] = useState(null);
    const [pages, setPages] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const [pageInput, setPageInput] = useState('1');
    const [scaleMode, setScaleMode] = useState('fit-width');
    const [customScale, setCustomScale] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [readingMode, setReadingMode] = useState(() => readStoredPdfReadingMode());
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [sidebarTab, setSidebarTab] = useState('thumbnails');
    const [outline, setOutline] = useState(null);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState({ pages: [], total: 0 });
    const [searchIndex, setSearchIndex] = useState(0);
    const [searchBusy, setSearchBusy] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

    const title = name || 'document.pdf';
    const mode = getPdfReadingMode(readingMode);

    useEffect(() => {
        if (!file) {
            setError('No PDF file was provided.');
            setLoading(false);
            return undefined;
        }
        let cancelled = false;
        let loadingTask = null;
        let doc = null;

        const loadPdf = async () => {
            setLoading(true);
            setError('');
            setPdfDoc(null);
            setPages([]);
            setOutline(null);
            setCurrentPage(1);
            setPageInput('1');
            setRotation(0);
            setSearchResults({ pages: [], total: 0 });
            setSearchIndex(0);
            textCacheRef.current = new Map();
            pageElementsRef.current = new Map();

            try {
                let buffer;
                if (typeof file.arrayBuffer === 'function') {
                    buffer = await file.arrayBuffer();
                } else if (file instanceof ArrayBuffer) {
                    buffer = file.slice(0);
                } else if (ArrayBuffer.isView(file)) {
                    buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
                } else {
                    throw new Error('Unsupported PDF source.');
                }
                if (cancelled) return;
                sourceBytesRef.current = buffer;
                loadingTask = getDocument({ data: new Uint8Array(buffer) });
                doc = await loadingTask.promise;
                if (cancelled) return;

                const pageCount = doc.numPages;
                const firstPage = await doc.getPage(1);
                if (cancelled) return;
                const firstViewport = firstPage.getViewport({ scale: 1 });
                const baseDims = {
                    width: firstViewport.width,
                    height: firstViewport.height,
                    rotate: firstPage.rotate || 0
                };
                const dims = Array.from({ length: pageCount }, () => ({ ...baseDims }));
                const outlineData = await doc.getOutline().catch(() => null);
                if (cancelled) return;
                numPagesRef.current = pageCount;
                setPages(dims);
                setOutline(outlineData || null);
                setPdfDoc(doc);
                setLoading(false);
            } catch (loadError) {
                if (cancelled) return;
                const message =
                    loadError?.name === 'PasswordException'
                        ? 'This PDF is password protected and cannot be opened here.'
                        : loadError?.message || 'Could not open this PDF.';
                setError(message);
                setLoading(false);
            }
        };

        loadPdf();

        return () => {
            cancelled = true;
            try {
                loadingTask?.destroy();
            } catch {
                // Loading task already destroyed.
            }
            try {
                doc?.destroy();
            } catch {
                // Document already destroyed.
            }
        };
    }, [file]);

    useEffect(() => {
        if (!searchOpen) return;
        const timer = window.setTimeout(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
        }, 0);
        return () => window.clearTimeout(timer);
    }, [searchOpen]);

    useEffect(() => {
        const element = scrollRef.current;
        if (!element) return undefined;
        const updateSize = () => {
            setContainerSize({ width: element.clientWidth, height: element.clientHeight });
        };
        updateSize();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', updateSize);
            return () => window.removeEventListener('resize', updateSize);
        }
        const observer = new ResizeObserver(updateSize);
        observer.observe(element);
        return () => observer.disconnect();
    }, [loading, error, pdfDoc]);

    const firstPage = pages[0];
    const basePageDims = useMemo(() => {
        if (!firstPage) return null;
        const swap = rotation % 180 !== 0;
        return {
            width: swap ? firstPage.height : firstPage.width,
            height: swap ? firstPage.width : firstPage.height
        };
    }, [firstPage, rotation]);

    let effectiveScale = customScale;
    if (basePageDims && containerSize.width > 0 && scaleMode !== 'custom') {
        effectiveScale = computePdfFitScale({
            mode: scaleMode,
            containerWidth: containerSize.width,
            containerHeight: containerSize.height,
            pageWidth: basePageDims.width,
            pageHeight: basePageDims.height,
            padding: PAGE_PADDING + 8
        });
    }

    const pageLayouts = useMemo(() => {
        const swap = rotation % 180 !== 0;
        return pages.map((page) => {
            const width = swap ? page.height : page.width;
            const height = swap ? page.width : page.height;
            return {
                width: Math.max(1, width * effectiveScale),
                height: Math.max(1, height * effectiveScale)
            };
        });
    }, [pages, rotation, effectiveScale]);

    const setCurrentPageValue = useCallback((pageNumber) => {
        currentPageRef.current = pageNumber;
        setCurrentPage(pageNumber);
        setPageInput(String(pageNumber));
    }, []);

    const goToPage = useCallback(
        (pageNumber, behavior = 'smooth') => {
            const total = numPagesRef.current || 1;
            const parsed = Number(pageNumber);
            const target = Math.min(total, Math.max(1, Number.isFinite(parsed) ? parsed : 1));
            setCurrentPageValue(target);
            const pageElement = pageElementsRef.current.get(target);
            const scroller = scrollRef.current;
            if (pageElement && scroller) {
                const top =
                    pageElement.getBoundingClientRect().top -
                    scroller.getBoundingClientRect().top +
                    scroller.scrollTop -
                    12;
                scroller.scrollTo({ top: Math.max(0, top), behavior });
            }
        },
        [setCurrentPageValue]
    );

    const registerPageElement = useCallback((pageNumber, node) => {
        if (node) pageElementsRef.current.set(pageNumber, node);
        else pageElementsRef.current.delete(pageNumber);
    }, []);

    const updatePageDimensions = useCallback((pageNumber, dims) => {
        setPages((previous) => {
            const index = pageNumber - 1;
            const current = previous[index];
            if (!current) return previous;
            if (
                Math.abs(current.width - dims.width) < 0.01 &&
                Math.abs(current.height - dims.height) < 0.01 &&
                (current.rotate || 0) === (dims.rotate || 0)
            ) {
                return previous;
            }
            const next = previous.slice();
            next[index] = dims;
            return next;
        });
    }, []);

    const linkService = useMemo(
        () => ({
            addLinkAttributes(link, url, newWindow) {
                let target = '';
                try {
                    target = typeof url === 'string' ? url.trim() : '';
                } catch {
                    target = '';
                }
                const parsed = (() => {
                    try {
                        return new URL(target, window.location.href).href;
                    } catch {
                        return '';
                    }
                })();
                if (!/^(https?:|mailto:|tel:)/i.test(parsed)) {
                    link.removeAttribute('href');
                    link.removeAttribute('target');
                    return;
                }
                link.href = parsed;
                link.rel = 'noopener noreferrer nofollow';
                if (newWindow || /^https?:/i.test(parsed)) link.target = '_blank';
            },
            getDestinationHash(destination) {
                return `#${typeof destination === 'string' ? encodeURIComponent(destination) : ''}`;
            },
            getAnchorUrl(hash) {
                return `#${hash}`;
            },
            async goToDestination(destination) {
                const page = await resolveDestinationPage(pdfDoc, destination);
                goToPage(page);
            },
            executeNamedAction(action) {
                const current = currentPageRef.current;
                const total = numPagesRef.current || 1;
                if (action === 'NextPage') goToPage(Math.min(total, current + 1));
                else if (action === 'PrevPage') goToPage(Math.max(1, current - 1));
                else if (action === 'FirstPage') goToPage(1);
                else if (action === 'LastPage') goToPage(total);
            },
            executeSetOCGState() {},
            async getAttachmentContent() {
                return null;
            }
        }),
        [pdfDoc, goToPage]
    );

    const resolveOutlineDestination = useCallback(
        (destination) => resolveDestinationPage(pdfDoc, destination),
        [pdfDoc]
    );

    useEffect(() => {
        const scroller = scrollRef.current;
        if (!scroller || !pdfDoc) return undefined;
        let frame = 0;
        const onScroll = () => {
            if (frame) return;
            frame = window.requestAnimationFrame(() => {
                frame = 0;
                const scrollerTop = scroller.getBoundingClientRect().top;
                const threshold = scrollerTop + scroller.clientHeight * 0.4;
                let best = 1;
                for (let pageNumber = 1; pageNumber <= numPagesRef.current; pageNumber += 1) {
                    const element = pageElementsRef.current.get(pageNumber);
                    if (!element) continue;
                    if (element.getBoundingClientRect().top <= threshold) best = pageNumber;
                    else break;
                }
                if (best !== currentPageRef.current) setCurrentPageValue(best);
            });
        };
        scroller.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            scroller.removeEventListener('scroll', onScroll);
            if (frame) window.cancelAnimationFrame(frame);
        };
    }, [pdfDoc, setCurrentPageValue]);

    useEffect(() => {
        const onFullscreenChange = () => {
            setIsFullscreen(Boolean(document.fullscreenElement));
        };
        document.addEventListener('fullscreenchange', onFullscreenChange);
        return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
    }, []);

    useEffect(() => {
        return registerBackHandler(() => {
            if (searchOpen) {
                setSearchOpen(false);
                return true;
            }
            onClose?.();
            return true;
        }, 20);
    }, [onClose, searchOpen]);

    useEffect(() => {
        const onKeyDown = (event) => {
            const meta = event.ctrlKey || event.metaKey;
            if (meta && !event.altKey && event.key.toLowerCase() === 'f') {
                event.preventDefault();
                setSearchOpen(true);
                return;
            }
            if (event.key === 'Escape') {
                if (searchOpen) {
                    setSearchOpen(false);
                    return;
                }
                if (document.fullscreenElement) return;
                event.preventDefault();
                onClose?.();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [searchOpen, onClose]);

    useEffect(() => {
        if (!pdfDoc) return undefined;
        const query = searchQuery.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
        if (!query) {
            setSearchResults({ pages: [], total: 0 });
            setSearchIndex(0);
            setSearchBusy(false);
            return undefined;
        }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setSearchBusy(true);
            try {
                const matches = [];
                let total = 0;
                const pageCount = numPagesRef.current || pdfDoc.numPages;
                for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
                    if (cancelled) return;
                    let text = textCacheRef.current.get(pageNumber);
                    if (text === undefined) {
                        const page = await pdfDoc.getPage(pageNumber);
                        const content = await page.getTextContent();
                        text = (content.items || [])
                            .map((item) => (typeof item.str === 'string' ? item.str : ''))
                            .join(' ')
                            .replace(/\s+/g, ' ')
                            .toLocaleLowerCase();
                        textCacheRef.current.set(pageNumber, text);
                    }
                    let from = 0;
                    let count = 0;
                    while (from <= text.length) {
                        const found = text.indexOf(query, from);
                        if (found === -1) break;
                        count += 1;
                        from = found + Math.max(1, query.length);
                    }
                    if (count > 0) {
                        matches.push({ page: pageNumber, count });
                        total += count;
                    }
                }
                if (cancelled) return;
                setSearchResults({ pages: matches, total });
                setSearchIndex(0);
                setSearchBusy(false);
                if (matches.length > 0) goToPage(matches[0].page);
            } catch {
                if (cancelled) return;
                setSearchResults({ pages: [], total: 0 });
                setSearchIndex(0);
                setSearchBusy(false);
            }
        }, 220);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [pdfDoc, searchQuery, goToPage]);

    const navigateSearch = (direction) => {
        const { pages: matchPages, total } = searchResults;
        if (!total) return;
        const nextIndex = (searchIndex + direction + total) % total;
        let remaining = nextIndex;
        for (const entry of matchPages) {
            if (remaining < entry.count) {
                setSearchIndex(nextIndex);
                goToPage(entry.page);
                return;
            }
            remaining -= entry.count;
        }
    };

    const commitPageInput = () => {
        const parsed = Number.parseInt(pageInput, 10);
        if (Number.isFinite(parsed)) goToPage(parsed);
        else setPageInput(String(currentPageRef.current));
    };

    const handleZoomStep = (direction) => {
        const next = clampPdfScale(effectiveScale * (direction > 0 ? 1.1 : 1 / 1.1));
        setCustomScale(next);
        setScaleMode('custom');
    };

    const zoomSelectValue =
        scaleMode === 'custom' ? String(Math.round(customScale * 100)) : scaleMode;
    const hasCustomZoom =
        scaleMode === 'custom' &&
        !PDF_ZOOM_PRESETS.some((preset) => Math.round(preset * 100) === Math.round(customScale * 100));

    const handleReadingModeChange = (event) => {
        const next = event.target.value;
        setReadingMode(next);
        persistPdfReadingMode(next);
    };

    const getPdfBlob = () => {
        if (file instanceof Blob) return file;
        const bytes = sourceBytesRef.current;
        return new Blob(bytes ? [bytes] : [], { type: 'application/pdf' });
    };

    const handleDownload = () => {
        const blob = getPdfBlob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = /\.pdf$/i.test(title) ? title : `${title}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    };

    const handlePrint = () => {
        const blob = getPdfBlob();
        const url = URL.createObjectURL(blob);
        const frame = document.createElement('iframe');
        frame.style.position = 'fixed';
        frame.style.left = '-9999px';
        frame.style.top = '0';
        frame.style.width = '1px';
        frame.style.height = '1px';
        frame.style.opacity = '0';
        frame.style.pointerEvents = 'none';
        frame.style.border = '0';
        frame.src = url;
        frame.onload = () => {
            window.setTimeout(() => {
                try {
                    frame.contentWindow?.focus();
                    frame.contentWindow?.print();
                } catch {
                    URL.revokeObjectURL(url);
                    frame.remove();
                    window.print();
                }
            }, 250);
        };
        document.body.appendChild(frame);
        window.setTimeout(() => {
            frame.remove();
            URL.revokeObjectURL(url);
        }, 60000);
    };

    const toggleFullscreen = async () => {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await overlayRef.current?.requestFullscreen?.();
        } catch {
            // Fullscreen may be blocked by the host webview.
        }
    };

    const pageCount = pages.length;

    return (
        <div
            ref={overlayRef}
            className={`pv-overlay pv-mode-${mode.id}`}
            role="dialog"
            aria-modal="true"
            aria-label={`PDF viewer: ${title}`}
        >
            <style>{`
                .pv-overlay { position: fixed; inset: 0; z-index: 3100; background: var(--bg-primary); color: var(--text-primary); display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
                .pv-shell { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; height: 100%; overflow: hidden; }
                .pv-toolbar { display: flex; align-items: center; gap: 0.35rem; padding: 0.45rem 0.65rem; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); flex-wrap: wrap; z-index: 2; }
                .pv-title-wrap { display: inline-flex; align-items: center; gap: 0.4rem; min-width: 0; max-width: 230px; }
                .pv-title { font-size: 0.8rem; font-weight: 700; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .pv-group { display: inline-flex; align-items: center; gap: 0.18rem; }
                .pv-sep { width: 1px; height: 20px; background: var(--border-color); margin: 0 0.18rem; flex-shrink: 0; }
                .pv-btn { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
                .pv-btn:hover:not(:disabled) { background: var(--bg-card); color: var(--text-primary); }
                .pv-btn:disabled { opacity: 0.4; cursor: not-allowed; }
                .pv-btn.active { background: color-mix(in srgb, var(--accent-color) 14%, var(--bg-card)); color: var(--accent-color); }
                .pv-text-btn { height: 30px; border-radius: 8px; border: 1px solid var(--border-color); background: var(--bg-card); color: var(--text-secondary); font-size: 0.68rem; font-weight: 600; padding: 0 0.45rem; cursor: pointer; white-space: nowrap; }
                .pv-text-btn:hover { color: var(--text-primary); }
                .pv-text-btn.active { border-color: var(--accent-color); color: var(--accent-color); background: color-mix(in srgb, var(--accent-color) 10%, var(--bg-card)); }
                .pv-page-input { width: 42px; text-align: center; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 6px; color: var(--text-primary); font-size: 0.75rem; padding: 0.25rem 0.15rem; }
                .pv-page-total { font-size: 0.72rem; color: var(--text-secondary); white-space: nowrap; }
                .pv-select { background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); border-radius: 7px; font-size: 0.72rem; padding: 0.28rem 0.4rem; max-width: 150px; cursor: pointer; }
                .pv-spacer { flex: 1 1 auto; }
                .pv-searchbar { display: flex; align-items: center; gap: 0.35rem; padding: 0.35rem 0.65rem; border-bottom: 1px solid var(--border-color); background: var(--bg-card); flex-wrap: wrap; }
                .pv-search-field { display: flex; align-items: center; gap: 0.4rem; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.25rem 0.5rem; color: var(--text-secondary); }
                .pv-search-field input { border: none; outline: none; background: transparent; color: var(--text-primary); font-size: 0.78rem; min-width: 180px; width: 240px; }
                .pv-search-count { font-size: 0.72rem; color: var(--text-secondary); white-space: nowrap; }
                .pv-body { display: flex; flex: 1 1 0%; min-height: 0; min-width: 0; overflow: hidden; position: relative; }
                .pv-sidebar { width: 222px; flex-shrink: 0; border-right: 1px solid var(--border-color); background: var(--bg-secondary); display: flex; flex-direction: column; min-height: 0; }
                .pv-sidebar-tabs { display: flex; padding: 0.4rem; gap: 0.25rem; border-bottom: 1px solid var(--border-color); }
                .pv-tab { flex: 1; background: transparent; border: 1px solid transparent; border-radius: 7px; padding: 0.3rem 0.25rem; font-size: 0.7rem; font-weight: 600; color: var(--text-secondary); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 0.28rem; }
                .pv-tab.active { background: var(--bg-card); color: var(--accent-color); border-color: var(--border-color); }
                .pv-sidebar-body { flex: 1; min-height: 0; overflow-y: auto; padding: 0.45rem; display: flex; flex-direction: column; gap: 0.4rem; }
                .pv-thumbs { display: flex; flex-direction: column; gap: 0.45rem; align-items: center; }
                .pv-thumb { display: flex; flex-direction: column; align-items: center; gap: 0.2rem; width: 100%; background: transparent; border: 1px solid transparent; border-radius: 8px; padding: 0.3rem; cursor: pointer; color: var(--text-secondary); font-size: 0.68rem; }
                .pv-thumb:hover { background: var(--bg-card); }
                .pv-thumb.active { border-color: var(--accent-color); background: color-mix(in srgb, var(--accent-color) 10%, var(--bg-card)); color: var(--accent-color); }
                .pv-thumb-canvas { width: 150px; max-width: 100%; background: #fff; border: 1px solid var(--border-color); border-radius: 4px; overflow: clip; display: flex; align-items: center; justify-content: center; min-height: 42px; }
                .pv-thumb-canvas canvas { display: block; width: 100%; height: 100%; }
                .pv-outline-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
                .pv-outline-list ul { list-style: none; margin: 0; padding: 0 0 0 0.7rem; }
                .pv-outline-row { display: flex; align-items: center; gap: 0.1rem; border-radius: 6px; }
                .pv-outline-row:hover { background: var(--bg-card); }
                .pv-outline-caret { width: 22px; height: 24px; display: inline-flex; align-items: center; justify-content: center; border: none; background: transparent; color: var(--text-secondary); cursor: pointer; padding: 0; flex-shrink: 0; border-radius: 5px; }
                .pv-outline-caret:hover { background: var(--bg-card); color: var(--text-primary); }
                .pv-outline-spacer { width: 22px; flex-shrink: 0; }
                .pv-outline-link { flex: 1; min-width: 0; text-align: left; border: none; background: transparent; color: var(--text-secondary); font-size: 0.75rem; padding: 0.32rem 0.25rem; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .pv-outline-link:hover { color: var(--text-primary); }
                .pv-empty-hint { color: var(--text-secondary); font-size: 0.72rem; padding: 0.6rem 0.35rem; }
                .pv-viewport { flex: 1 1 0%; min-width: 0; min-height: 0; overflow: auto; background: var(--bg-primary); position: relative; overscroll-behavior: contain; scrollbar-width: thin; }
                .pv-mode-dark .pv-viewport { background: #0b1220; }
                .pv-mode-oled .pv-viewport { background: #000; }
                .pv-pages { display: flex; flex-direction: column; align-items: center; gap: ${PAGE_GAP}px; padding: ${PAGE_PADDING}px ${PAGE_PADDING}px 32px; min-width: fit-content; }
                .pv-page { position: relative; flex: 0 0 auto; background: #fff; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2); overflow: clip; --scale-factor: 1; --total-scale-factor: 1; --scale-round-x: 1px; --scale-round-y: 1px; --user-unit: 1; }
                .pv-mode-dark .pv-page { background: #1c2430; }
                .pv-mode-oled .pv-page { background: #000; box-shadow: none; }
                .pv-canvas-wrap { position: absolute; inset: 0; overflow: clip; transition: filter 0.18s ease; }
                .pv-canvas-wrap canvas { display: block; width: 100%; height: 100%; }
                .pv-page-error { position: absolute; inset: auto 0 0 0; padding: 0.35rem 0.5rem; background: color-mix(in srgb, var(--danger-color) 18%, var(--bg-card)); color: var(--danger-color); font-size: 0.7rem; z-index: 4; }
                .pv-text-layer { position: absolute; top: 0; left: 0; text-align: initial; overflow: clip; opacity: 1; line-height: 1; letter-spacing: normal; word-spacing: normal; -webkit-text-size-adjust: none; text-size-adjust: none; forced-color-adjust: none; transform-origin: 0 0; caret-color: CanvasText; z-index: 2; pointer-events: auto; --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size)); --min-font-size-inv: calc(1 / var(--min-font-size)); }
                .pv-text-layer :is(span, br) { color: transparent; position: absolute; white-space: pre; cursor: text; transform-origin: 0% 0%; -webkit-user-select: text; user-select: text; }
                .pv-text-layer > :not(.markedContent), .pv-text-layer .markedContent span:not(.markedContent) { z-index: 1; --font-height: 0; font-size: calc(var(--text-scale-factor) * var(--font-height)); --scale-x: 1; --rotate: 0deg; transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
                .pv-text-layer .markedContent { display: contents; }
                .pv-text-layer span[role="img"] { -webkit-user-select: none; user-select: none; cursor: default; }
                .pv-text-layer ::selection { background: rgba(0, 0, 255, 0.25); color: transparent; }
                .pv-text-layer br::selection { background: transparent; }
                .pv-text-layer .endOfContent { display: block; position: absolute; inset: 100% 0 0; z-index: 0; cursor: default; -webkit-user-select: none; user-select: none; }
                .pv-text-layer[data-main-rotation="90"], .pv-annotation-layer[data-main-rotation="90"] { transform: rotate(90deg) translateY(-100%); }
                .pv-text-layer[data-main-rotation="180"], .pv-annotation-layer[data-main-rotation="180"] { transform: rotate(180deg) translate(-100%, -100%); }
                .pv-text-layer[data-main-rotation="270"], .pv-annotation-layer[data-main-rotation="270"] { transform: rotate(270deg) translateX(-100%); }
                .pv-annotation-layer { position: absolute; top: 0; left: 0; pointer-events: none; transform-origin: 0 0; z-index: 3; --link-outline: none; --annotation-unfocused-field-background: transparent; }
                .pv-annotation-layer section { position: absolute; text-align: initial; pointer-events: auto; box-sizing: border-box; transform-origin: 0 0; -webkit-user-select: none; user-select: none; }
                .pv-annotation-layer :is(.linkAnnotation, .buttonWidgetAnnotation.pushButton) > a { position: absolute; font-size: 1em; top: 0; left: 0; width: 100%; height: 100%; }
                .pv-annotation-layer :is(.linkAnnotation, .buttonWidgetAnnotation.pushButton):not(.hasBorder) > a:hover { opacity: 0.2; background-color: rgb(255 255 0); }
                .pv-annotation-layer .linkAnnotation.hasBorder:hover { background-color: rgba(255, 255, 0, 0.2); }
                .pv-annotation-layer .hasBorder { background-size: 100% 100%; }
                .pv-annotation-layer .annotationTextContent { position: absolute; width: 100%; height: 100%; opacity: 0; color: transparent; -webkit-user-select: none; user-select: none; pointer-events: none; }
                .pv-annotation-layer .annotationTextContent span { width: 100%; display: inline-block; }
                .pv-state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.65rem; color: var(--text-secondary); padding: 2rem; text-align: center; }
                .pv-state h3 { margin: 0; color: var(--text-primary); font-size: 1rem; }
                .pv-state p { margin: 0; font-size: 0.8rem; max-width: 440px; }
                .pv-spinner { width: 26px; height: 26px; border-radius: 50%; border: 3px solid var(--border-color); border-top-color: var(--accent-color); animation: pv-spin 0.8s linear infinite; }
                @keyframes pv-spin { to { transform: rotate(360deg); } }
                @media (max-width: 720px) {
                    .pv-title-wrap { max-width: 140px; }
                    .pv-text-btn { display: none; }
                    .pv-sidebar { width: 190px; }
                    .pv-thumb-canvas { width: 126px; }
                    .pv-search-field input { min-width: 120px; width: 150px; }
                }
            `}</style>
            <div className="pv-shell">
                <header className="pv-toolbar" role="toolbar" aria-label="PDF viewer controls">
                    <div className="pv-title-wrap" title={title}>
                        <FileText size={16} />
                        <span className="pv-title">{title}</span>
                    </div>
                    <span className="pv-sep" />
                    <div className="pv-group">
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => goToPage(Math.max(1, currentPage - 1))}
                            disabled={!pageCount || currentPage <= 1}
                            title="Previous page"
                            aria-label="Previous page"
                        >
                            <ChevronLeft size={17} />
                        </button>
                        <input
                            className="pv-page-input"
                            value={pageInput}
                            onChange={(event) =>
                                setPageInput(event.target.value.replace(/[^\d]/g, ''))
                            }
                            onBlur={commitPageInput}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    commitPageInput();
                                    event.currentTarget.blur();
                                }
                            }}
                            disabled={!pageCount}
                            inputMode="numeric"
                            aria-label="Current page"
                        />
                        <span className="pv-page-total">/ {pageCount || '…'}</span>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => goToPage(Math.min(pageCount, currentPage + 1))}
                            disabled={!pageCount || currentPage >= pageCount}
                            title="Next page"
                            aria-label="Next page"
                        >
                            <ChevronRight size={17} />
                        </button>
                    </div>
                    <span className="pv-sep" />
                    <div className="pv-group">
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => handleZoomStep(-1)}
                            disabled={!pageCount}
                            title="Zoom out"
                            aria-label="Zoom out"
                        >
                            <Minus size={16} />
                        </button>
                        <select
                            className="pv-select"
                            value={zoomSelectValue}
                            onChange={(event) => {
                                const value = event.target.value;
                                if (value === 'fit-width' || value === 'fit-page') {
                                    setScaleMode(value);
                                } else {
                                    setScaleMode('custom');
                                    setCustomScale(clampPdfScale(Number(value) / 100));
                                }
                            }}
                            disabled={!pageCount}
                            title="Zoom"
                            aria-label="Zoom level"
                        >
                            <option value="fit-width">Fit Width</option>
                            <option value="fit-page">Fit Page</option>
                            {hasCustomZoom ? (
                                <option value={zoomSelectValue}>
                                    {Math.round(customScale * 100)}%
                                </option>
                            ) : null}
                            {PDF_ZOOM_PRESETS.map((preset) => {
                                const value = String(Math.round(preset * 100));
                                return (
                                    <option key={value} value={value}>
                                        {value}%
                                    </option>
                                );
                            })}
                        </select>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => handleZoomStep(1)}
                            disabled={!pageCount}
                            title="Zoom in"
                            aria-label="Zoom in"
                        >
                            <Plus size={16} />
                        </button>
                        <button
                            type="button"
                            className={`pv-text-btn${scaleMode === 'fit-width' ? ' active' : ''}`}
                            onClick={() => setScaleMode('fit-width')}
                            disabled={!pageCount}
                            title="Fit Width"
                        >
                            Fit Width
                        </button>
                        <button
                            type="button"
                            className={`pv-text-btn${scaleMode === 'fit-page' ? ' active' : ''}`}
                            onClick={() => setScaleMode('fit-page')}
                            disabled={!pageCount}
                            title="Fit Page"
                        >
                            Fit Page
                        </button>
                    </div>
                    <span className="pv-sep" />
                    <button
                        type="button"
                        className="pv-btn"
                        onClick={() => setRotation((value) => (value + 90) % 360)}
                        disabled={!pageCount}
                        title="Rotate clockwise"
                        aria-label="Rotate clockwise"
                    >
                        <RotateCw size={16} />
                    </button>
                    <select
                        className="pv-select"
                        value={readingMode}
                        onChange={handleReadingModeChange}
                        title="Reading mode"
                        aria-label="Reading mode"
                    >
                        {PDF_READING_MODES.map((entry) => (
                            <option key={entry.id} value={entry.id}>
                                {entry.label}
                            </option>
                        ))}
                    </select>
                    <span className="pv-spacer" />
                    <div className="pv-group">
                        <button
                            type="button"
                            className={`pv-btn${searchOpen ? ' active' : ''}`}
                            onClick={() => setSearchOpen((value) => !value)}
                            disabled={!pageCount}
                            title="Search in PDF (Ctrl+F)"
                            aria-label="Search in PDF"
                        >
                            <Search size={16} />
                        </button>
                        <button
                            type="button"
                            className={`pv-btn${sidebarOpen ? ' active' : ''}`}
                            onClick={() => setSidebarOpen((value) => !value)}
                            disabled={!pageCount}
                            title="Toggle page sidebar"
                            aria-label="Toggle page sidebar"
                        >
                            <PanelLeft size={16} />
                        </button>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={handleDownload}
                            disabled={loading || Boolean(error)}
                            title="Download PDF"
                            aria-label="Download PDF"
                        >
                            <Download size={16} />
                        </button>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={handlePrint}
                            disabled={loading || Boolean(error)}
                            title="Print PDF"
                            aria-label="Print PDF"
                        >
                            <Printer size={16} />
                        </button>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={toggleFullscreen}
                            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                        >
                            {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
                        </button>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => onClose?.()}
                            title="Close PDF viewer"
                            aria-label="Close PDF viewer"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </header>

                {searchOpen ? (
                    <div className="pv-searchbar" role="search">
                        <div className="pv-search-field">
                            <Search size={14} />
                            <input
                                ref={searchInputRef}
                                value={searchQuery}
                                onChange={(event) => setSearchQuery(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                        event.preventDefault();
                                        navigateSearch(event.shiftKey ? -1 : 1);
                                    }
                                    if (event.key === 'Escape') {
                                        event.stopPropagation();
                                        setSearchOpen(false);
                                    }
                                }}
                                placeholder="Search in PDF…"
                                aria-label="Search in PDF"
                            />
                        </div>
                        <span className="pv-search-count" role="status">
                            {searchBusy
                                ? 'Searching…'
                                : searchResults.total > 0
                                  ? `${searchIndex + 1} / ${searchResults.total}`
                                  : searchQuery.trim()
                                    ? 'No matches'
                                    : ''}
                        </span>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => navigateSearch(-1)}
                            disabled={!searchResults.total}
                            title="Previous match"
                            aria-label="Previous match"
                        >
                            <ChevronLeft size={16} />
                        </button>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => navigateSearch(1)}
                            disabled={!searchResults.total}
                            title="Next match"
                            aria-label="Next match"
                        >
                            <ChevronRight size={16} />
                        </button>
                        <button
                            type="button"
                            className="pv-btn"
                            onClick={() => setSearchOpen(false)}
                            title="Close search"
                            aria-label="Close search"
                        >
                            <X size={15} />
                        </button>
                    </div>
                ) : null}

                {loading ? (
                    <div className="pv-state" role="status">
                        <div className="pv-spinner" />
                        <p>Opening PDF…</p>
                    </div>
                ) : error ? (
                    <div className="pv-state" role="alert">
                        <FileText size={32} />
                        <h3>Could not open PDF</h3>
                        <p>{error}</p>
                        <button type="button" className="pv-text-btn" onClick={() => onClose?.()}>
                            Close
                        </button>
                    </div>
                ) : (
                    <div className="pv-body">
                        {sidebarOpen ? (
                            <aside className="pv-sidebar" aria-label="PDF sidebar">
                                <div className="pv-sidebar-tabs" role="tablist">
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={sidebarTab === 'thumbnails'}
                                        className={`pv-tab${sidebarTab === 'thumbnails' ? ' active' : ''}`}
                                        onClick={() => setSidebarTab('thumbnails')}
                                    >
                                        <ImageIcon size={13} /> Pages
                                    </button>
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={sidebarTab === 'outline'}
                                        className={`pv-tab${sidebarTab === 'outline' ? ' active' : ''}`}
                                        onClick={() => setSidebarTab('outline')}
                                    >
                                        <BookOpen size={13} /> Outline
                                    </button>
                                </div>
                                <div className="pv-sidebar-body">
                                    {sidebarTab === 'thumbnails' ? (
                                        <div className="pv-thumbs">
                                            {pdfDoc
                                                ? pages.map((_, index) => (
                                                      <PdfThumbnail
                                                          key={index + 1}
                                                          pdfDoc={pdfDoc}
                                                          pageNumber={index + 1}
                                                          width={pages[index].width}
                                                          height={pages[index].height}
                                                          active={currentPage === index + 1}
                                                          onClick={() => goToPage(index + 1)}
                                                      />
                                                  ))
                                                : null}
                                        </div>
                                    ) : outline && outline.length > 0 ? (
                                        <ul className="pv-outline-list">
                                            {outline.map((item, index) => (
                                                <OutlineItem
                                                    key={`${index}-${item.title || ''}`}
                                                    item={item}
                                                    depth={0}
                                                    resolveDestination={resolveOutlineDestination}
                                                    onNavigate={(page) => goToPage(page)}
                                                />
                                            ))}
                                        </ul>
                                    ) : (
                                        <p className="pv-empty-hint">No bookmarks in this PDF.</p>
                                    )}
                                </div>
                            </aside>
                        ) : null}
                        <div ref={scrollRef} className="pv-viewport">
                            <div className="pv-pages">
                                {pdfDoc
                                    ? pages.map((_, index) => {
                                          const layout = pageLayouts[index] || {
                                              width: 600,
                                              height: 800
                                          };
                                          return (
                                              <PdfPage
                                                  key={index + 1}
                                                  pdfDoc={pdfDoc}
                                                  pageNumber={index + 1}
                                                  width={layout.width}
                                                  height={layout.height}
                                                  scale={effectiveScale}
                                                  rotation={rotation}
                                                  filter={mode.filter}
                                                  rootRef={scrollRef}
                                                  linkService={linkService}
                                                  onElement={registerPageElement}
                                                  onDimensions={updatePageDimensions}
                                              />
                                          );
                                      })
                                    : null}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default PdfViewer;
