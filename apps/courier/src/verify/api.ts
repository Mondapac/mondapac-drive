import type { z } from 'zod';
import type { PhotoFile } from '../api/client';
import {
  jobChecks,
  recordedIdCheck,
  uploadedIdPhoto,
  type IdCheckInput,
  type JobChecks,
  type RecordedIdCheck,
} from './schemas';

/** The returns and ID check part of `CourierApi` (handoff 102). */
export interface VerifyApi {
  /** Whether the job is a return, its place in an order, and the check its drop-off needs. */
  jobChecks(deliveryId: string): Promise<JobChecks>;
  /** At the drop-off only. A refusal fails the delivery and may start its return. */
  recordIdCheck(deliveryId: string, input: IdCheckInput): Promise<RecordedIdCheck>;
  /** Only where the Market keeps ID photos; answers the id the check takes. */
  uploadIdPhoto(deliveryId: string, photo: PhotoFile): Promise<{ readonly imageId: string }>;
}

/** The HTTP client's `call`, so that sessions, timeouts and errors stay in one place. */
type Call = <T>(
  method: string,
  route: () => string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

export function createHttpVerifyApi(call: Call, segment: (id: string) => string): VerifyApi {
  const under = (deliveryId: string, path: string) => () =>
    `/delivery/courier/deliveries/${segment(deliveryId)}${path}`;
  return {
    jobChecks: (id) => call('GET', under(id, '/checks'), jobChecks),
    recordIdCheck: (id, input) => call('POST', under(id, '/id-check'), recordedIdCheck, input),
    uploadIdPhoto: (id, photo) => {
      const form = new FormData();
      // React Native's FormData takes a file as { uri, name, type }.
      form.append('photo', {
        uri: photo.uri,
        name: 'id.jpg',
        type: photo.mimeType,
      } as unknown as Blob);
      return call('POST', under(id, '/id-images'), uploadedIdPhoto, form);
    },
  };
}
