import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { DeliveryStatus } from '../api/schemas';
import { currentStop } from '../domain/job-flow';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { space } from '../ui/theme';
import { CheckInCard, useCheckInStart } from './CheckInCard';
import { EmergencyPanel } from './EmergencyPanel';
import { Notices } from './Notices';
import { ReportForm } from './ReportForm';
import { Sheet } from './Sheet';
import { useSafetyStatus } from './status';

/** Everything safety on the job screen: the one line JobScreen adds. */
export function JobSafetyBar({
  deliveryId,
  stage,
}: {
  readonly deliveryId: string;
  /** The delivery's status as the job screen shows it. */
  readonly stage: DeliveryStatus;
}) {
  const query = useSafetyStatus(deliveryId);
  const status = query.data;
  const [reporting, setReporting] = useState(false);
  const atDropoff = stage === 'AT_DROPOFF';

  // What the delivery needs can change between steps (night falls, operations flag a place).
  const { refetch } = query;
  useEffect(() => {
    void refetch();
  }, [stage, refetch]);

  useCheckInStart(deliveryId, atDropoff, status, query.dataUpdatedAt);
  const active = status?.checkIn.active ?? null;

  return (
    <View style={styles.wrap}>
      {status && <Notices notices={status.notices} />}
      <EmergencyPanel
        status={status}
        deliveryId={deliveryId}
        offerButton
        beside={
          status?.reports.enabled ? (
            <Button
              label={t('safety.report.open')}
              variant="secondary"
              size="small"
              grow
              testID="safety-report"
              onPress={() => setReporting(true)}
            />
          ) : null
        }
      />
      {active && active.deliveryId === deliveryId && <CheckInCard checkIn={active} />}
      {reporting && status && (
        <Sheet onClose={() => setReporting(false)}>
          <ReportForm
            deliveryId={deliveryId}
            initialStop={currentStop(stage) ?? 'dropoff'}
            kinds={status.reports.kinds}
            onClose={() => setReporting(false)}
          />
        </Sheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { gap: space.sm } });
