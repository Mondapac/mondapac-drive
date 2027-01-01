import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of feedback (handoff 95), pushed into the permission registry at
// bootstrap. Operators and dispatchers read ratings, problem reports and requests; operators
// close reviews, problems and requests; couriers rate the pickup and the drop-off of their own
// deliveries. The recipient's page needs no key: the tracking link's token is its credential.

const platform = (key: string) =>
  definePermission('feedback', { key, scope: 'platform', protected: false });
const courier = (key: string) =>
  definePermission('feedback', { key, scope: 'courier', protected: false });

/** Read ratings, the review list, problem reports, requests, tips and the summaries. */
export const FEEDBACK_VIEW = platform('feedback.feedback.view');
/** Close a review of a low rating, a problem report or a request (audited). */
export const FEEDBACK_MANAGE = platform('feedback.feedback.manage');
/** Rate the pickup and the drop-off of one's own delivery, and read the recipient's wishes. */
export const FEEDBACK_RATE = courier('feedback.rating.create');

/** Every permission feedback declares, for its module's registration. */
export const FEEDBACK_PERMISSIONS = declarePermissions('feedback', [
  FEEDBACK_VIEW,
  FEEDBACK_MANAGE,
  FEEDBACK_RATE,
]);
