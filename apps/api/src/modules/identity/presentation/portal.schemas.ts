import { z } from 'zod';
import { PORTAL_ROLE_CODES } from '../contracts/portal-keys';

// The closed request bodies of the merchant portal's routes (package 106). Lengths here only
// bound the work; the rules themselves are the domain's.

const text = (max: number) => z.string().max(max);
const email = text(320);
const password = text(1024);
const token = text(256);
const code = text(64);

export const signInBody = z.strictObject({ email, password });
export const secondFactorSignInBody = z.strictObject({ challengeId: token, code });
export const passwordBody = z.strictObject({ password });
export const codeBody = z.strictObject({ code });
export const emailBody = z.strictObject({ email });
export const resetBody = z.strictObject({ token, password });
export const signUpBody = z.strictObject({
  businessName: text(400),
  businessNumber: text(64).nullable().optional(),
  displayName: text(400),
  email,
  password,
  phone: text(40).nullable().optional(),
});
export const tokenBody = z.strictObject({ token });
/** `POST merchant-portal/public/verify-email`: the link's token and the owner's password. */
export const verifyBody = z.strictObject({ token, password });
export const acceptBody = z.strictObject({ token, displayName: text(400), password });
export const merchantPatchBody = z.strictObject({
  name: text(400).optional(),
  contactPhone: text(40).nullable().optional(),
});
export const inviteMemberBody = z.strictObject({ email, role: z.enum(PORTAL_ROLE_CODES) });
export const roleBody = z.strictObject({ role: z.enum(PORTAL_ROLE_CODES) });
export const keyBody = z.strictObject({ label: text(200) });
export const declineBody = z.strictObject({ reason: text(2000) });
export const inviteOwnerBody = z.strictObject({ email, displayName: text(400) });
