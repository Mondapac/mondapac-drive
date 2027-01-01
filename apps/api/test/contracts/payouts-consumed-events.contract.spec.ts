import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describeEventDefinition, type EventDescription } from '@mondapac-drive/shared-kernel';
import { CONSUMED_DISPATCH_EVENTS } from '../../src/modules/payouts/presentation/subscribers/dispatch-contract';
import { CONSUMED_INCENTIVES_EVENTS } from '../../src/modules/payouts/presentation/subscribers/incentives-contract';

// Payouts declares the dispatch events it consumes itself (it does not import dispatch). Each
// declaration must equal dispatch's entry in the checked-in catalogue snapshot, which the
// catalogue contracts test holds equal to what dispatch registers: a change on either side fails.

const SNAPSHOT = path.join(__dirname, 'event-catalogue.snapshot.json');

describe("payouts' declarations of the dispatch events it consumes", () => {
  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as EventDescription[];

  it.each(
    [...CONSUMED_DISPATCH_EVENTS, ...CONSUMED_INCENTIVES_EVENTS].map(
      (definition) => [definition.type, definition] as const,
    ),
  )('%s matches the catalogue snapshot', (type, definition) => {
    expect(describeEventDefinition(definition)).toEqual(
      snapshot.find((entry) => entry.type === type),
    );
  });
});
