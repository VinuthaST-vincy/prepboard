import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';

export default function AdminNav() {
  const { user } = useAuth();
  return (
    <nav className="sub-nav" aria-label="Moderation">
      <NavLink to="/admin" end>Reports</NavLink>
      <NavLink to="/admin/removed">Removed content</NavLink>
      {user?.role === 'admin' && <NavLink to="/admin/people">People</NavLink>}
    </nav>
  );
}
