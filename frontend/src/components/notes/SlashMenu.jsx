import {
    Code,
    Heading1,
    Heading2,
    Heading3,
    Image as ImageIcon,
    Info,
    Link as LinkIcon,
    List,
    ListChecks,
    ListOrdered,
    Minus,
    Quote,
    Sigma,
    Superscript,
    Table as TableIcon,
    Workflow
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export const SLASH_COMMANDS = [
    {
        id: 'h1',
        label: 'Heading 1',
        hint: 'Large section title',
        icon: Heading1,
        keywords: 'h1 title',
        run: (editor) => editor.chain().focus().setHeading({ level: 1 }).run()
    },
    {
        id: 'h2',
        label: 'Heading 2',
        hint: 'Section heading',
        icon: Heading2,
        keywords: 'h2 subtitle',
        run: (editor) => editor.chain().focus().setHeading({ level: 2 }).run()
    },
    {
        id: 'h3',
        label: 'Heading 3',
        hint: 'Sub-section heading',
        icon: Heading3,
        keywords: 'h3',
        run: (editor) => editor.chain().focus().setHeading({ level: 3 }).run()
    },
    {
        id: 'bullet',
        label: 'Bulleted list',
        hint: 'Simple list',
        icon: List,
        keywords: 'ul bullet',
        run: (editor) => editor.chain().focus().toggleBulletList().run()
    },
    {
        id: 'numbered',
        label: 'Numbered list',
        hint: 'Ordered list',
        icon: ListOrdered,
        keywords: 'ol number',
        run: (editor) => editor.chain().focus().toggleOrderedList().run()
    },
    {
        id: 'checklist',
        label: 'Checklist',
        hint: 'Task list with checkboxes',
        icon: ListChecks,
        keywords: 'todo task check',
        run: (editor) => editor.chain().focus().toggleTaskList().run()
    },
    {
        id: 'quote',
        label: 'Blockquote',
        hint: 'Quoted text',
        icon: Quote,
        keywords: 'quote citation',
        run: (editor) => editor.chain().focus().toggleBlockquote().run()
    },
    {
        id: 'code',
        label: 'Code block',
        hint: 'Monospaced block',
        icon: Code,
        keywords: 'code pre snippet',
        run: (editor) => editor.chain().focus().toggleCodeBlock().run()
    },
    {
        id: 'math',
        label: 'Math block',
        hint: 'Rendered equation (LaTeX)',
        icon: Sigma,
        keywords: 'math latex equation katex formula',
        run: (editor) =>
            editor
                .chain()
                .focus()
                .insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'math' },
                    content: [{ type: 'text', text: 'E = mc^2' }]
                })
                .run()
    },
    {
        id: 'inline-math',
        label: 'Inline math',
        hint: 'Equation inside a sentence',
        icon: Superscript,
        keywords: 'math latex inline equation formula',
        run: (editor) =>
            editor
                .chain()
                .focus()
                .insertContent({
                    type: 'inlineMath',
                    attrs: { latex: 'x^2 + y^2 = z^2' }
                })
                .run()
    },
    {
        id: 'diagram',
        label: 'Diagram',
        hint: 'Mermaid flowchart',
        icon: Workflow,
        keywords: 'mermaid diagram flowchart graph chart',
        run: (editor) =>
            editor
                .chain()
                .focus()
                .insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'mermaid' },
                    content: [
                        {
                            type: 'text',
                            text: 'graph TD\n    A[Start] --> B{Decision}\n    B -->|Yes| C[Done]\n    B -->|No| A'
                        }
                    ]
                })
                .run()
    },
    {
        id: 'callout',
        label: 'Callout',
        hint: 'Highlighted note / tip / warning box',
        icon: Info,
        keywords: 'callout admonition alert note tip warning important',
        run: (editor) =>
            editor
                .chain()
                .focus()
                .insertContent({
                    type: 'callout',
                    attrs: { calloutType: 'note' },
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Callout text' }] }]
                })
                .run()
    },
    {
        id: 'table',
        label: 'Table',
        hint: '3×3 table with header row',
        icon: TableIcon,
        keywords: 'grid table',
        run: (editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
    },
    {
        id: 'divider',
        label: 'Divider',
        hint: 'Horizontal rule',
        icon: Minus,
        keywords: 'hr separator line',
        run: (editor) => editor.chain().focus().setHorizontalRule().run()
    },
    {
        id: 'image',
        label: 'Image',
        hint: 'Upload from this device',
        icon: ImageIcon,
        keywords: 'picture photo upload',
        action: 'image'
    },
    {
        id: 'link',
        label: 'Link',
        hint: 'Insert an external URL',
        icon: LinkIcon,
        keywords: 'url hyperlink',
        action: 'link'
    }
];

const SlashMenu = ({ position, onSelect, onClose }) => {
    const [query, setQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const listRef = useRef(null);
    const itemRefs = useRef(new Map());

    const items = useMemo(() => {
        const needle = query.trim().toLocaleLowerCase();
        if (!needle) return SLASH_COMMANDS;
        return SLASH_COMMANDS.filter((item) => `${item.label} ${item.keywords}`.toLocaleLowerCase().includes(needle));
    }, [query]);

    useEffect(() => {
        setActiveIndex(0);
    }, [query]);

    // Arrow-key navigation moves the active item; scroll the list so the
    // active row actually stays visible instead of marching off-screen.
    useEffect(() => {
        itemRefs.current.get(activeIndex)?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex, items.length]);

    useEffect(() => {
        const onPointerDown = (event) => {
            if (!listRef.current?.contains(event.target)) onClose();
        };
        window.addEventListener('pointerdown', onPointerDown, true);
        return () => window.removeEventListener('pointerdown', onPointerDown, true);
    }, [onClose]);

    const choose = (item) => {
        if (item) onSelect(item);
    };

    return (
        <div
            ref={listRef}
            className="nb-slash-menu"
            role="listbox"
            aria-label="Insert block"
            style={{
                position: 'fixed',
                top: Math.min(position?.top ?? 120, window.innerHeight - 320),
                left: Math.min(position?.left ?? 120, window.innerWidth - 280),
                zIndex: 3200
            }}
        >
            <input
                // biome-ignore lint/a11y/noAutofocus: the slash menu opens right after typing /
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        setActiveIndex((index) => (items.length ? (index + 1) % items.length : 0));
                    } else if (event.key === 'ArrowUp') {
                        event.preventDefault();
                        setActiveIndex((index) => (items.length ? (index - 1 + items.length) % items.length : 0));
                    } else if (event.key === 'Enter') {
                        event.preventDefault();
                        choose(items[activeIndex]);
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        onClose();
                    }
                }}
                placeholder="Filter blocks…"
                aria-label="Filter blocks"
            />
            <div className="nb-slash-list">
                {items.length === 0 && <div className="nb-slash-empty">No matching block</div>}
                {items.map((item, index) => {
                    const Icon = item.icon;
                    return (
                        <button
                            key={item.id}
                            ref={(element) => {
                                if (element) itemRefs.current.set(index, element);
                                else itemRefs.current.delete(index);
                            }}
                            type="button"
                            role="option"
                            aria-selected={index === activeIndex}
                            className={index === activeIndex ? 'active' : ''}
                            onMouseEnter={() => setActiveIndex(index)}
                            onMouseDown={(event) => {
                                event.preventDefault();
                                choose(item);
                            }}
                        >
                            <Icon size={16} />
                            <span>
                                <strong>{item.label}</strong>
                                <small>{item.hint}</small>
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

export default SlashMenu;
