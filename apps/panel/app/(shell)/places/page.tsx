import { Button, LinkButton, LoadError, TextField } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { PlacesTable } from '../../../src/places/places-table.tsx';
import {
  parsePlaceQuery,
  placesApiPath,
  placesHref,
  SEARCH_MAX,
} from '../../../src/places/query.ts';
import { PLACE_KEYS, type PlaceList } from '../../../src/places/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('places.title') };
}

/**
 * Address memory (package 94, `places.place.view`): the addresses couriers have added something
 * to, searched by address or postcode. Search and page live in the URL (a GET form, no script).
 */
export default async function PlacesPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('places.title');
  if (!session.permissionKeys.includes(PLACE_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="places" />
      </AdminShell>
    );
  }
  const query = parsePlaceQuery(await searchParams);
  const result = await serverGet<PlaceList>(placesApiPath(query));
  if (result.kind === 'signed-out') redirect('/session-ended');
  const zone = await getTimeZone();
  return (
    <AdminShell session={session} activeId="places" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('places.intro')}</p>
      </div>
      <form
        method="get"
        action="/places"
        role="search"
        className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div className="sm:flex-1">
          <TextField
            name="q"
            type="search"
            label={t('places.search.label')}
            defaultValue={query.q ?? ''}
            maxLength={SEARCH_MAX}
            autoComplete="off"
          />
        </div>
        <Button type="submit" variant="primary">
          {t('places.search.submit')}
        </Button>
      </form>
      {result.kind === 'ok' ? (
        <>
          <PlacesTable places={result.body.items} searching={query.q !== null} zone={zone} />
          {query.after === null && result.body.nextCursor === null ? null : (
            <nav className="mt-4 flex flex-wrap gap-3" aria-label={t('places.pages.label')}>
              {query.after === null ? null : (
                <LinkButton variant="secondary" href={placesHref({ ...query, after: null })}>
                  {t('places.pages.first')}
                </LinkButton>
              )}
              {result.body.nextCursor === null ? null : (
                <LinkButton
                  variant="secondary"
                  href={placesHref({ ...query, after: result.body.nextCursor })}
                >
                  {t('places.pages.next')}
                </LinkButton>
              )}
            </nav>
          )}
        </>
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      )}
    </AdminShell>
  );
}
