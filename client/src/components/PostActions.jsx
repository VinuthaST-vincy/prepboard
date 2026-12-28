import { useEffect, useState } from 'react';
import { reportPost } from '../api/comments.js';
import { deleteBookmark, listFolders, markHelpful, savePost, unmarkHelpful } from '../api/library.js';
import { Notice } from './form.jsx';
import ReportForm from './ReportForm.jsx';

/** Helpful, save-to-folder and report, for one post. Staff and the author do not need "report". */
export default function PostActions({ post }) {
  const [helpful, setHelpful] = useState({ on: Boolean(post.isHelpful), count: post.helpfulCount });
  const [marks, setMarks] = useState(post.myBookmarks ?? []);
  const [folders, setFolders] = useState([]);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    let ignore = false;
    listFolders().then((r) => !ignore && setFolders(r.items), () => {}); // folders are a nicety: without them, save to Unsorted
    return () => {
      ignore = true;
    };
  }, []);

  const guard = async (work) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleHelpful = () =>
    guard(async () => {
      const r = helpful.on ? await unmarkHelpful(post.id) : await markHelpful(post.id);
      setHelpful({ on: r.isHelpful, count: r.helpfulCount });
    });

  const save = () =>
    guard(async () => {
      const { bookmark } = await savePost(post.id, target ? { folderId: target } : {});
      setMarks((m) => (m.some((x) => x.id === bookmark.id) ? m : [...m, { id: bookmark.id, folderId: bookmark.folderId }]));
    });

  const unsave = (mark) =>
    guard(async () => {
      await deleteBookmark(mark.id);
      setMarks((m) => m.filter((x) => x.id !== mark.id));
    });

  const folderName = (mark) => (mark.folderId ? folders.find((f) => f.id === mark.folderId)?.name ?? 'a folder' : 'Unsorted');

  return (
    <section className="card actions" aria-label="Helpful, save and report">
      <button type="button" className={`btn${helpful.on ? ' btn-on' : ''}`} aria-pressed={helpful.on} onClick={toggleHelpful} disabled={busy}>
        {helpful.on ? 'Marked helpful' : 'Mark as helpful'} · {helpful.count}
      </button>

      <div className="save-row">
        <label htmlFor="save-target">Save to</label>
        <select id="save-target" value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
          <option value="">Unsorted</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <button type="button" className="btn" onClick={save} disabled={busy}>Save post</button>
      </div>

      {marks.length > 0 && (
        <ul className="saved-list" aria-label="Where this post is saved">
          {marks.map((m) => (
            <li key={m.id}>
              Saved in {folderName(m)}{' '}
              <button type="button" className="btn btn-quiet" onClick={() => unsave(m)} disabled={busy} aria-label={`Remove from ${folderName(m)}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}

      {!post.isMine && !reporting && (
        <button type="button" className="btn btn-quiet" onClick={() => setReporting(true)}>Report this post</button>
      )}
      {reporting && <ReportForm label="this post" send={(body) => reportPost(post.id, body)} onClose={() => setReporting(false)} />}
      <Notice kind="error">{error}</Notice>
    </section>
  );
}
