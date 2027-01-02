// The ungated read of a delivery's recipient number and courier (handoff 90), for communications
// only (dependency rule `delivery-contacts-are-for-communications`). Not exported by index.ts.
export {
  DeliveryContacts,
  type DeliveryContact,
} from '../application/use-cases/delivery-contacts.use-case';
