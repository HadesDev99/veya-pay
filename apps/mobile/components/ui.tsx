// Thành phần UI trình bày (presentational) dùng chung, tách ra từ App.tsx
// spike gốc khi thêm expo-router (nhiều màn cần cùng kiểu Section/Row/Button
// thay vì lặp lại style ở từng file). Không chứa logic Dynamic/Circle nào,
// an toàn để dùng ở mọi màn (Home, /dev-spike, và các màn sau này).
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

export function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, mono && styles.mono]} selectable>
        {value}
      </Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  loading,
  disabled,
  variant = 'primary',
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  /** MB3: disable KHÔNG kèm nhãn "Đang xử lý…" (vd thiếu cấu hình env) — tách
   *  khỏi `loading` để không hiện nhầm trạng thái đang chạy. Mặc định false,
   *  không đổi hành vi các Button đã dùng `loading` một mình từ trước. */
  disabled?: boolean;
  variant?: 'primary' | 'ghost';
}) {
  const isDisabled = Boolean(loading) || Boolean(disabled);
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={[
        styles.button,
        variant === 'ghost' && styles.buttonGhost,
        isDisabled && styles.buttonDisabled,
      ]}
    >
      <Text style={[styles.buttonLabel, variant === 'ghost' && styles.buttonLabelGhost]}>
        {loading ? 'Đang xử lý…' : label}
      </Text>
    </Pressable>
  );
}

export function errMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export const styles = StyleSheet.create({
  section: {
    backgroundColor: '#141b23',
    borderRadius: 12,
    padding: 14,
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#25313d',
  },
  sectionTitle: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 4 },
  hint: { color: '#8ea0b5', fontSize: 12 },
  error: { color: '#ff6b6b', fontSize: 13 },
  input: {
    borderWidth: 1,
    borderColor: '#2c3944',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#fff',
    fontSize: 14,
  },
  button: {
    backgroundColor: '#3d7bfd',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  buttonGhost: { backgroundColor: 'transparent' },
  buttonDisabled: { opacity: 0.6 },
  buttonLabel: { color: '#fff', fontSize: 14, fontWeight: '600' },
  buttonLabelGhost: { color: '#8ea8fd' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  rowLabel: { color: '#8ea0b5', fontSize: 12 },
  rowValue: { color: '#fff', fontSize: 12, flexShrink: 1, textAlign: 'right' },
  mono: { fontFamily: 'Courier' },
  root: { flex: 1, backgroundColor: '#0b0f14' },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#0b0f14',
  },
  title: { color: '#fff', fontSize: 20, fontWeight: '700' },
  subtitle: { color: '#8ea0b5', fontSize: 13, marginBottom: 8 },
});
