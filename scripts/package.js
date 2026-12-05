'use strict';

// Builds dist/Charcoal-darwin-<arch>/Charcoal.app, then hardens it with Electron fuses.
// Usage: npm run package

const path = require('node:path');
const { packager } = require('@electron/packager');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

const ROOT = path.join(__dirname, '..');

(async () => {
  const [outDir] = await packager({
    dir: ROOT,
    out: path.join(ROOT, 'dist'),
    name: 'Charcoal',
    appBundleId: 'local.charcoal',
    platform: 'darwin',
    arch: process.arch,
    icon: path.join(ROOT, 'build/icon'), // no extension: packager picks icon.icns for darwin
    overwrite: true,
    prune: true,
    // node-pty's .node binary and spawn-helper must live outside the asar to be loaded/executed.
    asar: { unpackDir: 'node_modules/node-pty' },
    ignore: [/^\/(dist|build|docs|scripts)(\/|$)/, /^\/README(-ja)?\.md$/, /^\/\.git/],
  });

  const appPath = path.join(outDir, 'Charcoal.app');
  await flipFuses(appPath, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: true, // re-sign ad hoc after patching the binary
    [FuseV1Options.RunAsNode]: false,                             // no ELECTRON_RUN_AS_NODE
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,  // no NODE_OPTIONS injection
    [FuseV1Options.EnableNodeCliInspectArguments]: false,         // no --inspect
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,  // app.asar must match Info.plist hash
    [FuseV1Options.OnlyLoadAppFromAsar]: true,                    // ignore a loose app/ folder
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,      // app uses app://, not file://
  });
  console.log(`BUILT ${appPath}`);
})().catch((e) => { console.error(e); process.exit(1); });
