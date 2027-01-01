import { CameraView, useCameraPermissions } from 'expo-camera';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text } from '../ui/theme';

/** QR (Drive's own labels) and the one-dimensional codes shops print. */
const BARCODE_TYPES = [
  'qr',
  'code128',
  'code39',
  'code93',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'itf14',
  'codabar',
] as const;

/** The live camera. It asks for the camera only once the courier has opened it. */
export function CodeScanner({ onCode }: { readonly onCode: (code: string) => void }) {
  const styles = useStyles();
  const [permission, requestPermission] = useCameraPermissions();

  if (!permission) return null;
  if (!permission.granted) {
    return (
      <>
        <Notice tone="warning" text={t('scan.cameraDenied')} />
        {permission.canAskAgain ? (
          <Button label={t('scan.allowCamera')} onPress={() => void requestPermission()} />
        ) : (
          <Button
            label={t('permissions.location.openSettings')}
            onPress={() => void Linking.openSettings()}
          />
        )}
      </>
    );
  }
  return (
    <View style={styles.wrap}>
      <View style={styles.frame}>
        <CameraView
          testID="parcel-camera"
          accessibilityLabel={t('scan.cameraLabel')}
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
          onBarcodeScanned={({ data }) => onCode(data)}
        />
        {/* The aiming window: where to hold the label. */}
        <View pointerEvents="none" style={styles.window} />
      </View>
      <Text style={styles.hint}>{t('scan.cameraHint')}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    wrap: { gap: space.sm },
    frame: {
      height: 260,
      borderRadius: radius.md,
      overflow: 'hidden',
      backgroundColor: '#000000',
      alignItems: 'center',
      justifyContent: 'center',
    },
    window: {
      width: '70%',
      height: '55%',
      borderWidth: 3,
      borderRadius: radius.md,
      // Mint on the picture in both themes.
      borderColor: '#2BD48F',
    },
    hint: { color: c.muted, fontSize: text.small },
  }),
);
