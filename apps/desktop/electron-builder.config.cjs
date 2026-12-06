// @ts-check
/**
 * Windows installer + auto-update configuration (electron-builder).
 *
 * Updates come from GitHub Releases of github.com/DRockoda/Clipper. A fork (or CI running in
 * another repository) points at its own releases through GITHUB_REPOSITORY, or explicitly:
 *
 *   CLIPPER_GH_OWNER=<github user or org>  CLIPPER_GH_REPO=<repo name>
 *
 * The repository must be public: installed apps download updates without a token.
 */
const [ciOwner, ciRepo] = (process.env.GITHUB_REPOSITORY ?? '').split('/');
const owner = process.env.CLIPPER_GH_OWNER || ciOwner || 'DRockoda';
const repo = process.env.CLIPPER_GH_REPO || ciRepo || 'Clipper';

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.theclipper.app',
  // npm workspaces hoist electron to the repo root, where electron-builder doesn't look.
  electronVersion: require('electron/package.json').version,
  productName: 'The Clipper',
  copyright: 'The Clipper contributors',
  directories: {
    output: 'release/${version}',
    buildResources: 'build',
  },
  // The workspace name (@clipper/desktop) would become the install folder; use a clean one.
  extraMetadata: { name: 'the-clipper' },
  // Everything the app needs is bundled into out/ by electron-vite, so no node_modules ship.
  files: ['out/**/*', 'package.json'],
  extraResources: [
    {
      // FFmpeg/FFprobe (GPL build from BtbN) — see resources/bin/FFMPEG-LICENSE.txt.
      from: '../../resources/bin',
      to: 'bin',
      filter: ['**/*'],
    },
    {
      // Licences of the bundled fonts (SIL OFL 1.1, Apache 2.0); Settings → About opens this folder.
      from: '../../resources/fonts',
      to: 'licenses/fonts',
      filter: ['*.txt', 'README.md'],
    },
    {
      // Built-in content packs (SPEC §9.4); newer versions download into the local data folder.
      from: '../../content/packs',
      to: 'content',
      filter: ['*.json'],
    },
  ],
  asar: true,
  npmRebuild: false,
  // The UI is English-only for now; skip Chromium's other ~50 locale packs.
  electronLanguages: ['en-US'],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.png',
    // Code signing is not set up yet (docs/SPEC.md §9.3). When it is, configure
    // azureSignOptions (Azure Trusted Signing) here.
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    artifactName: 'TheClipper-Setup-${version}.${ext}',
    shortcutName: 'The Clipper',
    uninstallDisplayName: 'The Clipper',
    createDesktopShortcut: 'always',
    createStartMenuShortcut: true,
    deleteAppDataOnUninstall: false,
    differentialPackage: true,
  },
  // Project and profile file associations arrive with projects (Stage 1–2):
  // fileAssociations: [
  //   { ext: 'clipper', name: 'The Clipper project', role: 'Editor' },
  //   { ext: 'clipprofile', name: 'The Clipper profile', role: 'Editor' },
  // ],
  publish: [{ provider: 'github', owner, repo, releaseType: 'release' }],
};
