# Major Feature Upgrade: Snowball Notes & Word Editors

## Objective

Completely rework Snowball's existing Notes and Word sections into two powerful, polished writing environments.

The design inspiration is:

- **Notes:** Obsidian, with Markdown-first editing, knowledge management, backlinks, wikilinks, graph visualisation and structured note organisation.
- **Word:** Google Docs and Microsoft Word, with rich-text editing, document formatting, page layouts, tables, images and professional document exports.

These must remain two distinct products within Snowball.

Notes should be a personal knowledge-management workspace.

Word should be a full-featured document editor.

Both should share appropriate underlying editor infrastructure, persistence, theme integration and common functionality.

**Critical requirement:** Upgrade the existing implementations. Preserve existing documents, user data and functionality. Do not simply replace the current editors with new empty components.

---

# PHASE 1: Repository and Architecture Audit

Before implementation, inspect the entire existing Notes and Word functionality.

Identify:

- Existing Notes implementation.
- Existing Word implementation.
- Current Markdown parser and renderer.
- Existing rich-text editing capabilities.
- Document storage format.
- Supabase database schema.
- Existing user-document relationships.
- Autosave and persistence mechanisms.
- Existing file and attachment handling.
- Theme integration.
- Existing export and import functionality.
- Search and organisation capabilities.
- Existing dependencies and editor libraries.

Determine which functionality can be reused, upgraded or replaced.

Inspect existing user documents and their storage formats before designing migrations.

Produce an implementation plan identifying:

1. Existing functionality.
2. Missing functionality.
3. Architecture changes required.
4. Database changes required.
5. Document compatibility risks.
6. Proposed implementation stages.

Do not begin with an unnecessary rewrite.

# PHASE 2: Shared Editor Architecture

Create a reusable editing foundation while preserving the distinct experiences of Notes and Word.

Potential shared capabilities:

- Document model and serialization.
- Text editing and selection.
- Undo and redo.
- Keyboard shortcuts.
- Formatting commands.
- Autosave.
- Document history.
- Image and attachment handling.
- Search.
- Theme integration.
- Persistence.
- Export infrastructure.

Investigate Tiptap and ProseMirror as possible foundations.

Evaluate compatibility with Snowball's existing frontend framework and mobile architecture before selecting a library.

Do not introduce multiple competing editor engines without a clear technical reason.

The shared architecture must support different editor configurations and extensions.

## Document model

Use an appropriate structured document representation.

Preserve Markdown compatibility for Notes.

Use a rich-text document representation for Word.

Ensure documents can be serialized, restored and exported without losing formatting.

Avoid storing only rendered HTML.

# PHASE 3: NOTES - Knowledge Management Workspace

Transform Notes from a basic Markdown editor into an Obsidian-inspired knowledge-management system.

## 3.1 Editing Experience

Implement:

- Full Markdown editing.
- Live Markdown preview.
- Source editing mode.
- WYSIWYG editing mode.
- Headings and hierarchical structure.
- Bold, italic, underline and strikethrough.
- Bulleted and numbered lists.
- Nested lists.
- Checklists.
- Blockquotes.
- Horizontal separators.
- Tables.
- Links and embedded links.
- Images and attachments.
- Code blocks.
- Syntax highlighting.
- Inline code.
- Mathematical equations using KaTeX.
- Mermaid diagrams.
- Callouts and admonitions.
- Keyboard shortcuts.
- Undo and redo.
- Find and replace.

### Slash Commands

Implement a contextual slash-command menu.

Typing `/` should open available insertion commands.

Examples:

- Heading 1, 2 and 3.
- Bullet list.
- Numbered list.
- Checklist.
- Quote.
- Code block.
- Table.
- Image.
- Link.
- Callout.
- Equation.
- Divider.
- Mermaid diagram.

Support keyboard navigation and search within commands.

## 3.2 Wikilinks

Implement Obsidian-style internal note linking.

Syntax:

`[[Note Name]]`

Requirements:

- Search existing notes while typing.
- Autocomplete note titles.
- Create links to existing notes.
- Support creating a new note directly from a wikilink.
- Handle renamed notes.
- Detect broken links.
- Support aliases where appropriate.
- Navigate between linked notes.
- Preserve links when notes are moved or renamed.

