import { Banner } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';

/** Shown while the public API is switched off in settings: every v1 call is refused. */
export async function ApiOffBanner() {
  const t = await getTranslations('api-clients.off');
  return (
    <div className="mb-4">
      <Banner tone="attention" title={t('title')}>
        <p>{t('body')}</p>
        <a
          className="inline-flex min-h-12 items-center font-medium text-link underline"
          href="/settings/merchant-api"
        >
          {t('action')}
        </a>
      </Banner>
    </div>
  );
}
