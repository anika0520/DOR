import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { api } from './api';

// Registers the Expo push token with the API; silently skips when permission is denied.
export async function registerPush(token: string): Promise<void> {
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  const push = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
  await api('/devices', token, {
    method: 'POST',
    body: JSON.stringify({ token: push.data, platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID' }),
  });
}
