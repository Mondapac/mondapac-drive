import { contactsOf } from '../../delivery/contracts/delivery-contacts.contract';

// Violation: only communications may import delivery's ungated recipient contacts.
export const contacts = contactsOf;
