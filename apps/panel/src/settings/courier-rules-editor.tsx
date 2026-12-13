'use client';

import { Card, CheckboxRow } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

// The courier rules (settings section `courier-rules`, two admins): the vehicle types couriers
// may register, and the documents the Market requires. The rows are the file's documents and any
// the change in force names; a document that is not required is left out of the value. The API
// checks the Market rules again (types of the rate card, each document once, the business id
// document kept).

export const VEHICLE_TYPES_PATH = 'fleet.vehicleTypes';
export const DOCUMENTS_PATH = 'fleet.documents';
export const EMPLOYMENT_TYPES = ['employee', 'contractor'] as const;

export interface DocumentRow {
  readonly type: string;
  readonly required: boolean;
  readonly perVehicle: boolean;
  readonly expires: boolean;
  readonly coldChainOnly: boolean;
  /** Empty: every vehicle type. */
  readonly vehicleTypes: readonly string[];
  /** Empty: both employment types. */
  readonly employmentTypes: readonly string[];
}

export interface CourierRules {
  readonly vehicleTypes: readonly string[];
  readonly documents: readonly DocumentRow[];
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

interface StoredDocument {
  readonly type: string;
  readonly perVehicle: boolean;
  readonly expires: boolean;
  readonly coldChainOnly: boolean;
  readonly vehicleTypes?: readonly string[];
  readonly employmentTypes?: readonly string[];
}

function documentsOf(value: unknown): StoredDocument[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = item as Partial<Record<keyof StoredDocument, unknown>> | null;
    if (row === null || typeof row !== 'object' || typeof row.type !== 'string') return [];
    return [
      {
        type: row.type,
        perVehicle: row.perVehicle === true,
        expires: row.expires === true,
        coldChainOnly: row.coldChainOnly === true,
        ...(Array.isArray(row.vehicleTypes) ? { vehicleTypes: strings(row.vehicleTypes) } : {}),
        ...(Array.isArray(row.employmentTypes)
          ? { employmentTypes: strings(row.employmentTypes) }
          : {}),
      },
    ];
  });
}

/** The editor's state for a value, over the file's documents (so a dropped one can come back). */
export function courierRulesFrom(value: unknown, defaults: unknown): CourierRules {
  const current = value as { vehicleTypes?: unknown; documents?: unknown } | null;
  const base = defaults as { vehicleTypes?: unknown; documents?: unknown } | null;
  const inForce = documentsOf(current?.documents);
  const all = [...inForce];
  for (const document of documentsOf(base?.documents)) {
    if (!all.some((row) => row.type === document.type)) all.push(document);
  }
  return {
    vehicleTypes: strings(current?.vehicleTypes),
    documents: all.map((document) => ({
      type: document.type,
      required: inForce.some((row) => row.type === document.type),
      perVehicle: document.perVehicle,
      expires: document.expires,
      coldChainOnly: document.coldChainOnly,
      vehicleTypes: document.vehicleTypes ?? [],
      employmentTypes: document.employmentTypes ?? [],
    })),
  };
}

/** The API values of the editor's state, or undefined when no vehicle type is chosen. */
export function courierRulesValue(
  rules: CourierRules,
): { readonly vehicleTypes: string[]; readonly documents: StoredDocument[] } | undefined {
  if (rules.vehicleTypes.length === 0) return undefined;
  return {
    vehicleTypes: [...rules.vehicleTypes],
    documents: rules.documents
      .filter((row) => row.required)
      .map((row) => ({
        type: row.type,
        ...(row.employmentTypes.length === 0 ? {} : { employmentTypes: [...row.employmentTypes] }),
        ...(row.vehicleTypes.length === 0 ? {} : { vehicleTypes: [...row.vehicleTypes] }),
        coldChainOnly: row.coldChainOnly,
        perVehicle: row.perVehicle,
        expires: row.expires,
      })),
  };
}

const toggled = (list: readonly string[], item: string, on: boolean): string[] =>
  on ? [...new Set([...list, item])] : list.filter((other) => other !== item);

