import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CHANGED_EVENT, unreadCount } from '../api/notifications.js';

export const POLL_MS = 60_000;

/**
 * The bell in the header: a count that refreshes about once a minute while the tab is visible, when
 * the tab comes back, and when the notifications page changes something. A failed check is ignored
 * (the old number stays); a bell must never get in the way.
 */
export default function NotificationBell() {
  const [count, setCount] = useState(0);

  const refresh = useCallback(() => {
    unreadCount().then(
      (r) => typeof r?.unreadCount === 'number' && setCount(r.unreadCount),
      () => {},
    );
  }, []);

  useEffect(() => {
    refresh();
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const timer = setInterval(() => visible() && refresh(), POLL_MS);
    const onVisible = () => visible() && refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(CHANGED_EVENT, refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(CHANGED_EVENT, refresh);
    };
  }, [refresh]);

  const label = count > 0 ? `Notifications, ${count} unread` : 'Notifications';
  return (
    <Link to="/notifications" className="bell" aria-label={label}>
      <span aria-hidden="true">Notifications</span>
      {count > 0 && <span className="bell-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </Link>
  );
}
