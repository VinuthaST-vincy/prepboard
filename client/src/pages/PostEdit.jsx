import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { getPost, updatePost } from '../api/posts.js';
import { fromPost } from '../lib/postForm.js';
import PostForm from '../components/PostForm.jsx';

export default function PostEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let ignore = false;
    getPost(id).then(
      ({ post }) => !ignore && setState({ status: 'ok', post }),
      (error) => !ignore && setState({ status: error.status === 404 ? 'missing' : 'error', message: error.message }),
    );
    return () => {
      ignore = true;
    };
  }, [id]);

  if (state.status === 'loading') return <main className="page"><p className="muted">Loading…</p></main>;
  if (state.status === 'missing') return <main className="center-screen"><h1>Post not found</h1><p><Link to="/">Back to all experiences</Link></p></main>;
  if (state.status === 'error') return <main className="center-screen"><h1>Couldn't load this post</h1><p>{state.message}</p></main>;
  // Only the author edits. The server enforces it too; this just avoids showing a form that cannot save.
  if (!state.post.isMine || state.post.status === 'removed') return <Navigate to={`/posts/${id}`} replace />;

  return (
    <main className="page">
      <h1>Edit your post</h1>
      <PostForm
        initial={fromPost(state.post)}
        editing
        submitLabel="Save changes"
        cancelTo={`/posts/${id}`}
        onSubmit={async (body) => {
          await updatePost(id, body);
          navigate(`/posts/${id}`, { replace: true });
        }}
      />
    </main>
  );
}
