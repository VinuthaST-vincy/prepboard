import { useCallback, useId, useRef, useState } from 'react';
import { ApiError } from '../api/http.js';

/**
 * Labelled input with its error wired up for screen readers (aria-invalid, aria-describedby).
 * Pass `error` to show a message under the field.
 */
export function Field({ label, error, hint, type = 'text', ...props }) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy} {...props} />
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="error" id={`${id}-err`}>{error}</p>}
    </div>
  );
}

const describe = (id, hint, error) => [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;

/** Multi-line text with the same label/error wiring as Field. */
export function TextArea({ label, error, hint, rows = 4, ...props }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} rows={rows} aria-invalid={error ? 'true' : undefined} aria-describedby={describe(id, hint, error)} {...props} />
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="error" id={`${id}-err`}>{error}</p>}
    </div>
  );
}

/** A dropdown. Pass the <option>s as children. */
export function Select({ label, error, hint, children, ...props }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} aria-invalid={error ? 'true' : undefined} aria-describedby={describe(id, hint, error)} {...props}>
        {children}
      </select>
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="error" id={`${id}-err`}>{error}</p>}
    </div>
  );
}

/** A tick box with its label on the right. */
export function Checkbox({ label, hint, ...props }) {
  const id = useId();
  return (
    <div className="field check">
      <input id={id} type="checkbox" aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

/** A message that is announced when it appears. Renders nothing when empty. */
export function Notice({ kind = 'info', children }) {
  if (!children) return null;
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

/**
 * Runs an async submit handler with: a pending flag (blocks double submits), a form-level error, and
 * per-field errors taken from the server's validation details ({ path, message }).
 * The handler may throw an ApiError; anything else becomes a generic message.
 */
export function useSubmit(handler) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const busy = useRef(false); // a ref, so two quick clicks in the same tick cannot both pass

  const run = useCallback(
    async (event) => {
      event?.preventDefault?.();
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      setError('');
      setFieldErrors({});
      try {
        await handler();
      } catch (err) {
        if (err instanceof ApiError) {
          const fields = {};
          for (const d of err.details ?? []) if (d?.path && !fields[d.path]) fields[d.path] = d.message;
          setFieldErrors(fields);
          // If the details already explain it, show the short general message once; otherwise the message itself.
          setError(Object.keys(fields).length ? 'Please fix the highlighted fields.' : err.message);
        } else {
          setError('Something went wrong. Please try again.');
        }
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [handler],
  );

  return { run, pending, error, fieldErrors, setError };
}

// Client-side checks are a courtesy that saves a round trip. The server repeats every one of them.
export const emailLooksValid = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const passwordProblem = (v) => {
  if (v.length < 8) return 'Use at least 8 characters';
  if (v.length > 64) return 'Use at most 64 characters';
  if (!/[A-Za-z]/.test(v)) return 'Include at least one letter';
  if (!/\d/.test(v)) return 'Include at least one number';
  return '';
};
export const codeLooksValid = (v) => /^\d{6}$/.test(v.trim());
