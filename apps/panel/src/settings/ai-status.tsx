import { Badge, Card } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { displayOf } from './units.ts';

/** GET settings/admin/ai/status (apps/api settings contracts `AiStatus`); never a key. */
export interface AiStatus {
  readonly killSwitch: boolean;
  readonly keys: Readonly<Record<string, boolean>>;
  readonly models: readonly { readonly family: string; readonly problem: string | null }[];
  /** Every approved route, where it processes data and why it cannot run now (package 85). */
  readonly routes: readonly {
    readonly id: string;
    readonly provider: string;
    readonly route: string;
    readonly family: string;
    readonly model: string;
    readonly location: string;
    readonly inMarketRegion: boolean;
    readonly problem: string | null;
  }[];
  readonly capabilities: readonly {
    readonly id: string;
    readonly dataCategories: readonly string[];
    readonly on: boolean;
    readonly reason: string | null;
  }[];
  readonly spend: {
    readonly marketDayMicroUsd: number;
    readonly marketMonthMicroUsd: number;
    readonly capabilityDayMicroUsd: Readonly<Record<string, number>>;
  };
}

const usd = (value: number) => `US$${String(displayOf('usd', value, 'USD'))}`;

/**
 * Settings > AI's read-only state (handoff 84): the server's kill switch and which route keys are
 * set, each model's readiness in this Market, each route's processing location and readiness, each capability's status with why it is off, and
 * what is held or spent today and this month.
 */
export async function AiStatusCard({ status }: { readonly status: AiStatus | null }) {
  const t = await getTranslations();
  const label = (key: string, fallback: string) => (t.has(key) ? t(key) : fallback);
  if (status === null) {
    return (
      <Card title={t('settings.ai.status.title')}>
        <p className="text-sm text-fg-muted">{t('settings.ai.status.unavailable')}</p>
      </Card>
    );
  }
  return (
    <Card title={t('settings.ai.status.title')}>
      <div className="flex flex-col gap-4 text-sm">
        {status.killSwitch ? (
          <p className="font-medium">{t('settings.ai.status.kill-switch')}</p>
        ) : null}
        <div className="flex flex-col gap-1">
          <h3 className="font-medium">{t('settings.ai.status.keys')}</h3>
          <ul className="flex flex-wrap gap-2">
            {Object.entries(status.keys).map(([route, set]) => (
              <li key={route}>
                <Badge tone={set ? 'success' : 'neutral'}>
                  {label(`settings.ai.route.${route}`, route)}:{' '}
                  {t(set ? 'settings.ai.status.key-set' : 'settings.ai.status.key-missing')}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-1">
          <h3 className="font-medium">{t('settings.ai.status.models')}</h3>
          <ul className="flex flex-col gap-1">
            {status.models.map((model) => (
              <li key={model.family} className="flex flex-wrap items-center gap-2">
                <span>{model.family}</span>
                <Badge tone={model.problem === null ? 'success' : 'attention'}>
                  {model.problem === null
                    ? t('settings.ai.status.ready')
                    : label(`settings.ai.problem.${model.problem}`, model.problem)}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-1">
          <h3 className="font-medium">{t('settings.ai.status.routes')}</h3>
          <ul className="flex flex-col gap-1">
            {status.routes.map((route) => (
              <li key={route.id} className="flex flex-wrap items-center gap-2">
                <span>
                  {route.model} · {label(`settings.ai.route.${route.route}`, route.route)}
                </span>
                <Badge tone={route.inMarketRegion ? 'success' : 'attention'}>
                  {t(
                    route.inMarketRegion
                      ? 'settings.ai.status.processed-in'
                      : 'settings.ai.status.processed-outside',
                    { location: route.location },
                  )}
                </Badge>
                <Badge tone={route.problem === null ? 'success' : 'neutral'}>
                  {route.problem === null
                    ? t('settings.ai.status.ready')
                    : label(`settings.ai.problem.${route.problem}`, route.problem)}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-1">
          <h3 className="font-medium">{t('settings.ai.status.capabilities')}</h3>
          <ul className="flex flex-col gap-1">
            {status.capabilities.map((capability) => (
              <li key={capability.id} className="flex flex-wrap items-center gap-2">
                <span>{label(`settings.ai.capability.${capability.id}`, capability.id)}</span>
                <Badge tone={capability.on ? 'success' : 'neutral'}>
                  {capability.on
                    ? t('settings.ai.status.on')
                    : label(
                        `settings.ai.reason.${capability.reason ?? 'off'}`,
                        t('settings.ai.status.off'),
                      )}
                </Badge>
                <span className="text-fg-muted">
                  {t('settings.ai.status.spent-today', {
                    amount: usd(status.spend.capabilityDayMicroUsd[capability.id] ?? 0),
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-fg-muted">
          {t('settings.ai.status.spend', {
            day: usd(status.spend.marketDayMicroUsd),
            month: usd(status.spend.marketMonthMicroUsd),
          })}
        </p>
        <p className="text-fg-muted">{t('settings.ai.status.data')}</p>
      </div>
    </Card>
  );
}