export function CourierRulesEditor({
  value,
  offered,
  onChange,
  disabled,
  error,
}: {
  readonly value: CourierRules;
  /** The vehicle types of the rate card, in order. */
  readonly offered: readonly string[];
  readonly onChange: (next: CourierRules) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings.courier-rules');
  const names = useTranslations('fleet');
  const vehicleName = (type: string) =>
    names.has(`vehicle-type.${type}`) ? names(`vehicle-type.${type}`) : type;
  const documentName = (type: string) =>
    names.has(`document-type.${type}`) ? names(`document-type.${type}`) : type;
  const setRow = (type: string, patch: Partial<DocumentRow>) =>
    onChange({
      ...value,
      documents: value.documents.map((row) => (row.type === type ? { ...row, ...patch } : row)),
    });
  // Keep the rate card's order whatever order the boxes were ticked in.
  const ordered = (list: readonly string[]) => offered.filter((type) => list.includes(type));
  return (
    <>
      <Card title={t('vehicles.title')}>
        <fieldset className="flex flex-col gap-3" disabled={disabled}>
          <legend className="mb-2 text-sm text-fg-muted">{t('vehicles.help')}</legend>
          {error === undefined ? null : (
            <p role="alert" className="text-sm font-medium text-critical">
              {error}
            </p>
          )}
          {offered.map((type) => (
            <CheckboxRow
              key={type}
              label={vehicleName(type)}
              checked={value.vehicleTypes.includes(type)}
              onChange={(event) =>
                onChange({
                  ...value,
                  vehicleTypes: ordered(toggled(value.vehicleTypes, type, event.target.checked)),
                })
              }
            />
          ))}
        </fieldset>
      </Card>
      <Card title={t('documents.title')}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-muted">{t('documents.help')}</p>
          {value.documents.map((row) => (
            <fieldset
              key={row.type}
              className="flex flex-col gap-3 rounded-lg border border-line p-4"
              disabled={disabled}
            >
              <legend className="px-1 font-medium">{documentName(row.type)}</legend>
              <CheckboxRow
                label={t('documents.required')}
                help={row.perVehicle ? t('documents.per-vehicle') : undefined}
                checked={row.required}
                onChange={(event) => setRow(row.type, { required: event.target.checked })}
              />
              {row.required ? (
                <>
                  <CheckboxRow
                    label={t('documents.expires')}
                    checked={row.expires}
                    onChange={(event) => setRow(row.type, { expires: event.target.checked })}
                  />
                  <CheckboxRow
                    label={t('documents.cold-chain-only')}
                    checked={row.coldChainOnly}
                    onChange={(event) => setRow(row.type, { coldChainOnly: event.target.checked })}
                  />
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium">{t('documents.for-vehicles')}</p>
                    <div className="flex flex-wrap gap-x-6 gap-y-2">
                      {offered.map((type) => (
                        <CheckboxRow
                          key={type}
                          label={vehicleName(type)}
                          checked={row.vehicleTypes.includes(type)}
                          onChange={(event) =>
                            setRow(row.type, {
                              vehicleTypes: ordered(
                                toggled(row.vehicleTypes, type, event.target.checked),
                              ),
                            })
                          }
                        />
                      ))}
                    </div>
                    <p className="text-sm text-fg-muted">{t('documents.none-is-all')}</p>
                  </div>
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium">{t('documents.for-employment')}</p>
                    <div className="flex flex-wrap gap-x-6 gap-y-2">
                      {EMPLOYMENT_TYPES.map((type) => (
                        <CheckboxRow
                          key={type}
                          label={t(`employment.${type}`)}
                          checked={row.employmentTypes.includes(type)}
                          onChange={(event) =>
                            setRow(row.type, {
                              employmentTypes: EMPLOYMENT_TYPES.filter((other) =>
                                toggled(row.employmentTypes, type, event.target.checked).includes(
                                  other,
                                ),
                              ),
                            })
                          }
                        />
                      ))}
                    </div>
                    <p className="text-sm text-fg-muted">{t('documents.none-is-both')}</p>
                  </div>
                </>
              ) : null}
            </fieldset>
          ))}
        </div>
      </Card>
    </>
  );
}
