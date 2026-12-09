'use client';

import { useState } from 'react';
import { Legend } from './Intro';
import { Toast, type ToastState } from './Toast';

const STEPS = [
  { title: 'Find an event', text: 'Browse what’s coming up, or filter by L&D, Impact Team or My seats.' },
  { title: 'Reserve a seat', text: 'One click holds your place. You can’t book two events that overlap.' },
  { title: 'Cancel any time', text: 'Plans changed? Cancel your seat so someone else can take it.' },
];

export function WelcomeClient({ firstName }: { firstName: string }) {
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);

  async function done() {
    setBusy(true);
    try {
      const res = await fetch('/api/me/onboarded', { method: 'POST' });
      if (res.status === 401) return window.location.assign('/signin');
      if (!res.ok) throw new Error();
      window.location.assign('/');
    } catch {
      setToast({ msg: 'That didn’t save. Check your connection and try again.', id: Date.now() });
      setBusy(false);
    }
  }

  return (
    <>
      <section className="intro welcome">
        <h1>
          {`Welcome, ${firstName}`}
          <span className="when">Orion Seats</span>
        </h1>
        <p className="meta">Orion Seats is where you find and book L&amp;D trainings and Impact Team activities.</p>
      </section>

      <ol className="welcome-steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className="welcome-step">
            <span className="num" aria-hidden="true">{i + 1}</span>
            <h2>{s.title}</h2>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>

      <section className="welcome-legend">
        <p>Each event’s seats are coloured by how full it is.</p>
        <Legend />
      </section>

      <button type="button" className="btn" onClick={done} disabled={busy}>Show me what’s on</button>
      <Toast toast={toast} />
    </>
  );
}
