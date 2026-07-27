#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const TARGET = path.join(
  __dirname,
  '..',
  'node_modules',
  'expo-modules-jsi',
  'apple',
  'Sources',
  'ExpoModulesJSI',
  'Coding',
  'JavaScriptCodable+Date.swift',
);

const BROKEN =
  'guard milliseconds.isFinite, abs(milliseconds) <= maxJavaScriptDateMilliseconds else {';
const FIXED =
  'guard milliseconds.isFinite, milliseconds.magnitude <= maxJavaScriptDateMilliseconds else {';

function main() {
  try {
    if (!fs.existsSync(TARGET)) {
      console.log(
        '[patch-expo-modules-jsi] File not found (skipping; iOS may not be prebuilt yet or the package may already include the fix): ' +
          TARGET,
      );
      return;
    }

    const content = fs.readFileSync(TARGET, 'utf8');

    if (content.includes(FIXED) && !content.includes(BROKEN)) {
      console.log('[patch-expo-modules-jsi] Already patched; no-op.');
      return;
    }

    if (!content.includes(BROKEN)) {
      console.warn(
        '[patch-expo-modules-jsi] Expected faulty line not found; skipping patch. ' +
          'A newer expo-modules-jsi version may have changed this file. If the native build fails with the Swift error ' +
          '"type of expression is ambiguous" in JavaScriptCodable+Date.swift, inspect it manually. File: ' +
          TARGET,
      );
      return;
    }

    const patched = content.split(BROKEN).join(FIXED);
    fs.writeFileSync(TARGET, patched, 'utf8');
    console.log('[patch-expo-modules-jsi] Patched: ' + TARGET);
  } catch (err) {
    console.warn('[patch-expo-modules-jsi] Skipping because the patch failed unexpectedly: ' + String(err));
  }
}

main();
