import type { ReactNode } from 'react';

/** Copy is word for word from the artifact. The status banner and chips render as children. */
export function Intro({ children }: { children?: ReactNode }) {
  return (
    <section className="intro">
      <h1>
        Orion Seats<span className="when">What’s happening at Orion</span>
      </h1>
      <p className="meta">
        Trainings, sports and team activities all year round. Find what’s on and grab your seat before it’s gone.
      </p>
      {children}
    </section>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-hidden="true">
      <span>Plenty of seats</span>
      <i />
      <span>Full</span>
    </div>
  );
}
