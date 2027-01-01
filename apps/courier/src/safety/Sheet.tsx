import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { makeStyles, radius, space } from '../ui/theme';

/** A panel over the screen, from the bottom, for a safety action. */
export function Sheet({
  children,
  onClose,
}: {
  readonly children: ReactNode;
  /** Android's back button; a sheet that must be answered ignores it. */
  readonly onClose: () => void;
}) {
  const styles = useStyles();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          <SafeAreaView edges={['bottom']}>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
          </SafeAreaView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
    sheet: {
      maxHeight: '90%',
      backgroundColor: c.surface,
      borderTopStartRadius: radius.lg,
      borderTopEndRadius: radius.lg,
    },
    content: { padding: space.lg, gap: space.md },
  }),
);