Allow section-level links where practical.

## 3.3 Backlinks

Display notes that reference the currently opened note.

Requirements:

- Automatically detect incoming links.
- Show the source note.
- Display the relevant context around the link.
- Navigate directly to the referencing location.
- Update backlinks when links change.
- Exclude deleted or inaccessible notes.

## 3.4 Tags and Properties

Implement:

- Hashtag-based tags.
- Nested tags where appropriate.
- Tag autocomplete.
- Tag filtering.
- Tag management.
- Note properties and metadata.

Example properties:

- Subject.
- Course.
- Status.
- Created date.
- Updated date.
- Note type.
- Priority.
- Custom properties.

Support filtering and sorting using metadata.

## 3.5 Organisation

Provide:

- Nested folders.
- Subfolders.
- Pinned notes.
- Favourite notes.
- Recent notes.
- Daily notes.
- Templates.
- Drag-and-drop organisation.
- Multiple sorting options.
- Note duplication.
- Archive functionality.
- Trash and recovery.

Support an intuitive sidebar and file explorer.

## 3.6 Knowledge Graph

Implement a graph visualisation showing relationships between notes.

Requirements:

- Notes represented as nodes.
- Internal links represented as edges.
- Interactive node selection.
- Navigation to selected notes.
- Zoom and pan.
- Search and filtering.
- Highlight direct connections.
- Filter by folder and tags.
- Isolated-note detection.

Provide both global graph and local graph views.

The graph must remain usable with larger collections of notes.

Avoid expensive recalculation on every keystroke.

## 3.7 Templates and Daily Notes

Support reusable templates for:

- Lecture notes.
- Revision notes.
- Meeting notes.
- Project notes.
- Research notes.
- Daily journals.
- Weekly reviews.

Allow users to create and edit their own templates.

Daily notes should support date-based navigation and optional automatic creation.

## 3.8 Search

Implement full-text search across:

- Titles.
- Note content.
- Tags.
- Properties.
- Linked notes.

Provide search results with matching text previews.

Support keyboard shortcuts to open global note search.

---

# PHASE 4: WORD - Professional Document Editor

Transform Word into a Google Docs / Microsoft Word-inspired rich-text document editor.

It must be suitable for academic assignments, reports, essays, project documentation and professional documents.

## 4.1 Rich-Text Editing

Implement a complete formatting toolbar.

Formatting:

- Bold.
- Italic.
- Underline.
- Strikethrough.
- Superscript.
- Subscript.
- Text colour.
- Highlight colour.
- Font family.
- Font size.
- Heading levels.
- Paragraph styles.
- Text alignment.
- Indentation.
- Line spacing.
- Paragraph spacing.
- Bulleted lists.
- Numbered lists.
- Nested lists.
- Blockquotes.
- Clear formatting.

Provide keyboard shortcuts for common operations.

## 4.2 Document Elements

Support:

- Editable tables.
- Table row and column insertion/deletion.
- Cell merging where supported.
- Image insertion.
- Image resizing.
- Image positioning.
- Hyperlinks.
- Code blocks.
- Mathematical equations.
- Horizontal separators.
- Page breaks.
- Footnotes.
- Captions.
- Special characters.

Ensure inserted elements remain editable.

## 4.3 Page Layout

Implement a proper document page experience.

Features:

- A4 and Letter page sizes.
- Portrait and landscape orientation.
- Page margins.
- Page boundaries.
- Headers and footers.
- Page numbers.
- Document outline.
- Page breaks.
- Print-friendly layout.
- Multi-page documents.

Support continuous and paginated editing modes where technically feasible.

Avoid making the editor look like a generic text box.

## 4.4 Document Management

Implement:

- Autosave.
- Manual save where appropriate.
- Undo and redo.
- Document title editing.
- Word count.
- Character count.
- Page count.
- Reading time where useful.
- Find and replace.
- Document outline.
- Duplicate document.
- Rename document.
- Move document.
- Archive and delete.
- Trash and restore.

Display clear save status:

- Saving.
- Saved.
- Offline.
- Save failed.

## 4.5 Version History

Implement document version history.

Requirements:

- Periodic snapshots or meaningful change-based versions.
- Version timestamps.
- Version previews.
- Restore previous versions.
- Safe handling of concurrent edits.
- Avoid creating a version for every individual keystroke.

