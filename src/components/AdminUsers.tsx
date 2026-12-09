'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Accounts } from '@/lib/admin';
import { api, SignedOutError } from '@/lib/api-client';
import { DEFAULT_TIMEZONE } from '@/lib/time';
import type { Role } from '@/lib/types';
import { Toast, type ToastState } from './Toast';

const ROLE_LABELS: Record<Role, string> = {
  user: 'Regular user',
  ld: 'L&D member',
  impact: 'Impact member',
  super_admin: 'Super admin',
};
const ROLE_ORDER: Role[] = ['user', 'ld', 'impact', 'super_admin'];
const CONFIRM_MS = 4000;

/** Fixed time zone so the server render and the browser agree (Cairo, as the rest of the app). */
const fmt = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: DEFAULT_TIMEZONE });
};

function RoleSelect({ value, onChange, label, disabled }: { value: Role; onChange: (r: Role) => void; label: string; disabled?: boolean }) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Role)}>
      {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
    </select>
  );
}

export function AdminUsers({ initialData, meId }: { initialData: Accounts; meId: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api<Accounts>('/api/admin/users'),
    initialData,
    refetchInterval: 30_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-users'] });

  const [toast, setToast] = useState<ToastState>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [newRole, setNewRole] = useState<Role>('user');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmKey) return;
    const t = setTimeout(() => setConfirmKey(null), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [confirmKey]);

  const showToast = (msg: string, kind?: 'ok') => {
    setToast({ msg, kind, id: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };
  const onError = (err: Error) => {
    if (err instanceof SignedOutError) window.location.assign('/signin');
    else showToast(err.message);
    void refresh();
  };
  const confirmed = (key: string) => {
    if (confirmKey === key) { setConfirmKey(null); return true; }
    setConfirmKey(key);
    return false;
  };

  const invite = useMutation({
    mutationFn: (v: { email: string; role: Role }) => api<{ email: string }>('/api/admin/users', { method: 'POST', body: v }),
    onSuccess: (inv) => {
      setFormError(null);
      showToast(`Invite saved. ${inv.email} gets this role at first sign-in.`, 'ok');
      void refresh();
    },
    onError: (err) => (err instanceof SignedOutError ? onError(err) : setFormError(err.message)),
  });
  const setRole = useMutation({
    mutationFn: (v: { oid: string; role: Role }) => api(`/api/admin/users/${encodeURIComponent(v.oid)}`, { method: 'PATCH', body: { role: v.role } }),
    onSuccess: () => { showToast('Role updated.', 'ok'); void refresh(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: (oid: string) => api<void>(`/api/admin/users/${encodeURIComponent(oid)}`, { method: 'DELETE' }),
    onSuccess: () => { showToast('Account removed. Their upcoming seats are free again.'); void refresh(); },
    onError,
  });
  const cancel = useMutation({
    mutationFn: (key: string) => api<void>(`/api/admin/invites/${key}`, { method: 'DELETE' }),
    onSuccess: () => { showToast('Invite cancelled.'); void refresh(); },
    onError,
  });

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const email = String(new FormData(form).get('email') ?? '').trim();
    invite.mutate({ email, role: newRole }, { onSuccess: () => form.reset() });
  }

  return (
    <>
      <section className="intro">
        <h1>People and roles<span className="when">Orion Seats admin</span></h1>
        <p className="meta">
          Add an account to give someone a role before they first sign in. Everyone else in Orion can sign in as a regular user.
        </p>
      </section>

      <section className="org" aria-labelledby="addTitle">
        <h2 id="addTitle">Add account</h2>
        <p className="hint">The role applies the first time this person signs in with their Orion Microsoft account.</p>
        <form className="admin-form" onSubmit={submit}>
          <label className="f">Email<input name="email" type="email" required maxLength={254} autoComplete="off" /></label>
          <label className="f">Role<RoleSelect label="Role" value={newRole} onChange={setNewRole} /></label>
          <button className="btn" type="submit" disabled={invite.isPending}>Add account</button>
        </form>
        {formError && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{formError}</p>}
      </section>

      {data.invites.length > 0 && (
        <section className="org" aria-labelledby="invTitle">
          <h2 id="invTitle">Waiting for first sign-in ({data.invites.length})</h2>
          <div className="admin-wrap">
            <table className="admin-table">
              <thead><tr><th>Email</th><th>Role</th><th>Added</th><th /></tr></thead>
              <tbody>
                {data.invites.map((i) => (
                  <tr key={i.key}>
                    <td className="email">{i.email}</td>
                    <td>{ROLE_LABELS[i.role]}</td>
                    <td>{fmt(i.createdAt)}</td>
                    <td>
                      <button type="button" className="linkish" onClick={() => confirmed(`inv:${i.key}`) && cancel.mutate(i.key)}>
                        {confirmKey === `inv:${i.key}` ? 'Confirm cancel' : 'Cancel invite'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="org" aria-labelledby="usersTitle">
        <h2 id="usersTitle">People ({data.users.length})</h2>
        <div className="admin-wrap">
          <table className="admin-table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.oid}>
                  <td>{u.name || 'Someone'}{u.oid === meId && <span className="you">(you)</span>}</td>
                  <td className="email">{u.email}</td>
                  <td>
                    <RoleSelect
                      label={`Role for ${u.name || u.email}`}
                      value={u.role}
                      disabled={setRole.isPending}
                      onChange={(role) => setRole.mutate({ oid: u.oid, role })}
                    />
                  </td>
                  <td>{fmt(u.lastLoginAt)}</td>
                  <td>
                    <button type="button" className="linkish" onClick={() => confirmed(`rm:${u.oid}`) && remove.mutate(u.oid)}>
                      {confirmKey === `rm:${u.oid}` ? 'Confirm remove' : 'Remove'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="sr-only" aria-live="polite">{confirmKey ? 'Press again within 4 seconds to confirm.' : ''}</p>
      <Toast toast={toast} />
    </>
  );
}
