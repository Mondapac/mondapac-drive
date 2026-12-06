// English, the tracking page's first language (package 54). Another language is one more file
// of the same shape; `{name}` placeholders are filled by `format`.
export const en = {
  title: 'Track your delivery',
  order: 'Order {reference}',
  orderUnknown: 'Your delivery',
  live: 'Live',
  lastSeen: 'Last seen {time}',
  reconnecting: 'Reconnecting…',
  phase: {
    awaiting_courier: 'Finding a courier',
    heading_to_pickup: 'Courier on the way to the store',
    on_the_way: 'On the way to you',
    arriving: 'Arriving now',
    delivered: 'Delivered',
    not_delivered: 'Not delivered',
    cancelled: 'Delivery cancelled',
  },
  step: {
    booked: 'Booked',
    assigned: 'Courier assigned',
    picked_up: 'Picked up',
    arriving: 'Arriving',
    delivered: 'Delivered',
  },
  stepState: { done: 'done', current: 'now', upcoming: 'next' },
  eta: 'Arriving between {from} and {to}',
  etaUnknown: 'We will show an arrival time once your order is picked up.',
  courier: '{name} is delivering by {vehicle}',
  courierNoName: 'Your courier is delivering by {vehicle}',
  /** The API's vehicle types; any other value is shown as `vehicleOther`. */
  vehicle: {
    bicycle: 'bicycle',
    motorbike: 'motorbike',
    car: 'car',
    van: 'van',
  } as Readonly<Record<string, string>>,
  vehicleOther: 'vehicle',
  map: 'Courier position on a map',
  mapPosition: "The courier's approximate position",
  listFallback: 'The courier is on the way. The map is not available right now.',
  positionHidden: 'The courier is finishing another drop-off nearby first.',
  pinHint: 'Have your {digits}-digit delivery PIN ready. It is in the text message we sent you.',
  outcome: {
    delivered: 'Your order was delivered. Thank you!',
    not_delivered:
      'We could not deliver your order this time. The store or our support team will be in touch.',
    cancelled: 'This delivery was cancelled. The store will let you know what happens next.',
  },
  help: 'Need help with this delivery?',
  call: 'Call',
  unavailableTitle: 'This tracking link is not available',
  unavailableBody:
    'The link may have expired or been typed incorrectly. Check the latest text message about your order, or contact the store you ordered from.',
  errorTitle: 'Tracking is not available right now',
  errorBody: 'Please try again in a minute.',
  tryAgain: 'Try again',
  privacy: 'This page shows no personal details and uses no cookies.',
} as const;

export type Messages = typeof en;
