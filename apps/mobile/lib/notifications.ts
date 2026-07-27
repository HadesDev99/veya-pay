// Notification Center suy ra từ GET /api/activity (đã có sẵn, KHÔNG thêm bảng
// DB/API mới — quyết định 2026-07-26, tránh schema change chưa duyệt). Mỗi
// ActivityItem "đáng thông báo" (theo docs/MOBILE_PRODUCT_SPEC.md §7.10) được
// map thành 1 NotificationItem; trạng thái đã-đọc lưu local qua expo-secure-store
// (đã là dependency có sẵn, không phải claim/OTP token nên lưu an toàn).
import * as SecureStore from 'expo-secure-store';

import {
  formatActivityAmount,
  isActivityClaimExpired,
  type ActivityItem,
} from './activity';
import { privateAlias, privateAmount, type PrivacyPreferences } from './privacy';
import type { NotificationPreferences } from './notificationPreferences';
import type { IconName } from '../components/design';

const READ_IDS_KEY = 'veyapay.notifications.read_ids';
const NEAR_EXPIRY_MS = 24 * 60 * 60 * 1000;

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  icon: IconName;
  createdAt: string;
  route: { pathname: '/transaction/[id]'; params: { id: string; kind: string } };
}

interface NotificationDerivationOptions {
  privacy?: PrivacyPreferences;
  preferences?: NotificationPreferences;
}

function isIncoming(item: ActivityItem): boolean {
  return item.kind === 'claim_received' || item.kind === 'transfer_received';
}

/** Chỉ giữ lại event có ý nghĩa thông báo — bỏ qua trạng thái trung gian
 * (vd 'awaiting_deposit') vốn chưa phải tin cần user chú ý. */
export function deriveNotifications(items: ActivityItem[], options: NotificationDerivationOptions = {}): NotificationItem[] {
  const out: NotificationItem[] = [];
  for (const item of items) {
    const amount = privateAmount(`${formatActivityAmount(item.amountAtomic)} USDC`, options.privacy?.hideBalance === true);
    const alias = privateAlias(item.displayAlias, options.privacy?.hideSensitivePreviews === true, 'a recipient');
    const route = { pathname: '/transaction/[id]' as const, params: { id: item.id, kind: item.kind } };
    const base = { id: `${item.kind}-${item.id}`, createdAt: item.createdAt, route };

    if (isIncoming(item)) {
      if (options.preferences?.paymentUpdates === false) continue;
      out.push({ ...base, title: `${amount} received`, message: `From ${alias}.`, icon: 'check' });
      continue;
    }
    if (item.kind === 'transfer_sent') {
      if (options.preferences?.paymentUpdates === false) continue;
      out.push({ ...base, title: `${amount} sent`, message: `To ${alias}.`, icon: 'send' });
      continue;
    }
    // claim_sent (escrow email payment) — trạng thái đáng thông báo cho sender.
    if (item.canRefund && isActivityClaimExpired(item)) {
      if (options.preferences?.expiryAndRefunds === false) continue;
      out.push({ ...base, id: `${base.id}-refund-ready`, title: `${amount} ready to refund`, message: `Payment to ${alias} expired.`, icon: 'alert' });
    } else if (item.status === 'claimed') {
      if (options.preferences?.paymentUpdates === false) continue;
      out.push({ ...base, id: `${base.id}-claimed`, title: `${alias} claimed your payment`, message: `${amount} was received.`, icon: 'check' });
    } else if (item.status === 'refunded') {
      if (options.preferences?.expiryAndRefunds === false) continue;
      out.push({ ...base, id: `${base.id}-refunded`, title: `${amount} refunded`, message: 'Returned to your sending wallet.', icon: 'check' });
    } else if (item.status === 'pending' && item.expiresAt) {
      const msLeft = new Date(item.expiresAt).getTime() - Date.now();
      if (msLeft > 0 && msLeft <= NEAR_EXPIRY_MS) {
        if (options.preferences?.expiryAndRefunds === false) continue;
        out.push({ ...base, id: `${base.id}-expiring`, title: `${amount} expires soon`, message: `Still waiting for ${alias}.`, icon: 'alert' });
      }
    }
  }
  return out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getReadIds(): Promise<Set<string>> {
  try {
    const raw = await SecureStore.getItemAsync(READ_IDS_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

async function saveReadIds(ids: Set<string>): Promise<void> {
  try {
    await SecureStore.setItemAsync(READ_IDS_KEY, JSON.stringify([...ids]));
  } catch {
    // Best-effort: mất trạng thái đã-đọc không chặn hiển thị thông báo.
  }
}

export async function markRead(ids: Set<string>, id: string): Promise<Set<string>> {
  const next = new Set(ids);
  next.add(id);
  await saveReadIds(next);
  return next;
}

export async function markAllRead(ids: Set<string>, allIds: string[]): Promise<Set<string>> {
  const next = new Set(ids);
  allIds.forEach((id) => next.add(id));
  await saveReadIds(next);
  return next;
}
