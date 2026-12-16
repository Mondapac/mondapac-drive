import { z } from 'zod';
import { VEHICLE_TYPES } from '../domain/courier';

/** A dispatcher assigns or reassigns a delivery's courier, with the vehicle they carry it in. */
export const assignBody = z.strictObject({
  courierId: z.string().min(1).max(64),
  vehicle: z.enum(VEHICLE_TYPES),
});

/** An empty JSON body, or none: the answer routes take no input but the path. */
export const emptyBody = z.union([z.strictObject({}), z.undefined()]);

/** A local day and, optionally, one service area (the planner's day view, handoff 65). */
export const plannerDayQuery = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  serviceArea: z.string().min(1).max(64).optional(),
});

const windowOfDay = {
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  windowIndex: z.number().int().min(0).max(11),
  serviceArea: z.string().min(1).max(64),
};

/** Plan one window's unplanned deliveries of one service area into routes. */
export const autoPlanBody = z.strictObject(windowOfDay);

/** A new empty route of one window, service area and vehicle. */
export const createRouteBody = z.strictObject({ ...windowOfDay, vehicle: z.enum(VEHICLE_TYPES) });

/** Put a delivery on a planned route, or take it off any (`routeId: null`). */
export const moveStopBody = z.strictObject({
  deliveryId: z.string().min(1).max(64),
  routeId: z.string().min(1).max(64).nullable(),
});

/** Name a route's courier and the vehicle they drive. */
export const routeCourierBody = assignBody;

/** A dispatcher locks a planned route from auto-plan, or unlocks it (package 81). */
export const routeLockBody = z.strictObject({ locked: z.boolean() });

/** A dispatcher pauses automatic dispatch (handoff 80): the Market or one area, with a reason. */
export const pauseBody = z.strictObject({
  serviceAreaCode: z.string().min(1).max(64).nullable().optional(),
  reason: z.string().min(1).max(400),
  resumeAt: z.string().max(40).nullable().optional(),
});

/** "Manual only" on or off, for a delivery or a courier. */
export const manualOnlyBody = z.strictObject({ manualOnly: z.boolean() });

/** The courier the dispatcher saw suggested, confirmed in one click. */
export const confirmSuggestionBody = z.strictObject({ courierId: z.string().min(1).max(64) });

/** An employee declines a direct assignment with a reason code from the Market's list. */
export const declineDirectBody = z.strictObject({ reason: z.string().min(1).max(40) });
