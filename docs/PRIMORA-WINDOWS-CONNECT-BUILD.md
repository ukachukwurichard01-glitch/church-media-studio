# PRIMORA Windows Connect build

This workflow produces a Windows x64 NSIS installer and a ZIP containing the installer, a source ZIP, and build limitations.

## Start the build

Open the GitHub Actions workflow:

https://github.com/ukachukwurichard01-glitch/church-media-studio/actions/workflows/windows-connect-package.yml

Choose **Run workflow**, select branch **main**, then run it. The workflow checks out the development branch `primora-connect-account-discovery`, not the release branch.

When the run succeeds, open its run page and download the artifact named `PRIMORA-1.6.0-Connect-Windows`. The artifact contains `PRIMORA-1.6.0-Connect-Windows.zip`.

## Icon

The new vector icon source is `build/primora-icon.svg`. The Windows workflow renders it into multi-size `build/icon.ico` before running electron-builder, so the installer and installed app use the refreshed icon.

## What this test package does not include

- It does not deploy the Cloudflare worldwide gateway.
- It does not contain a native Android APK.
- It omits NDI native sender binaries because the runner does not have the NDI 6 SDK installed. NDI output therefore requires a separate SDK-enabled build.
- It is a development/test build from `primora-connect-account-discovery`; it is not a production release.

The build workflow does not publish a GitHub Release and does not trigger automatic paid upgrades.
