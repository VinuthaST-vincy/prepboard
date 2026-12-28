import { useState } from 'react';
import { Notice, Select, TextArea, useSubmit } from './form.jsx';

export const REPORT_REASONS = [
  ['spam', 'Spam or advertising'],
  ['abusive', 'Abusive or harassing'],
  ['misleading', 'Misleading or fake'],
  ['privacy', 'Shares private information'],
  ['other', 'Something else'],
];

/** Asks why, sends it with `send({ reason, detail? })`, and says thanks. `label` names what is reported. */
export default function ReportForm({ label, send, onClose }) {
  const [reason, setReason] = useState('spam');
  const [detail, setDetail] = useState('');
  const [done, setDone] = useState(false);
  const [local, setLocal] = useState('');
  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    setLocal('');
    if (reason === 'other' && detail.trim().length < 5) {
      setLocal('Please say what is wrong (at least 5 characters)');
      return;
    }
    await send({ reason, ...(detail.trim() ? { detail: detail.trim() } : {}) });
    setDone(true);
  });

  if (done) {
    return (
      <div className="notice info" role="status">
        <p>Thanks. A moderator will look at it. You may not hear back, but every report is read.</p>
        <button type="button" className="btn btn-quiet" onClick={onClose}>Close</button>
      </div>
    );
  }
  return (
    <form className="card report-form" onSubmit={run} aria-label={`Report ${label}`} noValidate>
      <Select label="What is wrong?" value={reason} onChange={(e) => setReason(e.target.value)}>
        {REPORT_REASONS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </Select>
      <TextArea label="Details (optional)" rows={3} maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)} error={local || fieldErrors.detail} />
      <Notice kind="error">{error}</Notice>
      <button type="submit" className="btn btn-danger" disabled={pending}>{pending ? 'Sending…' : 'Send report'}</button>
      <button type="button" className="btn btn-quiet" onClick={onClose} disabled={pending}>Cancel</button>
    </form>
  );
}
