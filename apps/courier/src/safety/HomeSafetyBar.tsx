import { useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { space } from '../ui/theme';
import { EmergencyPanel } from './EmergencyPanel';
import { Notices } from './Notices';
import { SafetyScreen } from './SafetyScreen';
import { useSafetyStatus, useShift } from './status';

/** Everything safety on the home screen: the one line HomeScreen adds. */
export function HomeSafetyBar() {
  const { online, activeDeliveryId } = useShift();
  const status = useSafetyStatus(activeDeliveryId).data;
  const [settingsOpen, setSettingsOpen] = useState(false);
  return (
    <View style={styles.wrap}>
      {status && <Notices notices={status.notices} />}
      <EmergencyPanel
        status={status}
        deliveryId={activeDeliveryId}
        offerButton={online}
        beside={
          <Button
            label={t('safety.settings.open')}
            variant="secondary"
            size="small"
            grow
            testID="safety-settings"
            onPress={() => setSettingsOpen(true)}
          />
        }
      />
      {settingsOpen && (
        <Modal visible animationType="slide" onRequestClose={() => setSettingsOpen(false)}>
          <SafetyScreen onBack={() => setSettingsOpen(false)} />
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { gap: space.sm } });
