
import 'react-native-get-random-values';
import '@react-native-anywhere/polyfill-base64';
import 'react-native-url-polyfill/auto';
import { Buffer } from 'buffer';

if (typeof global.Buffer === 'undefined') {
  global.Buffer = Buffer;
}

const CIRCLE_SDK_HOST = 'modular-sdk.circle.com';
const nativeFetch = global.fetch;
global.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  try {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = init?.headers;
    if (url.includes(CIRCLE_SDK_HOST) && headers) {
      if (headers instanceof Headers) {
        const v = headers.get('X-AppInfo');
        if (v) headers.set('X-AppInfo', v.replace('uri=unknown', 'uri=localhost'));
      } else if (!Array.isArray(headers)) {
        const rec = headers as Record<string, string>;
        if (rec['X-AppInfo']) {
          rec['X-AppInfo'] = rec['X-AppInfo'].replace('uri=unknown', 'uri=localhost');
        }
      }
    }
  } catch {
  }
  return nativeFetch(input as RequestInfo, init);
}) as typeof fetch;
