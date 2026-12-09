'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

const Ctx = createContext<{ open: boolean; setOpen: (v: boolean) => void }>({ open: false, setOpen: () => {} });

/** Shares the Organizer tools open/closed state between the header button and the panel. */
export function OrganizerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Ctx.Provider value={{ open, setOpen }}>{children}</Ctx.Provider>;
}

export const useOrganizer = () => useContext(Ctx);

/** Header button. The server renders it only when can(user, 'organizer.panel'). */
export function OrganizerToggle() {
  const { open, setOpen } = useOrganizer();
  return (
    <button type="button" className="btn quiet small" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Hide organizer tools' : 'Organizer tools'}
    </button>
  );
}
