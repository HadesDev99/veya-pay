// Chạy: node --test --experimental-strip-types lib/dynamicCredential.test.ts
// (import type "@/lib/dynamicJwt" bị strip-types xoá ⇒ không cần resolve alias.)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pickCanonicalEoa,
  pickExternalAddress,
  deriveProvenProviders,
  resolveProvenProvider,
} from "./dynamicCredential.ts";

const embedded = {
  address: "0xAAaa000000000000000000000000000000000001",
  chain: "EVM",
  format: "blockchain",
  walletProvider: "embeddedWallet",
  oauthProvider: null,
  embeddedWalletId: "ew-1",
};
const external = {
  address: "0xBBbb000000000000000000000000000000000002",
  chain: "EVM",
  format: "blockchain",
  walletProvider: "metamask",
  oauthProvider: null,
  embeddedWalletId: null,
};
const googleOauth = {
  address: null,
  chain: null,
  format: "oauth",
  walletProvider: null,
  oauthProvider: "google",
  embeddedWalletId: null,
};
const appleOauth = { ...googleOauth, oauthProvider: "apple" };
const emailCred = {
  address: null,
  chain: null,
  format: "email",
  walletProvider: null,
  oauthProvider: null,
  embeddedWalletId: null,
};

test("canonical EOA = ví embedded (lowercase)", () => {
  assert.equal(
    pickCanonicalEoa([external, embedded]),
    "0xaaaa000000000000000000000000000000000001",
  );
});

test("external address = ví không embedded (lowercase)", () => {
  assert.equal(
    pickExternalAddress([embedded, external]),
    "0xbbbb000000000000000000000000000000000002",
  );
});

test("không có embedded ⇒ canonical null", () => {
  assert.equal(pickCanonicalEoa([external]), null);
});

test("không có external ⇒ external null", () => {
  assert.equal(pickExternalAddress([embedded]), null);
});

test("bỏ qua credential địa chỉ không hợp lệ", () => {
  const bad = { ...embedded, address: "not-an-address" };
  assert.equal(pickCanonicalEoa([bad]), null);
});

test("credential rỗng ⇒ null cả hai", () => {
  assert.equal(pickCanonicalEoa([]), null);
  assert.equal(pickExternalAddress([]), null);
});

test("ví embedded nhận diện qua walletProvider (không embeddedWalletId)", () => {
  // Ví embedded nhưng embeddedWalletId null, chỉ có walletProvider=embeddedWallet
  // (token/API thật minify có thể thiếu embeddedWalletId cho chính ví embedded).
  const embeddedByProvider = { ...embedded, embeddedWalletId: null };
  // external vẫn bỏ qua ví embedded (không nhầm thành ví ngoài).
  assert.equal(pickExternalAddress([embeddedByProvider]), null);
  // canonical fallback nhận ví embedded qua walletProvider=embeddedWallet.
  assert.equal(
    pickCanonicalEoa([embeddedByProvider, external]),
    "0xaaaa000000000000000000000000000000000001",
  );
});

// ─── Provider provenance (Phase 4A) ─────────────────────────────────────────

test("google JWT (oauth google + embedded) ⇒ chỉ chứng minh google", () => {
  const proven = deriveProvenProviders([googleOauth, embedded]);
  assert.deepEqual([...proven].sort(), ["google"]);
});

test("email OTP JWT (email + embedded) ⇒ chỉ chứng minh email_otp", () => {
  const proven = deriveProvenProviders([emailCred, embedded]);
  assert.deepEqual([...proven].sort(), ["email_otp"]);
});

test("external wallet JWT (ví ngoài + embedded) ⇒ chỉ chứng minh external_wallet", () => {
  const proven = deriveProvenProviders([external, embedded]);
  assert.deepEqual([...proven].sort(), ["external_wallet"]);
});

test("chỉ có embedded (chưa dùng phương thức nào) ⇒ không chứng minh provider nào", () => {
  const proven = deriveProvenProviders([embedded]);
  assert.equal(proven.size, 0);
});

test("oauth KHÔNG phải google (apple) ⇒ không chứng minh google", () => {
  const proven = deriveProvenProviders([appleOauth, embedded]);
  assert.equal(proven.has("google"), false);
  assert.equal(proven.size, 0);
});

test("Google JWT KHÔNG thể khai thành email_otp (thiếu bằng chứng)", () => {
  const proven = deriveProvenProviders([googleOauth, embedded]);
  // hint email_otp không có bằng chứng ⇒ reject
  assert.equal(resolveProvenProvider("email_otp", proven), null);
  // hint external_wallet cũng không có bằng chứng ⇒ reject
  assert.equal(resolveProvenProvider("external_wallet", proven), null);
  // đúng bằng chứng google ⇒ chấp nhận
  assert.equal(resolveProvenProvider("google", proven), "google");
});

test("email OTP JWT KHÔNG thể khai thành google", () => {
  const proven = deriveProvenProviders([emailCred, embedded]);
  assert.equal(resolveProvenProvider("google", proven), null);
  assert.equal(resolveProvenProvider("email_otp", proven), "email_otp");
});

test("external_wallet hint nhưng JWT chỉ có ví embedded ⇒ reject (thiếu ví ngoài)", () => {
  const proven = deriveProvenProviders([embedded]);
  assert.equal(resolveProvenProvider("external_wallet", proven), null);
});

test("không hint + đúng 1 bằng chứng ⇒ suy ra provider đó", () => {
  assert.equal(resolveProvenProvider(null, deriveProvenProviders([emailCred, embedded])), "email_otp");
  assert.equal(resolveProvenProvider(null, deriveProvenProviders([external, embedded])), "external_wallet");
});

test("nhiều credential đã liên kết + không hint ⇒ null (cần chỉ định)", () => {
  const proven = deriveProvenProviders([googleOauth, emailCred, embedded]);
  assert.deepEqual([...proven].sort(), ["email_otp", "google"]);
  assert.equal(resolveProvenProvider(null, proven), null);
  // hint hợp lệ chọn đúng nhánh có bằng chứng
  assert.equal(resolveProvenProvider("google", proven), "google");
  assert.equal(resolveProvenProvider("email_otp", proven), "email_otp");
});
