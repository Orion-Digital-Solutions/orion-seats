import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Orion logo with the artifact's light/dark switching (--logo-light / --logo-dark).
 * Uses public/logo-light.png and public/logo-dark.png; while a file is missing,
 * that slot falls back to the artifact's text wordmark.
 */
const VARIANTS = [
  { file: 'logo-light.png', cls: 'on-light' },
  { file: 'logo-dark.png', cls: 'on-dark' },
] as const;

const hasPublicFile = (file: string) => existsSync(path.join(process.cwd(), 'public', file));

export function Logo() {
  return (
    <div className="brand">
      {VARIANTS.map(({ file, cls }) =>
        hasPublicFile(file) ? (
          // Plain <img>: static asset, fixed 30px height via .logo, no optimisation needed.
          // eslint-disable-next-line @next/next/no-img-element
          <img key={cls} className={`logo ${cls}`} src={`/${file}`} alt="Orion" />
        ) : (
          <span key={cls} className={`wordmark ${cls}`}>Orion</span>
        ),
      )}
    </div>
  );
}
