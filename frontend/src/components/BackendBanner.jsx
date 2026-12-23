import React, { useEffect, useState } from 'react';
import { pingBackend } from '../api';
import { AlertCircle } from 'lucide-react';

// Shows a banner while the backend is unreachable (e.g. a free host that is still waking up),
// keeps retrying in the background, and disappears once the backend answers.
const BackendBanner = () => {
  const [down, setDown] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [dbProblem, setDbProblem] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer;

    const check = async () => {
      try {
        await pingBackend();
        if (cancelled) return;
        // Recovered: reload once so pages that failed while the backend was asleep load their data.
        setDown(prev => {
          if (prev) window.location.reload();
          return false;
        });
      } catch (err) {
        if (cancelled) return;
        setDbProblem(err.kind === 'database');
        setDown(true);
        setAttempts(n => n + 1);
        timer = setTimeout(check, 6000);
      }
    };

    check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  if (!down) return null;

  return (
    <div style={{
      background: 'var(--warning-soft)', color: 'var(--warning)',
      border: '1px solid color-mix(in srgb, var(--warning) 35%, transparent)', borderRadius: 'var(--radius-md)',
      padding: '0.75rem 1.25rem', marginBottom: '1.25rem',
      display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.9rem',
    }}>
      <AlertCircle size={18} />
      <span>
        {dbProblem
          ? 'The server is running but cannot reach its database. If you use a free hosted database it may have been paused: open its dashboard and restore it.'
          : 'The server is not responding yet. Free hosting can take a minute or two to wake up.'}
        {attempts > 1 ? ` (retrying… attempt ${attempts})` : ''} This page will reload automatically when it is ready.
      </span>
    </div>
  );
};

export default BackendBanner;
