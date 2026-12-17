'use client';

import { Card, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type { AiState } from './ai-state.ts';

/** One approved route as the AI status lists it (package 85). */
export interface AiRouteOption {
  readonly id: string;
  readonly route: string;
  readonly model: string;
  /** Where the route processes the data, in words. */
  readonly location: string;
  readonly inMarketRegion: boolean;
}

/**
 * Settings > AI's structured part (handoff 84, package 85): each capability's switch, day cap and
 * routes to try in order (provider, route and fallback), the models of a capability without
 * routes of its own, and which route kinds may process data outside the Market's regions, each
 * shown with where its routes process the data. Everything comes from the approved catalogue:
 * the panel never types a model id or a host.
 */
export function AiEditor({
  value,
  onChange,
  families,
  routes,
  disabled,
  errors,
}: {
  readonly value: AiState;
  readonly onChange: (next: AiState) => void;
  /** The catalogue's model families (from the AI status). */
  readonly families: readonly string[];
  /** The catalogue's routes (from the AI status). */
  readonly routes: readonly AiRouteOption[];
  readonly disabled: boolean;
  readonly errors: Readonly<Record<string, string | undefined>>;
}) {
  const t = useTranslations();
  const known = (id: string) =>
    t.has(`settings.ai.capability.${id}`) ? t(`settings.ai.capability.${id}`) : id;
  const routeName = (kind: string) =>
    t.has(`settings.ai.route.${kind}`) ? t(`settings.ai.route.${kind}`) : kind;
  const routeLabel = (id: string) => {
    const route = routes.find((option) => option.id === id);
    return route === undefined
      ? id
      : t('settings.ai.route-option', {
          model: route.model,
          route: routeName(route.route),
          location: route.location,
        });
  };
  const kinds = Object.keys(value.outside);
  return (
    <>
      <Card title={t('settings.card.ai-capabilities')}>
        <div className="flex flex-col gap-5">
          <p className="text-sm text-fg-muted">{t('settings.ai.capabilities-help')}</p>
          {Object.keys(value.on).map((id) => (
            <div key={id} className="flex flex-col gap-3 border-b border-line pb-4 last:border-0">
              <CheckboxRow
                label={known(id)}
                {...(t.has(`settings.ai.about.${id}`)
                  ? { help: t(`settings.ai.about.${id}`) }
                  : {})}
                checked={value.on[id] === true}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...value, on: { ...value.on, [id]: event.target.checked } })
                }
              />
              <TextField
                label={t('settings.ai.day-cap')}
                help={t('settings.ai.day-cap-help')}
                inputMode="decimal"
                value={value.day[id] ?? ''}
                disabled={disabled}
                error={errors.capabilityDay}
                onChange={(event) =>
                  onChange({ ...value, day: { ...value.day, [id]: event.target.value } })
                }
              />
              <div className="flex flex-col gap-2">
                <p className="text-sm text-fg-muted">{t('settings.ai.routes-help')}</p>
                {(value.routes[id] ?? []).map((chosen, index) => (
                  <Select
                    key={index}
                    label={t(index === 0 ? 'settings.ai.route-first' : 'settings.ai.route-next', {
                      n: String(index + 1),
                    })}
                    value={chosen}
                    disabled={disabled}
                    error={index === 0 ? errors.routes : undefined}
                    onChange={(event) => {
                      const list = [...(value.routes[id] ?? [])];
                      list[index] = event.target.value;
                      onChange({ ...value, routes: { ...value.routes, [id]: list } });
                    }}
                    options={[
                      { value: '', label: t('settings.ai.route-none') },
                      ...[
                        ...new Set([
                          ...routes.map((route) => route.id),
                          ...(chosen === '' ? [] : [chosen]),
                        ]),
                      ].map((routeId) => ({ value: routeId, label: routeLabel(routeId) })),
                    ]}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card title={t('settings.card.ai-residency')}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-muted">{t('settings.ai.outside-help')}</p>
          {kinds.map((kind) => {
            const own = routes.filter((route) => route.route === kind);
            const inside = [...new Set(own.filter((r) => r.inMarketRegion).map((r) => r.location))];
            const outside = [
              ...new Set(own.filter((r) => !r.inMarketRegion).map((r) => r.location)),
            ];
            return (
              <div key={kind} className="flex flex-col gap-1">
                <CheckboxRow
                  label={t('settings.ai.outside-allow', { route: routeName(kind) })}
                  help={t('settings.ai.outside-where', {
                    inside: inside.length > 0 ? inside.join(', ') : t('settings.ai.none'),
                    outside: outside.length > 0 ? outside.join(', ') : t('settings.ai.none'),
                  })}
                  checked={value.outside[kind] === true}
                  disabled={disabled || outside.length === 0}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      outside: { ...value.outside, [kind]: event.target.checked },
                    })
                  }
                />
              </div>
            );
          })}
        </div>
      </Card>
      <Card title={t('settings.card.ai-models')}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-muted">{t('settings.ai.models-help')}</p>
          {value.models.map((model, index) => (
            <Select
              key={index}
              label={t(index === 0 ? 'settings.ai.model-first' : 'settings.ai.model-next', {
                n: String(index + 1),
              })}
              value={model}
              disabled={disabled}
              error={index === 0 ? errors.models : undefined}
              onChange={(event) => {
                const models = [...value.models];
                models[index] = event.target.value;
                onChange({ ...value, models });
              }}
              options={[
                { value: '', label: t('settings.ai.model-none') },
                ...[...new Set([...families, ...(model === '' ? [] : [model])])].map((family) => ({
                  value: family,
                  label: family,
                })),
              ]}
            />
          ))}
        </div>
      </Card>
    </>
  );
}
