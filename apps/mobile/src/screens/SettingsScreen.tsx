import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { apiJson } from '../api';
import { LANGUAGES } from '../i18n';
import { usePrefs } from '../lib/prefs';
import { useResource, useSession } from '../lib/session';
import { colors, fs, radius, SCALE_MAX, SCALE_MIN, themed, type } from '../theme';
import { LocationInfo } from '../types';
import { BigButton, Card, ErrorBanner, Heading, Screen, Small, ToggleRow } from '../ui';

const STEP = 0.1;

/** Language, text size, high contrast and the parent's own location-sharing switch. */
export default function SettingsScreen() {
  const { session, familyId, refresh } = useSession();
  const { t, lang, setLang, scale, setScale, contrast, setContrast } = usePrefs();
  const loc = useResource<LocationInfo>('/location');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sharing = Boolean(loc.data?.sharing_enabled);

  const setSharing = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (on) {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) throw new Error(t('settings.locationDenied'));
      }
      await apiJson(`/family/${familyId}/location/sharing`, session.token, { method: 'PUT', json: { enabled: on } });
      if (on) {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (pos) await apiJson(`/family/${familyId}/location`, session.token, { method: 'POST', json: { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy_m: Math.round(pos.coords.accuracy || 0) } }).catch(() => undefined);
      }
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t('settings.title')}>
      <Card>
        <Heading>{t('settings.language')}</Heading>
        <View style={s.grid} accessibilityRole="radiogroup" accessibilityLabel={t('settings.language')}>
          {LANGUAGES.map((l) => (
            <Pressable key={l.code} onPress={() => setLang(l.code)} accessibilityRole="radio" accessibilityState={{ selected: lang === l.code }} style={[s.lang, lang === l.code && s.langActive]}>
              <Text style={[type.label, { fontSize: fs(20) }, lang === l.code && { color: colors.terraDeep }]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
      <Card>
        <Heading>{t('settings.textSize')}</Heading>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 }}>
          <BigButton label="A−" variant="secondary" size="md" disabled={scale <= SCALE_MIN} onPress={() => setScale(scale - STEP)} />
          <Text style={[type.title, { flex: 1, textAlign: 'center' }]} accessibilityLiveRegion="polite">{Math.round(scale * 100)}%</Text>
          <BigButton label="A+" variant="secondary" size="md" disabled={scale >= SCALE_MAX} onPress={() => setScale(scale + STEP)} />
        </View>
        <ToggleRow label={t('settings.contrast')} description={t('settings.contrastBody')} value={contrast} onChange={setContrast} />
      </Card>
      <Card>
        <ToggleRow label={t('settings.location')} description={sharing ? t('settings.locationOn') : t('settings.locationOff')} value={sharing} onChange={setSharing} disabled={busy || loc.loading} />
        {error ? <ErrorBanner message={error} /> : null}
        <Small style={{ marginTop: 6 }}>Location is only checked while DOR is open on this phone.</Small>
      </Card>
    </Screen>
  );
}

const s = themed(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
  lang: { flexBasis: '30%', flexGrow: 1, minHeight: 60, borderRadius: radius.md, borderWidth: 2, borderColor: colors.linen, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  langActive: { borderColor: colors.terra, backgroundColor: colors.terraSoft },
}));
