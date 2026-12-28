import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';

function Splash({ children }) {
  return (
    <main className="center-screen" aria-live="polite">
      {children}
    </main>
  );
}

/** Pages that need a login. Anonymous visitors are sent to /login and returned here afterwards. */
export function RequireAuth() {
  const { status, retry } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <Splash><p>Loading…</p></Splash>;
  if (status === 'unavailable') {
    return (
      <Splash>
        <h1>Can't reach PrepBoard</h1>
        <p>Check your connection, then try again.</p>
        <button type="button" className="btn" onClick={retry}>Try again</button>
      </Splash>
    );
  }
  if (status === 'anon') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/** Login, signup and reset pages: a logged-in person has no business here, so send them home. */
export function PublicOnly() {
  const { status } = useAuth();
  if (status === 'loading') return <Splash><p>Loading…</p></Splash>;
  if (status === 'authed') return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * Staff-only pages. The server is the real gate (these screens only ever show what it returns),
 * so this just avoids showing a student a page of errors.
 */
export function RequireRole({ roles }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) {
    return (
      <Splash>
        <h1>You don't have access to this page</h1>
        <p>It is for moderators{roles.length === 1 ? ' only' : ' and admins'}.</p>
        <a href="/">Back to the experiences</a>
      </Splash>
    );
  }
  return <Outlet />;
}
