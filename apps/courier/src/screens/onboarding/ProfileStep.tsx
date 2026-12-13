import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import {
  normalizeReferralCode,
  type EmploymentType,
  type OnboardingRules,
} from '../../api/schemas';
import { t } from '../../i18n';
import { queryKeys, useServices } from '../../providers';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Notice';
import { TextField } from '../../ui/TextField';
import { Choice } from './Choice';
import { onboardingError } from './errors';
import { areaLabel } from './labels';

/** Step 1: how the courier works, where, and whether they carry cold-chain goods. */
export function ProfileStep({
  rules,
  initialReferralCode = '',
}: {
  readonly rules: OnboardingRules;
  /** A code from the invitation link (`?ref=`), already checked for shape. */
  readonly initialReferralCode?: string;
}) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const areas = rules.serviceAreas;
  const [employmentType, setEmploymentType] = useState<EmploymentType | null>(null);
  const [serviceAreaCode, setServiceArea] = useState<string | null>(
    areas.length === 1 ? areas[0]!.code : null,
  );
  const [coldChain, setColdChain] = useState<'yes' | 'no' | null>(null);
  const [tried, setTried] = useState(false);
  const [referralCode, setReferralCode] = useState(initialReferralCode);
  const [codeProblem, setCodeProblem] = useState(false);

  // The field shows only to a courier who is not linked to an agent yet.
  const referral = useQuery({
    queryKey: queryKeys.referral,
    queryFn: () => api.referral(),
  });
  const askReferral = referral.data?.linked === false;

  const apply = useMutation({
    mutationFn: async () => {
      // The code goes first: a code the API refuses stops here, with the field marked, and the
      // courier can fix or clear it. Any other refusal of it is a quiet skip.
      const typed = askReferral ? referralCode.trim() : '';
      if (typed !== '') {
        const code = normalizeReferralCode(typed);
        if (code === null) throw new ApiError(422, 'agents.referral-code-rejected');
        try {
          await api.linkReferral(code);
          queryClient.setQueryData(queryKeys.referral, { linked: true });
        } catch (error) {
          const quiet =
            error instanceof ApiError &&
            (error.code === 'agents.courier-already-referred' ||
              error.code === 'agents.courier-has-deliveries');
          if (!quiet) throw error;
          queryClient.setQueryData(queryKeys.referral, { linked: true });
        }
      }
      return api.applyAsCourier({
        employmentType: employmentType!,
        serviceAreaCode: serviceAreaCode!,
        coldChainCapable: coldChain === 'yes',
      });
    },
    onError: (error) =>
      setCodeProblem(error instanceof ApiError && error.code === 'agents.referral-code-rejected'),
    onSuccess: (profile) => queryClient.setQueryData(queryKeys.profile, profile),
  });

  const complete = employmentType !== null && serviceAreaCode !== null && coldChain !== null;

  return (
    <>
      <Choice<EmploymentType>
        label={t('onboarding.profile.employmentType')}
        value={employmentType}
        onChange={setEmploymentType}
        options={[
          {
            value: 'employee',
            label: t('onboarding.profile.employee'),
            hint: t('onboarding.profile.employeeHint'),
          },
          {
            value: 'contractor',
            label: t('onboarding.profile.contractor'),
            hint: t('onboarding.profile.contractorHint'),
          },
        ]}
      />
      <Choice
        label={t('onboarding.profile.serviceArea')}
        value={serviceAreaCode}
        onChange={setServiceArea}
        options={areas.map((area) => ({ value: area.code, label: areaLabel(area.code) }))}
      />
      <Choice<'yes' | 'no'>
        label={t('onboarding.profile.coldChain')}
        value={coldChain}
        onChange={setColdChain}
        options={[
          {
            value: 'yes',
            label: t('onboarding.profile.yes'),
            hint: t('onboarding.profile.coldChainHint'),
          },
          { value: 'no', label: t('onboarding.profile.no') },
        ]}
      />
      {askReferral && (
        <>
          <TextField
            label={t('onboarding.profile.referralCode')}
            value={referralCode}
            onChangeText={(value) => {
              setReferralCode(value);
              setCodeProblem(false);
            }}
            maxLength={16}
            autoComplete="off"
          />
          {codeProblem ? (
            <Notice tone="danger" text={t('onboarding.errors.referralCodeRejected')} />
          ) : (
            <Notice text={t('onboarding.profile.referralCodeHint')} />
          )}
        </>
      )}
      {tried && !complete && <Notice tone="warning" text={t('onboarding.profile.incomplete')} />}
      {apply.error && !codeProblem && <Notice tone="danger" text={onboardingError(apply.error)} />}
      <Button
        label={t('onboarding.profile.submit')}
        busy={apply.isPending}
        onPress={() => {
          setTried(true);
          if (complete) apply.mutate();
        }}
      />
    </>
  );
}
