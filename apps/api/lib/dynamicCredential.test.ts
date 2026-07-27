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

test("canonical EOA is the lowercase embedded wallet", () => {
  assert.equal(
    pickCanonicalEoa([external, embedded]),
    "0xaaaa000000000000000000000000000000000001",
  );
});

test("external address is the lowercase non-embedded wallet", () => {
  assert.equal(
    pickExternalAddress([embedded, external]),
    "0xbbbb000000000000000000000000000000000002",
  );
});

test("missing embedded wallet yields a null canonical address", () => {
  assert.equal(pickCanonicalEoa([external]), null);
});

test("missing external wallet yields a null external address", () => {
  assert.equal(pickExternalAddress([embedded]), null);
});

test("credentials with invalid addresses are ignored", () => {
  const bad = { ...embedded, address: "not-an-address" };
  assert.equal(pickCanonicalEoa([bad]), null);
});

test("empty credentials yield null for both addresses", () => {
  assert.equal(pickCanonicalEoa([]), null);
  assert.equal(pickExternalAddress([]), null);
});

test("an embedded wallet is detected through walletProvider without embeddedWalletId", () => {
  const embeddedByProvider = { ...embedded, embeddedWalletId: null };
  assert.equal(pickExternalAddress([embeddedByProvider]), null);
  assert.equal(
    pickCanonicalEoa([embeddedByProvider, external]),
    "0xaaaa000000000000000000000000000000000001",
  );
});


test("a Google JWT with OAuth and embedded wallet proves only Google", () => {
  const proven = deriveProvenProviders([googleOauth, embedded]);
  assert.deepEqual([...proven].sort(), ["google"]);
});

test("an email OTP JWT with embedded wallet proves only email_otp", () => {
  const proven = deriveProvenProviders([emailCred, embedded]);
  assert.deepEqual([...proven].sort(), ["email_otp"]);
});

test("an external-wallet JWT with an embedded wallet proves only external_wallet", () => {
  const proven = deriveProvenProviders([external, embedded]);
  assert.deepEqual([...proven].sort(), ["external_wallet"]);
});

test("an embedded wallet alone does not prove any provider", () => {
  const proven = deriveProvenProviders([embedded]);
  assert.equal(proven.size, 0);
});

test("non-Google OAuth does not prove Google", () => {
  const proven = deriveProvenProviders([appleOauth, embedded]);
  assert.equal(proven.has("google"), false);
  assert.equal(proven.size, 0);
});

test("a Google JWT cannot claim email_otp without evidence", () => {
  const proven = deriveProvenProviders([googleOauth, embedded]);
  assert.equal(resolveProvenProvider("email_otp", proven), null);
  assert.equal(resolveProvenProvider("external_wallet", proven), null);
  assert.equal(resolveProvenProvider("google", proven), "google");
});

test("an email OTP JWT cannot claim Google", () => {
  const proven = deriveProvenProviders([emailCred, embedded]);
  assert.equal(resolveProvenProvider("google", proven), null);
  assert.equal(resolveProvenProvider("email_otp", proven), "email_otp");
});

test("an external_wallet hint is rejected when the JWT only has an embedded wallet", () => {
  const proven = deriveProvenProviders([embedded]);
  assert.equal(resolveProvenProvider("external_wallet", proven), null);
});

test("one credential without a hint infers that provider", () => {
  assert.equal(resolveProvenProvider(null, deriveProvenProviders([emailCred, embedded])), "email_otp");
  assert.equal(resolveProvenProvider(null, deriveProvenProviders([external, embedded])), "external_wallet");
});

test("multiple linked credentials without a hint return null and require an explicit provider", () => {
  const proven = deriveProvenProviders([googleOauth, emailCred, embedded]);
  assert.deepEqual([...proven].sort(), ["email_otp", "google"]);
  assert.equal(resolveProvenProvider(null, proven), null);
  assert.equal(resolveProvenProvider("google", proven), "google");
  assert.equal(resolveProvenProvider("email_otp", proven), "email_otp");
});
