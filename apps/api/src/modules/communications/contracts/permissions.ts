import { declarePermissions, definePermission } from '../../../platform/authz';
import {
  DISPATCH_CHAT_KEY,
  RELAY_MANAGE_KEY,
  REPORT_MANAGE_KEY,
  TRANSCRIPT_VIEW_KEY,
} from './http';

// The permission catalogue of communications (handoff 90). The seeded dispatcher holds the four
// platform keys, the operator the transcript and reports; couriers hold theirs through the
// courier system role.

const platform = (key: string) =>
  definePermission('communications', { key, scope: 'platform', protected: false });

export const TRANSCRIPT_VIEW = platform(TRANSCRIPT_VIEW_KEY);
export const DISPATCH_CHAT = platform(DISPATCH_CHAT_KEY);
export const REPORT_MANAGE = platform(REPORT_MANAGE_KEY);
export const RELAY_MANAGE = platform(RELAY_MANAGE_KEY);
export const CHAT_USE = definePermission('communications', {
  key: 'communications.chat.use',
  scope: 'courier',
  protected: false,
});

export const COMMUNICATIONS_PERMISSIONS = declarePermissions('communications', [
  TRANSCRIPT_VIEW,
  DISPATCH_CHAT,
  REPORT_MANAGE,
  RELAY_MANAGE,
  CHAT_USE,
]);
