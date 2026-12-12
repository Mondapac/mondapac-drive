'use client';

import { Icon, TopbarIconButton, badgeText, type IconName } from '@mondapac-drive/ui';
import { useEffect, useId, useRef, useState } from 'react';

export interface AlertRow {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  readonly count: number;
  readonly href: string;
  readonly critical: boolean;
}

/**
 * The bell in the top bar (package 72, as the mockup): what needs someone now, each row a link to
 * its list. The badge is the number of rows with something waiting; the rows come from the same
 * reads as the Inbox counts, so the bell and the menu agree.
 */
export function AlertsMenu({
  rows,
  labels,
}: {
  readonly rows: readonly AlertRow[];
  readonly labels: {
    readonly button: string;
    readonly title: string;
    readonly intro: string;
    readonly none: string;
  };
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const waiting = rows.filter((row) => row.count > 0);
  const critical = waiting.some((row) => row.critical);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <TopbarIconButton
        label={labels.button}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        badge={
          waiting.length === 0 ? undefined : (
            <span
              className={`absolute -end-0.5 -top-0.5 min-w-4 rounded-full px-1 text-center text-[0.6875rem] font-semibold leading-4 ${critical ? 'bg-critical-solid text-on-accent' : 'bg-accent text-on-accent'}`}
            >
              {badgeText(waiting.length)}
            </span>
          )
        }
      >
        <Icon name="bell" />
      </TopbarIconButton>
      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label={labels.title}
          className="absolute end-0 top-full z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-line bg-surface shadow-(--mp-shadow-elevation-floating)"
        >
          <div className="border-b border-line px-4 py-3">
            <p className="font-semibold text-fg">{labels.title}</p>
            <p className="text-sm text-fg-muted">{labels.intro}</p>
          </div>
          {waiting.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-fg-muted">{labels.none}</p>
          ) : (
            <ul className="divide-y divide-line-row">
              {waiting.map((row) => (
                <li key={row.id}>
                  <a
                    href={row.href}
                    className="flex min-h-12 items-center gap-3 px-4 py-2 text-sm text-fg hover:bg-muted"
                  >
                    <Icon
                      name={row.icon}
                      className={row.critical ? 'text-critical-fg' : 'text-icon'}
                    />
                    <span className="min-w-0 flex-1">{row.label}</span>
                    <span
                      className={`rounded-full px-2 text-xs font-semibold leading-5 ${row.critical ? 'bg-critical-bg text-critical-fg' : 'bg-info-bg text-info-fg'}`}
                    >
                      {badgeText(row.count)}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
