import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View, type StyleProp, type ViewStyle, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { colors, radius, shadow, type, fs, themed } from './theme';

export function Screen({
  title,
  subtitle,
  children,
  refreshing,
  onRefresh,
  offline,
}: {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  offline?: boolean;
}) {
  return (
    <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
      {offline && (
        <View style={s.offline} accessibilityRole="alert">
          <Text style={s.offlineText}>You're offline — showing what DOR last knew. Reminders still ring.</Text>
        </View>
      )}
      <ScrollView
        contentContainerStyle={s.scroll}
        refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.terra} /> : undefined}
        keyboardShouldPersistTaps="handled"
      >
        {title && (
          <View style={{ marginBottom: 18 }}>
            <Text style={type.hero} accessibilityRole="header">
              {title}
            </Text>
            {subtitle && <Text style={[type.body, { marginTop: 4 }]}>{subtitle}</Text>}
          </View>
        )}
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Card({ children, style, tone }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: 'critical' | 'good' | 'brand' | 'attention' }) {
  const bg = tone === 'critical' ? colors.crimsonSoft : tone === 'good' ? colors.sageSoft : tone === 'brand' ? colors.terraSoft : tone === 'attention' ? colors.amberSoft : colors.white;
  return <View style={[s.card, { backgroundColor: bg }, style]}>{children}</View>;
}

type Variant = 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'soft';

export function BigButton({
  label,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  icon,
  size = 'lg',
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  icon?: string;
  size?: 'md' | 'lg' | 'xl';
  accessibilityHint?: string;
  testID?: string;
}) {
  const bg = { primary: colors.terra, secondary: colors.white, danger: colors.crimson, success: colors.sage, ghost: 'transparent', soft: colors.terraSoft }[variant];
  const fg = { primary: colors.white, secondary: colors.ink, danger: colors.white, success: colors.white, ghost: colors.inkSoft, soft: colors.terraDeep }[variant];
  const height = { md: 52, lg: 62, xl: 84 }[size];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={() => {
        Haptics.selectionAsync().catch(() => undefined);
        onPress();
      }}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: bg, minHeight: height, opacity: disabled ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
        variant === 'secondary' && { borderWidth: 1, borderColor: colors.linen },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[s.buttonText, { color: fg, fontSize: size === 'xl' ? 24 : size === 'lg' ? 20 : 17 }]}>
          {icon ? `${icon}  ` : ''}
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Heading({ children, style }: { children: React.ReactNode; style?: object }) {
  return (
    <Text style={[type.heading, { marginBottom: 10 }, style]} accessibilityRole="header">
      {children}
    </Text>
  );
}

export function Body({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[type.body, style]}>{children}</Text>;
}

export function Small({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[type.small, style]}>{children}</Text>;
}

export function Pill({ label, tone = 'neutral' }: { label: string; tone?: 'good' | 'attention' | 'critical' | 'neutral' | 'info' | 'brand' }) {
  const map = {
    good: [colors.sageSoft, colors.sage],
    attention: [colors.amberSoft, colors.amber],
    critical: [colors.crimsonSoft, colors.crimson],
    neutral: [colors.sand, colors.inkSoft],
    info: [colors.skySoft, colors.sky],
    brand: [colors.terraSoft, colors.terraDeep],
  }[tone];
  return (
    <View style={[s.pill, { backgroundColor: map[0] }]}>
      <Text style={{ color: map[1], fontWeight: '700', fontSize: fs(14) }}>{label}</Text>
    </View>
  );
}

export function ToggleRow({ label, description, value, onChange, disabled }: { label: string; description?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <View style={s.toggleRow}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={[type.label, { fontSize: fs(18) }]}>{label}</Text>
        {description ? <Text style={[type.small, { marginTop: 2 }]}>{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        trackColor={{ true: colors.sage, false: colors.linen }}
        thumbColor={colors.white}
        style={{ transform: [{ scale: 1.15 }] }}
      />
    </View>
  );
}

export function Choice<T extends string | number>({ options, value, onChange, label }: { options: Array<{ value: T; label: string }>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={s.choiceWrap}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${label}: ${o.label}`}
            onPress={() => onChange(o.value)}
            style={[s.choice, active && s.choiceActive]}
          >
            <Text style={[s.choiceText, active && { color: colors.ink }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={{ paddingVertical: 32, alignItems: 'center' }} accessibilityLabel={label}>
      <ActivityIndicator size="large" color={colors.terra} />
      <Small style={{ marginTop: 10 }}>{label}</Small>
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={s.error} accessibilityRole="alert">
      <Text style={{ color: colors.crimson, fontSize: fs(16), flex: 1 }}>{message}</Text>
      {onRetry && (
        <Pressable onPress={onRetry} accessibilityRole="button" style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
          <Text style={{ color: colors.crimson, fontWeight: '700', fontSize: fs(16) }}>Retry</Text>
        </Pressable>
      )}
    </View>
  );
}

export function Empty({ title, body, emoji = '🌤️' }: { title: string; body?: string; emoji?: string }) {
  return (
    <View style={s.empty}>
      <Text style={{ fontSize: fs(34) }}>{emoji}</Text>
      <Text style={[type.label, { marginTop: 8, fontSize: fs(18) }]}>{title}</Text>
      {body ? <Text style={[type.small, { textAlign: 'center', marginTop: 4 }]}>{body}</Text> : null}
    </View>
  );
}

export function Private({ message }: { message: string }) {
  return (
    <View style={[s.empty, { backgroundColor: colors.sand }]}>
      <Text style={{ fontSize: fs(28) }}>🔒</Text>
      <Text style={[type.small, { textAlign: 'center', marginTop: 6 }]}>{message}</Text>
    </View>
  );
}

const s = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.cream },
  scroll: { padding: 20, paddingBottom: 48 },
  offline: { backgroundColor: colors.ink, paddingVertical: 8, paddingHorizontal: 16 },
  offlineText: { color: colors.white, fontSize: fs(15), textAlign: 'center' },
  card: { borderRadius: radius.lg, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: colors.linen, ...shadow },
  button: { borderRadius: radius.md, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center', marginVertical: 6 },
  buttonText: { fontWeight: '700' },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: colors.sand, borderRadius: radius.md, padding: 4, alignSelf: 'flex-start' },
  choice: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.sm, minWidth: 54, alignItems: 'center' },
  choiceActive: { backgroundColor: colors.white, ...shadow, shadowOpacity: 0.05 },
  choiceText: { fontSize: fs(17), fontWeight: '700', color: colors.stone },
  error: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.crimsonSoft, borderRadius: radius.md, padding: 14, marginBottom: 14 },
  empty: { alignItems: 'center', padding: 24, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.linen, backgroundColor: colors.cream },
}));
