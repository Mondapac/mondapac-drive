import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describeEventDefinition, type EventDescription } from '@mondapac-drive/shared-kernel';
import { CONSUMED_INCIDENTS_EVENTS } from '../../src/modules/billing/presentation/subscribers/incidents-contract';

// Billing declares the incidents events it consumes itself (it does not import incidents). Each
// declaration must equal incidents' entry in the checked-in catalogue snapshot, which the
// catalogue contracts test holds equal to what incidents registers: a change on either side fails.

const SNAPSHOT = path.join(__dirname, 'event-catalogue.snapshot.json');

describe("billing's declarations of the incidents events it consumes", () => {
  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as EventDescription[];

  it.each(CONSUMED_INCIDENTS_EVENTS.map((definition) => [definition.type, definition] as const))(
    '%s matches the catalogue snapshot',
    (type, definition) => {
      expect(describeEventDefinition(definition)).toEqual(
        snapshot.find((entry) => entry.type === type),
      );
    },
  );
});
