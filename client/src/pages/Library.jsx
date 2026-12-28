import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { createFolder, deleteBookmark, deleteFolder, listBookmarks, listFolders, updateBookmark, updateFolder } from '../api/library.js';
import PostCard from '../components/PostCard.jsx';
import { Field, Notice, useSubmit } from '../components/form.jsx';

function NewFolder({ onCreated }) {
  const [name, setName] = useState('');
  const [local, setLocal] = useState('');
  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const n = name.trim();
    if (!n) return setLocal('Give the folder a name');
    if (n.length > 60) return setLocal('Keep the name under 60 characters');
    setLocal('');
    await createFolder({ name: n });
    setName('');
    await onCreated();
  });
  return (
    <form onSubmit={run} noValidate aria-label="New folder">
      <Field label="New folder name" value={name} onChange={(e) => setName(e.target.value)} error={local || fieldErrors.name} />
      <Notice kind="error">{error}</Notice>
      <button type="submit" className="btn" disabled={pending}>{pending ? 'Creating…' : 'Create folder'}</button>
    </form>
  );
}

function FolderTools({ folder, onChanged, onDeleted }) {
  const [mode, setMode] = useState(null); // 'rename' | 'delete'
  const [name, setName] = useState(folder.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (work) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
      setMode(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="folder-tools">
      {!mode && (
        <>
          <button type="button" className="btn btn-quiet" onClick={() => { setName(folder.name); setMode('rename'); }}>Rename folder</button>
          <button type="button" className="btn btn-quiet" onClick={() => setMode('delete')}>Delete folder</button>
        </>
      )}
      {mode === 'rename' && (
        <form onSubmit={(e) => { e.preventDefault(); act(async () => { await updateFolder(folder.id, { name: name.trim() }); await onChanged(); }); }}>
          <Field label="Folder name" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn" disabled={busy || !name.trim()}>Save name</button>
          <button type="button" className="btn btn-quiet" onClick={() => setMode(null)} disabled={busy}>Cancel</button>
        </form>
      )}
      {mode === 'delete' && (
        <div className="notice error" role="alertdialog" aria-label="Confirm deleting this folder">
          <p>Delete “{folder.name}”? The posts in it are kept and move to Unsorted.</p>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => act(async () => { await deleteFolder(folder.id); await onDeleted(); })}>Yes, delete the folder</button>
          <button type="button" className="btn btn-quiet" onClick={() => setMode(null)} disabled={busy}>Cancel</button>
        </div>
      )}
      <Notice kind="error">{error}</Notice>
    </div>
  );
}

function Saved({ item, folders, onChanged }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (work) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
      await onChanged();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <li className="saved-item">
      {item.post ? <PostCard post={item.post} /> : <p className="notice info">This post was removed, so it can't be opened.</p>}
      {item.note && <p className="prose meta">Your note: {item.note}</p>}
      <div className="comment-actions">
        <label htmlFor={`move-${item.id}`} className="visually-hidden">Move to</label>
        <select id={`move-${item.id}`} value={item.folderId ?? ''} disabled={busy} onChange={(e) => act(() => updateBookmark(item.id, { folderId: e.target.value || null }))}>
          <option value="">Unsorted</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => act(() => deleteBookmark(item.id))}>Remove from library</button>
      </div>
      <Notice kind="error">{error}</Notice>
    </li>
  );
}

/** Saved posts, grouped by the student's own folders. The folder is chosen in the address (?folder=). */
export default function Library() {
  const [params, setParams] = useSearchParams();
  const folderId = params.get('folder') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const [folders, setFolders] = useState({ status: 'loading', items: [], unsortedCount: 0 });
  const [list, setList] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    listFolders().then((r) => !ignore && setFolders({ status: 'ok', ...r }), () => !ignore && setFolders((f) => ({ ...f, status: 'error' })));
    return () => {
      ignore = true;
    };
  }, [attempt]);

  useEffect(() => {
    let ignore = false;
    setList((l) => ({ ...l, status: 'loading' }));
    listBookmarks({ folderId, page }).then(
      (r) => !ignore && setList({ status: 'ok', ...r }),
      (e) => !ignore && setList({ status: 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [folderId, page, attempt]);

  const reload = async () => setAttempt((n) => n + 1);
  const go = (next) => setParams(next ? { folder: next } : {});
  const current = folders.items.find((f) => f.id === folderId);
  const title = folderId === 'unsorted' ? 'Unsorted' : current ? current.name : 'All saved posts';

  return (
    <main className="page">
      <h1>My library</h1>
      <div className="library">
        <nav aria-label="Folders" className="card">
          <ul className="folder-list">
            <li><button type="button" className="btn btn-quiet" aria-current={!folderId ? 'true' : undefined} onClick={() => go('')}>All saved</button></li>
            <li><button type="button" className="btn btn-quiet" aria-current={folderId === 'unsorted' ? 'true' : undefined} onClick={() => go('unsorted')}>Unsorted ({folders.unsortedCount})</button></li>
            {folders.items.map((f) => (
              <li key={f.id}><button type="button" className="btn btn-quiet" aria-current={folderId === f.id ? 'true' : undefined} onClick={() => go(f.id)}>{f.name} ({f.bookmarkCount})</button></li>
            ))}
          </ul>
          {folders.status === 'error' && <p className="notice error" role="alert">Couldn't load your folders.</p>}
          <NewFolder onCreated={reload} />
        </nav>

        <section aria-label={title}>
          <h2>{title}</h2>
          {current && <FolderTools key={current.id} folder={current} onChanged={reload} onDeleted={async () => { go(''); await reload(); }} />}
          {list.status === 'loading' && <p className="muted">Loading…</p>}
          {list.status === 'error' && (
            <div className="notice error" role="alert">
              <p>Couldn't load your saved posts. {list.message}</p>
              <button type="button" className="btn" onClick={reload}>Try again</button>
            </div>
          )}
          {list.status === 'ok' && list.items.length === 0 && (
            <p className="muted">Nothing saved here yet. Open an <Link to="/">interview experience</Link> and choose “Save post”.</p>
          )}
          {list.status === 'ok' && list.items.length > 0 && (
            <ul className="saved-items" aria-label="Saved posts">
              {list.items.map((item) => <Saved key={item.id} item={item} folders={folders.items} onChanged={reload} />)}
            </ul>
          )}
          {list.status === 'ok' && (page > 1 || list.hasNext) && (
            <nav className="pager" aria-label="Pages">
              <button type="button" className="btn" disabled={page <= 1} onClick={() => setParams({ ...(folderId ? { folder: folderId } : {}), ...(page > 2 ? { page: String(page - 1) } : {}) })}>Previous</button>
              <span>Page {page}</span>
              <button type="button" className="btn" disabled={!list.hasNext} onClick={() => setParams({ ...(folderId ? { folder: folderId } : {}), page: String(page + 1) })}>Next</button>
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}
