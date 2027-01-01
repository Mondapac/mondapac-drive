import { Banner } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { BookForm } from '../../../../src/merchant-portal/book-form.tsx';
import { EMPTY_BOOKING, prefillOf } from '../../../../src/merchant-portal/booking.ts';
import { PortalPage } from '../../../../src/merchant-portal/page.tsx';
import { UUID } from '../../../../src/merchant-portal/query.ts';
import type { Delivery } from '../../../../src/merchant-portal/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.book');
  return { title: t('title') };
}

export default async function MerchantBookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('merchantPortal.book');
  const { again } = await searchParams;
  const pastId = typeof again === 'string' && UUID.test(again) ? again : null;
  return (
    <PortalPage
      screen="book"
      title={t('title')}
      intro={t('intro')}
      render={async ({ session, me }) => {
        let initial = EMPTY_BOOKING;
        let failed = false;
        if (pastId !== null) {
          // "Book again" books nothing: it answers the new booking's body for the form.
          const read = await serverGet<Partial<Delivery>>(
            `merchant-portal/deliveries/${pastId}/book-again`,
            { post: { body: {}, csrfToken: session.csrfToken } },
          );
          if (read.kind === 'ok') initial = prefillOf(read.body);
          else failed = true;
        }
        return (
          <>
            {failed ? (
              <div className="mb-4">
                <Banner tone="attention">{t('again-failed')}</Banner>
              </div>
            ) : null}
            <BookForm
              key={pastId ?? 'new'}
              initial={initial}
              scheduled={me.features.scheduledOrders}
              csrfToken={session.csrfToken}
            />
          </>
        );
      }}
    />
  );
}
