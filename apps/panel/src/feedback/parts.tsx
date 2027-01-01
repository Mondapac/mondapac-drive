import { useTranslations } from 'next-intl';
import { shortId } from '../shared/short-id.ts';

/** A score as five stars, with the number in words for those who cannot see them. */
export function Stars({ score }: { readonly score: number }) {
  const t = useTranslations('feedback');
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" dir="ltr" className="tracking-widest text-fg">
        {'★'.repeat(score)}
        <span className="text-fg-muted">{'☆'.repeat(5 - score)}</span>
      </span>
      <span className="text-sm font-semibold tabular-nums">{t('score', { score })}</span>
    </span>
  );
}

/** A stored code as words: the panel's own label when it has one, else the code itself. */
export function useCodeLabel(group: 'tag' | 'problem-type'): (code: string) => string {
  const t = useTranslations('feedback');
  return (code) => (t.has(`${group}.${code}`) ? t(`${group}.${code}`) : code.replaceAll('-', ' '));
}

export type Names = Readonly<Record<string, string>>;

/** The courier's name, or a short id; opens their ratings (feedback holds account ids). */
export function CourierLink({ id, names }: { readonly id: string; readonly names: Names }) {
  return (
    <a className="font-medium text-link underline" href={`/feedback?tab=ratings&courier=${id}`}>
      {names[id] ?? shortId(id)}
    </a>
  );
}

export function DeliveryLink({ id }: { readonly id: string }) {
  const t = useTranslations('feedback');
  return (
    <a className="font-medium text-link underline" href={`/deliveries/${id}`}>
      {t('delivery-link', { id: shortId(id) })}
    </a>
  );
}
