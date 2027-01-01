import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../api/client';
import type { DeliveryStatus, Job } from '../api/schemas';
import { currentStop } from '../domain/job-flow';
import { t } from '../i18n';
import { useServices } from '../providers';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { feedbackError } from './errors';
import { RatingCard } from './RatingCard';
import { RecipientCard } from './RecipientCard';
import type { JobFeedback as Feedback, RatingStop, StopRatingInput } from './schemas';

/** How often a running job looks for a change of the recipient's instructions. */
export const WISHES_POLL_MS = 60_000;

const PICKED_UP: readonly DeliveryStatus[] = [
  'PICKED_UP',
  'AT_DROPOFF',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
];
const ENDED: readonly DeliveryStatus[] = ['DELIVERED', 'DELIVERY_FAILED', 'RETURNING', 'RETURNED'];

interface Props {
  /** The job as the server last told it: only this may be rated. */
  readonly job: Job;
  /** The status the screen shows, ahead of the server while updates wait for signal. */
  readonly shown: DeliveryStatus;
}

/**
 * The job screen's feedback (handoff 95): the recipient's instructions while the job runs, and
 * the courier's ratings of the pickup and the drop-off. It never blocks the job.
 */
export function JobFeedback({ job, shown }: Props) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const running = currentStop(shown) !== null;
  const queryKey = ['feedback', job.id, job.status] as const;

  const feedback = useQuery({
    queryKey,
    queryFn: () => api.jobFeedback(job.id),
    // The last answer stays on screen while the next step's one loads, for this job only.
    placeholderData: (previous, query) => (query?.queryKey[1] === job.id ? previous : undefined),
    refetchInterval: running ? WISHES_POLL_MS : false,
  });

  const rate = useMutation({
    mutationFn: (input: StopRatingInput) => api.rateStop(job.id, input),
    onSuccess: (rating, input) => {
      queryClient.setQueryData<Feedback>(queryKey, (data) =>
        data ? { ...data, [input.target]: rating } : data,
      );
    },
    // Rated elsewhere, or switched off meanwhile: show how it stands now.
    onError: (error) => {
      const stale =
        error instanceof ApiError &&
        (error.status === 409 || error.code === 'feedback.tag-unknown');
      if (stale) void feedback.refetch();
    },
  });

  const data = feedback.data;
  if (!data) {
    if (!feedback.isError) return <Notice text={t('feedback.loading')} />;
    return (
      <>
        <Notice tone="warning" text={t('feedback.unavailable')} />
        <Button
          label={t('feedback.retry')}
          variant="secondary"
          size="small"
          testID="feedback-retry"
          onPress={() => void feedback.refetch()}
        />
      </>
    );
  }

  const stops: RatingStop[] = [];
  if (data.enabled) {
    // The stop just finished comes first.
    if (ENDED.includes(job.status)) stops.push('dropoff');
    if (PICKED_UP.includes(job.status)) stops.push('pickup');
  }
  const failed = rate.error ? rate.variables?.target : undefined;

  return (
    <>
      {running && data.recipient && <RecipientCard wishes={data.recipient} />}
      {/* A refusal whose card is gone after the refresh still says why. */}
      {failed && (data[failed] || !data.enabled) && (
        <Notice tone="danger" text={feedbackError(rate.error)} />
      )}
      {stops.map((stop) => (
        <RatingCard
          key={`${job.id}:${stop}`}
          stop={stop}
          given={data[stop]}
          tags={data.tags[stop]}
          commentMaxLength={data.commentMaxLength}
          busy={rate.isPending && rate.variables.target === stop}
          error={failed === stop ? feedbackError(rate.error) : null}
          onSubmit={(input) => rate.mutate(input)}
        />
      ))}
    </>
  );
}
