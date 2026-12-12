import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { api } from './api.js';
import ShareDialog from './ShareDialog.jsx';

const SAVE_DELAY_MS = 800;

export default function Editor({ id, user }) {
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/documents/${id}`)
      .then((d) => setDoc(d.document))
      .catch((e) => setError(e.status === 404 ? 'This document does not exist or you do not have access to it.' : e.message));
  }, [id]);

  if (error)
    return (
      <main className="center-col">
        <p className="error">{error}</p>
        <a href="#/">← Back to documents</a>
      </main>
    );
  if (!doc) return <main className="center-col muted">Loading document…</main>;
  return <DocumentEditor doc={doc} user={user} />;
}

function DocumentEditor({ doc, user }) {
  const readOnly = doc.access === 'viewer';
  const [title, setTitle] = useState(doc.title);
  const [status, setStatus] = useState('saved'); // saved | pending | saving | error
  const [saveError, setSaveError] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  // Server copy that superseded ours; while set, autosave is paused.
  const [conflict, setConflict] = useState(null);
  const conflictRef = useRef(false);
  // Version of the server copy our edits are based on (optimistic concurrency).
  const version = useRef(doc.version);

  // Pending changes are merged here and flushed by a single debounced save.
  const pending = useRef({});
  const timer = useRef(null);
  const inFlight = useRef(Promise.resolve());

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const changes = pending.current;
    if (conflictRef.current || !Object.keys(changes).length) return inFlight.current;
    pending.current = {};
    setStatus('saving');
    inFlight.current = inFlight.current
      .then(() => {
        // An earlier save in the chain may have hit a conflict.
        if (conflictRef.current) return null;
        // Read the version only now, after any earlier save has updated it.
        return api(`/documents/${doc.id}`, {
          method: 'PATCH',
          body: { ...changes, baseVersion: version.current },
        });
      })
      .then((res) => {
        if (!res) return;
        version.current = res.document.version;
        if (!Object.keys(pending.current).length) setStatus('saved');
        setSaveError('');
      })
      .catch((e) => {
        if (e.status === 409 && e.data?.document) {
          conflictRef.current = true;
          clearTimeout(timer.current);
          pending.current = {};
          setConflict(e.data.document);
          setStatus('conflict');
          return;
        }
        // Put the failed changes back so the next edit (or retry) re-sends them.
        pending.current = { ...changes, ...pending.current };
        setStatus('error');
        setSaveError(e.message);
      });
    return inFlight.current;
  }, [doc.id]);

  const queue = useCallback(
    (changes) => {
      if (conflictRef.current) return;
      pending.current = { ...pending.current, ...changes };
      setStatus('pending');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush]
  );

  // Flush on unmount and warn before closing the tab with unsaved edits.
  useEffect(() => {
    const beforeUnload = (e) => {
      if (Object.keys(pending.current).length) {
        flush();
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      flush();
    };
  }, [flush]);

  const editor = useEditor({
    extensions: [StarterKit.configure({ link: false })],
    content: doc.content,
    editable: !readOnly,
    onUpdate: ({ editor }) => queue({ content: editor.getHTML() }),
  });

  const loadLatest = () => {
    if (!conflict) return;
    version.current = conflict.version;
    editor?.commands.setContent(conflict.content, { emitUpdate: false });
    setTitle(conflict.title);
    pending.current = {};
    conflictRef.current = false;
    setConflict(null);
    setStatus('saved');
    setSaveError('');
  };

  const onTitleChange = (value) => {
    setTitle(value);
    if (value.trim()) queue({ title: value.trim() });
  };

  return (
    <main className="editor-page">
      <div className="editor-header">
        <a href="#/" className="btn ghost" title="Back to documents">
          ←
        </a>
        <input
          className="title-input"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          onBlur={() => !title.trim() && setTitle(doc.title)}
          maxLength={200}
          readOnly={readOnly}
          aria-label="Document title"
        />
        <SaveStatus status={status} error={saveError} readOnly={readOnly} onRetry={flush} />
        {doc.access === 'owner' ? (
          <button className="btn primary" onClick={() => setShareOpen(true)}>
            Share
          </button>
        ) : (
          <span className={`badge ${doc.access}`}>
            Shared by {doc.ownerName} · {doc.access === 'editor' ? 'can edit' : 'view only'}
          </span>
        )}
      </div>
      {conflict && (
        <div className="conflict-banner" role="alert">
          <span>Someone else changed this document.</span>
          <button className="btn primary small" onClick={loadLatest}>
            Load latest version
          </button>
          <span className="small">(your unsaved changes will be replaced)</span>
        </div>
      )}
      {!readOnly && <Toolbar editor={editor} />}
      <div className="paper">
        <EditorContent editor={editor} />
      </div>
      {shareOpen && doc.access === 'owner' && <ShareDialog docId={doc.id} user={user} onClose={() => setShareOpen(false)} />}
    </main>
  );
}

function SaveStatus({ status, error, readOnly, onRetry }) {
  if (readOnly) return <span className="muted small status">Read only</span>;
  if (status === 'error')
    return (
      <span className="error small status">
        Not saved: {error}{' '}
        <button className="btn ghost small" onClick={onRetry}>
          Retry
        </button>
      </span>
    );
  if (status === 'conflict') return <span className="error small status">Autosave paused</span>;
  const text = { saved: 'All changes saved', pending: 'Editing…', saving: 'Saving…' }[status];
  return <span className="muted small status">{text}</span>;
}

function Toolbar({ editor }) {
  // Re-render the toolbar when selection/marks change so active states stay correct.
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const B = ({ active, onClick, title, children, disabled }) => (
    <button
      type="button"
      className={`tool ${active ? 'active' : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={title}
      aria-pressed={!!active}
      disabled={disabled}
    >
      {children}
    </button>
  );

  const blockType = s.h1 ? 'h1' : s.h2 ? 'h2' : s.h3 ? 'h3' : 'p';
  const setBlock = (v) => (v === 'p' ? chain().setParagraph().run() : chain().setHeading({ level: Number(v[1]) }).run());

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <B title="Undo (⌘Z)" onClick={() => chain().undo().run()} disabled={!s.canUndo}>↶</B>
      <B title="Redo (⌘⇧Z)" onClick={() => chain().redo().run()} disabled={!s.canRedo}>↷</B>
      <span className="sep" />
      <select value={blockType} onChange={(e) => setBlock(e.target.value)} aria-label="Text style">
        <option value="p">Normal text</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
      </select>
      <span className="sep" />
      <B title="Bold (⌘B)" active={s.bold} onClick={() => chain().toggleBold().run()}><b>B</b></B>
      <B title="Italic (⌘I)" active={s.italic} onClick={() => chain().toggleItalic().run()}><i>I</i></B>
      <B title="Underline (⌘U)" active={s.underline} onClick={() => chain().toggleUnderline().run()}><u>U</u></B>
      <B title="Strikethrough" active={s.strike} onClick={() => chain().toggleStrike().run()}><s>S</s></B>
      <span className="sep" />
      <B title="Bulleted list" active={s.bullet} onClick={() => chain().toggleBulletList().run()}>• List</B>
      <B title="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>1. List</B>
      <B title="Quote" active={s.quote} onClick={() => chain().toggleBlockquote().run()}>❝</B>
      <B title="Clear formatting" onClick={() => chain().unsetAllMarks().clearNodes().run()}>⌫ Clear</B>
    </div>
  );
}
