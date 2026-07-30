
import 'react-native-get-random-values';
import '@react-native-anywhere/polyfill-base64';
import 'react-native-url-polyfill/auto';
import { Buffer } from 'buffer';

if (typeof global.Buffer === 'undefined') {
  global.Buffer = Buffer;
}

const CIRCLE_SDK_HOST = 'modular-sdk.circle.com';
const CIRCLE_APP_HOST = (() => {
  try {
    return new URL(process.env.EXPO_PUBLIC_API_URL ?? '').hostname;
  } catch {
    return '';
  }
})();

function normalizeCircleAppInfo(value: string): string {
  if (!CIRCLE_APP_HOST) return value;
  return value.replace(/uri=[^;]*/i, `uri=${CIRCLE_APP_HOST}`);
}

const nativeFetch = global.fetch;
global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  try {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = init?.headers;
    if (url.includes(CIRCLE_SDK_HOST) && headers) {
      if (headers instanceof Headers) {
        const v = headers.get('X-AppInfo');
        if (v) headers.set('X-AppInfo', normalizeCircleAppInfo(v));
      } else if (!Array.isArray(headers)) {
        const rec = headers as Record<string, string>;
        const appInfoKey = Object.keys(rec).find((key) => key.toLowerCase() === 'x-appinfo');
        if (appInfoKey && rec[appInfoKey]) {
          rec[appInfoKey] = normalizeCircleAppInfo(rec[appInfoKey]);
        }
      }
    }
  } catch {
  }
  return nativeFetch(input as RequestInfo, init);
}) as typeof fetch;
