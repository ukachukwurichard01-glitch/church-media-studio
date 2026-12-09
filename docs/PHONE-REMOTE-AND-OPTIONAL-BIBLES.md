# PRIMORA phone remote and optional Bible packs

## Normal app build

The normal development and production builds do not fetch the 100-language Bible corpus. Bible packs are an optional preparation step.

Prepare one language pack:

```powershell
npm.cmd run bibles:prepare -- --file=amo-amo.txt
```

Prepare every translation in the catalog:

```powershell
npm.cmd run bibles:prepare -- --all
```

Prepared packs are cached under `public/bibles` and can be read offline after they are included in the app build.

## Phone remote

Open **Remote Control** in PRIMORA, generate a QR code, and scan it using a phone on the same trusted Wi-Fi network. The remote page is hosted by the desktop app on the local network and uses a random session token. No cloud service is involved. Stop the session to invalidate the pairing link.

Windows Firewall may ask whether to allow PRIMORA to communicate on a private network. Allow private-network access if you want the phone to connect.

## DroidCam-compatible phone camera

Install the DroidCam phone app and the matching Windows client/virtual-camera driver from its publisher. Connect both devices using the same Wi-Fi or USB, start the Windows client, then open **Live Composition** in PRIMORA and refresh the camera list. Select the DroidCam virtual camera as the video input.

PRIMORA uses the camera device exposed by Windows. The DroidCam app, drivers, and any third-party licence are not bundled with PRIMORA.


The remote-control feature is available from the PRIMORA sidebar under **Remote Control**. The optional camera device is selected in **Live Composition**.
