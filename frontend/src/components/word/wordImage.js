import { mergeAttributes } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { NodeSelection } from '@tiptap/pm/state';

// Inline SVGs so the node view needs no icon dependency.
const ALIGN_ICONS = {
    left: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="2" y="3" width="12" height="1.5" fill="currentColor"/><rect x="2" y="7" width="8" height="1.5" fill="currentColor"/><rect x="2" y="11" width="12" height="1.5" fill="currentColor"/></svg>',
    center: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="2" y="3" width="12" height="1.5" fill="currentColor"/><rect x="4" y="7" width="8" height="1.5" fill="currentColor"/><rect x="2" y="11" width="12" height="1.5" fill="currentColor"/></svg>',
    right: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="2" y="3" width="12" height="1.5" fill="currentColor"/><rect x="6" y="7" width="8" height="1.5" fill="currentColor"/><rect x="2" y="11" width="12" height="1.5" fill="currentColor"/></svg>'
};

const ALIGN_MARGINS = {
    left: '0 auto 0 0',
    center: '0 auto',
    right: '0 0 0 auto'
};

const clampWidth = (value) => {
    const num = Number.parseFloat(String(value ?? '').replace('%', ''));
    if (!Number.isFinite(num)) return null;
    return Math.min(100, Math.max(10, Math.round(num)));
};

class WordImageView {
    constructor({ node, view, getPos }) {
        this.node = node;
        this.view = view;
        this.getPos = getPos;
        this.selected = false;

        this.dom = document.createElement('span');
        this.dom.className = 'wd-image-node';
        this.dom.setAttribute('contenteditable', 'false');
        this.dom.dataset.align = node.attrs.align || 'center';

        this.img = document.createElement('img');
        this.img.className = 'wd-image';
        this.img.draggable = false;
        this.dom.appendChild(this.img);

        this.handle = document.createElement('span');
        this.handle.className = 'wd-image-handle';
        this.handle.title = 'Drag to resize';
        this.handle.addEventListener('pointerdown', (event) => this.startResize(event));
        this.dom.appendChild(this.handle);

        this.tools = document.createElement('span');
        this.tools.className = 'wd-image-tools';
        for (const align of ['left', 'center', 'right']) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.align = align;
            button.title = `Align ${align}`;
            button.setAttribute('aria-label', `Align image ${align}`);
            button.innerHTML = ALIGN_ICONS[align];
            button.addEventListener('mousedown', (event) => event.preventDefault());
            button.addEventListener('click', (event) => {
                event.preventDefault();
                this.setAlign(align);
            });
            this.tools.appendChild(button);
        }
        this.dom.appendChild(this.tools);

        this.update(node);
    }

    update(node) {
        if (node.type.name !== this.node.type.name) return false;
        this.node = node;
        this.img.src = node.attrs.src || '';
        this.img.alt = node.attrs.alt || '';
        this.img.style.width = node.attrs.width ? `${node.attrs.width}%` : '';
        this.dom.dataset.align = node.attrs.align || 'center';
        return true;
    }

    selectNode() {
        this.selected = true;
        this.dom.classList.add('selected');
    }

    deselectNode() {
        this.selected = false;
        this.dom.classList.remove('selected');
    }

    stopEvent(event) {
        return this.dom.contains(event.target);
    }

    ignoreMutation() {
        return true;
    }

    setAlign(align) {
        this.dom.dataset.align = align;
        this.view.dispatch(this.view.state.tr.setNodeMarkup(this.getPos(), undefined, { ...this.node.attrs, align }));
    }

    startResize(event) {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = this.img.getBoundingClientRect().width;
        const containerWidth = this.view.dom.clientWidth || startWidth;
        if (!containerWidth) return;

        this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, this.getPos())));
        this.dom.classList.add('resizing');

        const move = (moveEvent) => {
            const widthPx = Math.min(containerWidth, Math.max(48, startWidth + (moveEvent.clientX - startX)));
            this.img.style.width = `${Math.round((widthPx / containerWidth) * 100)}%`;
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            this.dom.classList.remove('resizing');
            const width = clampWidth(this.img.style.width);
            const attrs = width ? { ...this.node.attrs, width } : { ...this.node.attrs, width: null };
            this.view.dispatch(this.view.state.tr.setNodeMarkup(this.getPos(), undefined, attrs));
        };

        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    }
}

/**
 * Word-mode image: keeps the base64 src but adds a width percentage and
 * left/center/right alignment, edited through resize handles and a small
 * floating alignment toolbar.
 */
export const WordImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            width: {
                default: null,
                parseHTML: (element) => clampWidth(element.getAttribute('data-width') || element.getAttribute('width')),
                renderHTML: (attributes) => (attributes.width ? { 'data-width': attributes.width } : {})
            },
            align: {
                default: 'center',
                parseHTML: (element) => {
                    const value = element.getAttribute('data-align');
                    return ALIGN_MARGINS[value] ? value : 'center';
                },
                renderHTML: (attributes) => ({ 'data-align': attributes.align || 'center' })
            }
        };
    },

    renderHTML({ HTMLAttributes }) {
        const width = HTMLAttributes['data-width'];
        const align = ALIGN_MARGINS[HTMLAttributes['data-align']] ? HTMLAttributes['data-align'] : 'center';
        const style = [
            'display:block',
            'max-width:100%',
            'height:auto',
            width ? `width:${width}%` : '',
            `margin:${ALIGN_MARGINS[align]}`
        ]
            .filter(Boolean)
            .join(';');
        return ['img', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { style })];
    },

    addNodeView() {
        return (props) => new WordImageView(props);
    }
});
