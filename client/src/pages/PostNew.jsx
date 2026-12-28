import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPost } from '../api/posts.js';
import { emptyPost } from '../lib/postForm.js';
import PostForm from '../components/PostForm.jsx';

export default function PostNew() {
  const navigate = useNavigate();
  const initial = useMemo(() => emptyPost(), []);
  return (
    <main className="page">
      <h1>Share your interview experience</h1>
      <p className="muted">Real details help the next student prepare. Please do not include other people's personal information.</p>
      <PostForm
        initial={initial}
        submitLabel="Publish post"
        cancelTo="/"
        onSubmit={async (body) => {
          const { post } = await createPost(body);
          navigate(`/posts/${post.id}`, { replace: true });
        }}
      />
    </main>
  );
}