Version history must preserve document integrity.

## 4.6 Import and Export

Support appropriate document formats.

Export:

- DOCX.
- PDF.
- HTML.
- Plain text.
- Markdown where appropriate.

Import:

- DOCX.
- Markdown.
- Plain text.

Preserve formatting as accurately as possible.

Do not claim perfect DOCX compatibility without testing complex documents.

Provide sensible fallbacks for unsupported formatting.

---

# PHASE 5: Shared Features

The following features should be shared wherever appropriate.

## Templates

Create a reusable template system for Notes and Word.

Include:

- Academic notes.
- Lecture notes.
- Assignment templates.
- Project reports.
- Meeting notes.
- Research documents.
- Study summaries.

Allow custom templates.

## Attachments

Support:

- Images.
- PDFs.
- Relevant document attachments.
- File previews where supported.

Use existing Supabase Storage infrastructure where appropriate.

Implement proper file validation, upload handling and access control.

## Autosave and Persistence

Both editors must save automatically.

Requirements:

- Debounced autosave.
- Save on important lifecycle transitions.
- Explicit save status.
- Retry failed writes.
- Handle network interruption.
- Preserve unsaved changes.
- Restore editor state after application restart.
- Avoid unnecessary database writes.
- Prevent stale writes from overwriting newer content.

Do not assume a successful frontend save unless the backend confirms it.

## Search

Provide a unified search experience while preserving separate Notes and Word filters.

Allow searching:

- Notes.
- Documents.
- Titles.
- Content.
- Tags.
- Metadata.

---

# PHASE 6: UI and UX

Both editors must feel like native parts of Snowball.

Use the existing design system, typography, spacing, component library and theme tokens.

Preserve custom hex colour themes.

## Notes Layout

Suggested structure:

- Left sidebar: folders, tags, favourites and navigation.
- Main area: note editor.
- Optional right sidebar: backlinks, properties and outline.

Support collapsible sidebars.

## Word Layout

Suggested structure:

- Top toolbar: formatting and document actions.
- Left sidebar: document outline.
- Main area: paginated document canvas.
- Optional contextual panels: formatting and document settings.

## Responsive Behaviour

Desktop:

- Full editing toolbars.
- Multi-panel layouts.
- Keyboard shortcuts.
- Resizable sidebars.

Tablet:

- Collapsible navigation.
- Adaptive toolbar.
- Touch-friendly controls.

Mobile:

- Compact formatting toolbar.
- Contextual editing controls.
- Touch-friendly interactions.
- Proper keyboard handling.
- Responsive page layout.

Do not simply shrink the desktop interface.

## Visual Quality

Avoid:

- Generic SaaS styling.
- Oversized unnecessary cards.
- Excessive borders.
- Cluttered toolbars.
- Inconsistent icons.
- Placeholder controls.
- Decorative functionality that does nothing.

Prioritise editing space and readability.

---

# PHASE 7: Database and Existing Document Migration

This is a critical phase.

Inspect existing document tables, schemas and stored content before making migrations.

Requirements:

- Preserve existing document IDs.
- Preserve ownership and user associations.
- Preserve existing Markdown content.
- Preserve existing formatting.
- Avoid duplicate documents.
- Maintain backward compatibility where possible.
- Migrate existing records safely.
- Implement RLS policies.
- Ensure users cannot access other users' private documents.
- Use transactions for migrations.
- Provide a rollback strategy.

If a new structured document format is required, implement a safe migration that preserves the original content.

Do not delete or overwrite existing documents during migration.

Test migration against representative existing documents.

---

# PHASE 8: Performance and Reliability

The editors must remain responsive even with large documents and large note collections.

Requirements:

- Lazy-load heavy editor extensions.
- Avoid unnecessary re-renders.
- Debounce autosave.
- Optimise graph rendering.
- Virtualise large note lists where appropriate.
- Handle large Markdown documents.
- Handle large Word documents.
- Avoid loading every attachment at once.
- Provide graceful offline and network-error handling.
- Preserve unsaved work.

Use background processing for expensive export or indexing operations where appropriate.

---

# PHASE 9: Accessibility

Implement:

