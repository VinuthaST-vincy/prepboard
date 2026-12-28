import { Link, NavLink, Outlet } from 'react-router-dom';
import NotificationBell from './NotificationBell.jsx';
import { useAuth } from '../auth/AuthContext.jsx';

export function Layout() {
  const { status, user, logout } = useAuth();
  return (
    <>
      <header className="site-header">
        <Link to="/" className="brand">PrepBoard</Link>
        {status === 'authed' && (
          <nav className="main-nav" aria-label="Main">
            <NavLink to="/" end>Experiences</NavLink>
            <NavLink to="/my-posts">My posts</NavLink>
            <NavLink to="/companies">Companies</NavLink>
            <NavLink to="/questions">Question bank</NavLink>
            <NavLink to="/library">Library</NavLink>
            {(user.role === 'moderator' || user.role === 'admin') && <NavLink to="/admin">Moderation</NavLink>}
          </nav>
        )}
        {status === 'authed' && (
          <div className="who">
            <NotificationBell />
            <span>{user.name}{(user.role === 'moderator' || user.role === 'admin') && <span className="badge">{user.role}</span>}</span>
            <button type="button" className="btn btn-quiet" onClick={logout}>Log out</button>
          </div>
        )}
      </header>
      <Outlet />
    </>
  );
}

/** The centred card used by every login/signup style page. */
export function AuthCard({ title, intro, children, footer }) {
  return (
    <main className="auth-page">
      <section className="card" aria-labelledby="auth-title">
        <h1 id="auth-title">{title}</h1>
        {intro && <p className="intro">{intro}</p>}
        {children}
        {footer && <p className="footer-links">{footer}</p>}
      </section>
    </main>
  );
}
