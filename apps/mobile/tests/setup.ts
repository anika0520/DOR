/* Jest setup: in-memory stand-ins for native Expo modules so screens and services run in Node. */
/* eslint-disable @typescript-eslint/no-explicit-any */

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const mockSecure: Record<string, string> = {};
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockSecure[k] ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => {
    mockSecure[k] = v;
  }),
  deleteItemAsync: jest.fn(async (k: string) => {
    delete mockSecure[k];
  }),
}));

// expo-file-system: a tiny in-memory tree keyed by URI.
const mockFiles = new Map<string, Uint8Array | string>();
(global as any).__files = mockFiles;
jest.mock('expo-file-system', () => {
  const join = (...parts: any[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/').replace(/\/+/g, '/');
  class Directory {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = join(...parts);
    }
    get exists() {
      return [...mockFiles.keys()].some((k) => k.startsWith(this.uri + '/')) || mockFiles.has(this.uri + '/.dir');
    }
    create() {
      mockFiles.set(this.uri + '/.dir', '');
    }
    delete() {
      for (const k of [...mockFiles.keys()]) if (k.startsWith(this.uri + '/')) mockFiles.delete(k);
    }
    list() {
      return [...mockFiles.keys()].filter((k) => k.startsWith(this.uri + '/') && !k.endsWith('/.dir') && !k.slice(this.uri.length + 1).includes('/')).map((k) => new File(k));
    }
  }
  class File {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = join(...parts);
    }
    get name() {
      return this.uri.split('/').pop() as string;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      const v = mockFiles.get(this.uri);
      return v == null ? null : typeof v === 'string' ? v.length : v.byteLength;
    }
    create() {
      if (!mockFiles.has(this.uri)) mockFiles.set(this.uri, '');
    }
    write(content: string | Uint8Array) {
      mockFiles.set(this.uri, content);
    }
    async text() {
      return String(mockFiles.get(this.uri) ?? '');
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { document: new Directory('file:///docs'), cache: new Directory('file:///cache') } };
});

const mockScheduled = new Map<string, any>();
(global as any).__scheduled = mockScheduled;
(global as any).__notifPermission = { granted: true, canAskAgain: true };
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationCategoryAsync: jest.fn(async () => null),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => (global as any).__notifPermission),
  requestPermissionsAsync: jest.fn(async () => (global as any).__notifPermission),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[test]' })),
  scheduleNotificationAsync: jest.fn(async (req: any) => {
    mockScheduled.set(req.identifier, req);
    return req.identifier;
  }),
  cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
    mockScheduled.delete(id);
  }),
  getAllScheduledNotificationsAsync: jest.fn(async () => [...mockScheduled.values()]),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  SchedulableTriggerInputTypes: { DATE: 'date' },
  AndroidImportance: { MAX: 5, DEFAULT: 3 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
}));

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(() => {
    let listener: any = null;
    return {
      addListener: (_e: string, l: any) => {
        listener = l;
        return { remove: jest.fn() };
      },
      play: jest.fn(() => setTimeout(() => listener?.({ didJustFinish: true }), 0)),
      pause: jest.fn(),
      remove: jest.fn(),
    };
  }),
  setAudioModeAsync: jest.fn(async () => undefined),
  useAudioRecorder: jest.fn(() => ({ prepareToRecordAsync: jest.fn(), record: jest.fn(), stop: jest.fn(), uri: 'file:///rec.m4a' })),
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  RecordingPresets: { HIGH_QUALITY: {} },
}));

jest.mock('expo-speech', () => ({
  speak: jest.fn((_t: string, opts: any) => setTimeout(() => opts?.onDone?.(), 0)),
  stop: jest.fn(),
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  NotificationFeedbackType: { Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Medium: 'medium' },
}));
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 20.29, longitude: 85.82 } })),
  getLastKnownPositionAsync: jest.fn(async () => null),
  getForegroundPermissionsAsync: jest.fn(async () => ({ granted: true })),
  Accuracy: { Balanced: 3 },
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

(global as any).WebSocket = class {
  onopen: any;
  onclose: any;
  onmessage: any;
  onerror: any;
  close() {}
};
