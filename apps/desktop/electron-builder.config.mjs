// The Windows installer and its update feed: npm run dist -w apps/desktop (see README → Installer and updates).
//
// Set at build time:
//   IA_SERVER_URL   the server the app signs in to (default http://localhost:8787)
//   IA_UPDATE_URL   where installed apps look for updates (default <IA_SERVER_URL>/updates)
// Signing, either way (without one, the installer is unsigned and Windows SmartScreen warns about it):
//   Azure Trusted Signing: WIN_SIGN_AZURE_ENDPOINT, WIN_SIGN_AZURE_ACCOUNT, WIN_SIGN_AZURE_PROFILE and
//     WIN_SIGN_PUBLISHER, plus AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET for the signing identity
//   A certificate file: CSC_LINK (a .pfx) and CSC_KEY_PASSWORD, which electron-builder reads itself

const serverUrl = (process.env.IA_SERVER_URL || "http://localhost:8787").replace(/\/$/, "");
const updateUrl = (process.env.IA_UPDATE_URL || `${serverUrl}/updates`).replace(/\/$/, "");

const azureSignOptions = process.env.WIN_SIGN_AZURE_ENDPOINT
  ? {
      endpoint: process.env.WIN_SIGN_AZURE_ENDPOINT,
      codeSigningAccountName: process.env.WIN_SIGN_AZURE_ACCOUNT,
      certificateProfileName: process.env.WIN_SIGN_AZURE_PROFILE,
      publisherName: process.env.WIN_SIGN_PUBLISHER,
    }
  : undefined;

/** @type {import("electron-builder").Configuration} */
export default {
  // Never change these two once people have installed the app: the id ties updates and shortcuts to the
  // installation, and the name is the folder settings and sessions live in (%APPDATA%\InterviewAssistance).
  appId: "com.interviewassistance.desktop",
  productName: "InterviewAssistance",
  directories: { output: "dist", buildResources: "build" },
  // The built app only; electron-builder adds package.json and the production node_modules. Never src/ or .env.
  // From node_modules, leave out what the app never loads: sources, other platforms' binaries, source maps.
  files: [
    "out/**/*",
    "!**/node_modules/katex/{src,contrib}/**",
    "!**/node_modules/uiohook-napi/{libuiohook,src}/**",
    "!**/node_modules/uiohook-napi/prebuilds/{darwin-*,linux-*,win32-arm64}/**",
    "!**/node_modules/**/*.map",
  ],
  // The Electron npm already installed, rather than downloading it again.
  electronDist: "../../node_modules/electron/dist",
  // uiohook-napi ships prebuilt N-API binaries, which work in any Electron version.
  npmRebuild: false,
  electronFuses: {
    // Ignore ELECTRON_RUN_AS_NODE, NODE_OPTIONS and --inspect, so nobody can run other code as the app.
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    // Only load the app from its archive, and check that the archive hasn't been changed.
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
    enableCookieEncryption: true,
  },
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "build/icon.ico",
    azureSignOptions,
    signtoolOptions: { signingHashAlgorithms: ["sha256"] },
  },
  // One click, per user: no admin prompt, installed to %LOCALAPPDATA%\Programs\interview-assistance.
  nsis: {
    oneClick: true,
    perMachine: false,
    artifactName: "InterviewAssistance-Setup-${version}.${ext}",
    deleteAppDataOnUninstall: false,
  },
  // latest.yml, the installer and its .blockmap go here (scripts/publish-update.mjs). One request per byte range,
  // because the server's static files support single ranges only.
  publish: { provider: "generic", url: updateUrl, useMultipleRangeRequest: false },
  // The installed package.json's name, which also names the install folder and the update cache
  // (%LOCALAPPDATA%\interview-assistance-updater). The workspace name, @interview-assistance/desktop, would make the
  // cache "@interview-assistancedesktop-updater".
  extraMetadata: { name: "interview-assistance" },
};