- Keyboard navigation.
- Accessible toolbars.
- Proper focus management.
- Screen-reader labels.
- Sufficient contrast.
- Accessible modal dialogs.
- Touch-friendly controls.
- Visible focus indicators.

Do not sacrifice accessibility for visual polish.

---

# PHASE 10: Testing

Test the existing and new functionality.

### Notes tests

- Markdown parsing and rendering.
- Source and WYSIWYG mode switching.
- Slash commands.
- Wikilinks.
- Backlinks.
- Broken links.
- Renaming linked notes.
- Tags and properties.
- Folder organisation.
- Templates.
- Graph navigation.
- Search.
- Equations.
- Mermaid diagrams.
- Autosave.
- Offline recovery.

### Word tests

- Rich-text formatting.
- Tables.
- Images.
- Page layout.
- Headers and footers.
- Equations.
- Undo and redo.
- Autosave.
- Version history.
- DOCX import.
- DOCX export.
- PDF export.
- Find and replace.
- Multi-page documents.

### Shared tests

- Supabase persistence.
- RLS.
- User isolation.
- Existing document compatibility.
- Migration rollback.
- Concurrent editing behaviour.
- Network failures.
- Mobile responsiveness.
- Theme compatibility.
- Large-document performance.

Do not consider a feature complete simply because its toolbar button appears.

Every implemented control must perform its advertised action.

---

# PHASE 11: Implementation Strategy

Do not attempt an uncontrolled rewrite of both editors in one pass.

Work in these stages:

## Stage 1: Foundations

- Audit existing implementation.
- Choose the editor architecture.
- Upgrade core editing experience.
- Implement autosave.
- Implement shared persistence.
- Preserve existing documents.

## Stage 2: Notes Upgrade

- Markdown editing.
- Live preview.
- Slash commands.
- Wikilinks.
- Backlinks.
- Tags and properties.
- Folders and templates.
- Search.

## Stage 3: Word Upgrade

- Rich-text toolbar.
- Document structure.
- Tables and images.
- Page layout.
- Document outline.
- Import and export.

## Stage 4: Advanced Features

- Knowledge graph.
- Daily notes.
- Version history.
- Advanced document tools.
- Additional export formats.

After each stage:

1. Run relevant tests.
2. Fix regressions.
3. Verify existing documents.
4. Check theme compatibility.
5. Confirm persistence.
6. Document completed functionality.

Do not move forward with unresolved data-loss or persistence bugs.

---

# PHASE 12: Constraints

- Inspect before implementing.
- Preserve existing Notes and Word documents.
- Reuse existing Snowball components and infrastructure.
- Maintain the distinction between Notes and Word.
- Do not create duplicate editor engines without justification.
- Do not create a separate configuration or persistence system.
- Preserve Supabase authentication and user ownership.
- Preserve custom theming.
- Avoid unnecessary dependencies.
- Do not implement fake collaboration.
- Do not add inert UI controls.
- Do not sacrifice document compatibility.
- Avoid unrelated application changes.
- Follow existing repository conventions.

# Deliverables

1. Reworked Notes editor.
2. Obsidian-inspired knowledge-management features.
3. Reworked Word editor.
4. Google Docs / Microsoft Word-inspired editing capabilities.
5. Shared editor infrastructure.
6. Document persistence and autosave.
7. Safe existing-document migration.
8. Search and organisation.
9. Import and export.
10. Version history.
11. Responsive desktop and mobile interfaces.
12. Automated tests.
13. Technical documentation.

# Final Acceptance Criteria

Notes must function as a genuine Markdown-based knowledge-management workspace.

Word must function as a genuine rich-text document editor.

Both must:

- Save and restore documents reliably.
- Preserve existing user content.
- Support the existing Snowball theme system.
- Work responsively.
- Provide meaningful keyboard and editing interactions.
- Enforce user-level data access.
- Avoid duplicate storage systems.

The final result must be functional, not merely visually convincing.

# Final Report

Provide:

- Existing architecture discovered.
- Editor technology selected and justification.
- Files created and modified.
- Database migrations.
- Existing document migration results.
- Features completed in each stage.
- Tests executed and results.
- Known limitations.
- Features requiring additional implementation.

Clearly distinguish fully implemented functionality from placeholders and planned features.