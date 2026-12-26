# SithWave Android

This project packages the SithWave interface in an Android WebView and uses an Android foreground media service for audio playback, lock-screen controls, and notification actions. Music is opened directly from the folder selected through Android's document picker; the web library also keeps its offline copy and metadata in IndexedDB.

## Build

1. Install Android Studio with Android SDK Platform 35 and a JDK 17 runtime.
2. Open the `android` folder in Android Studio and allow Gradle sync to download the declared dependencies.
3. Choose **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
4. Install the generated debug APK on the phone.

Every push also runs the **Build Android APK** GitHub Actions workflow. Download the `sithwave-debug-apk` artifact from the completed workflow run to get `app-debug.apk`.

From a Windows terminal, the equivalent build command is `.\gradlew.bat assembleDebug` after `JAVA_HOME` points to JDK 17 and Android SDK Platform 35 is installed.

## Stable APK signing for GitHub Actions

The signing keystore must not be committed to the repository. Create it once outside the repository with JDK 17:
 
```powershell
keytool -genkeypair -v -keystore "$env:USERPROFILE\sithwave-debug.keystore" -storetype JKS -alias sithwave -keyalg RSA -keysize 2048 -validity 10000
```

Convert it to Base64 without adding the keystore to Git:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\sithwave-debug.keystore")) | Set-Clipboard
```

In the GitHub repository, open **Settings > Secrets and variables > Actions** and add these repository secrets:

- `SITHWAVE_KEYSTORE_BASE64`: the Base64 value copied above
- `SITHWAVE_KEYSTORE_PASSWORD`: the keystore password
- `SITHWAVE_KEY_ALIAS`: `sithwave`
- `SITHWAVE_KEY_PASSWORD`: the key password

The workflow temporarily decodes the keystore on its runner, signs the debug APK with it, and deletes the temporary file. CI builds intentionally fail with a clear error until all signing secrets are configured. Keep a secure offline copy of the keystore and passwords; without them, future APKs cannot update installations signed by this key.

Android requires an update APK to have the same signing certificate as the installed app. Previously generated APKs may have used an ephemeral GitHub Actions debug key, so this change cannot guarantee a direct update from an older installation. If Android rejects the first APK signed with the new key, export the SithWave library backup before reinstalling, then reinstall the stable-signed APK, reselect the music folder, and import the backup. Future APKs signed with this key can be installed as normal updates without clearing app data.

GitHub Actions uses its increasing run number as the APK `versionCode`, so later pushes are valid newer app versions.

## Move data from the PWA

1. In the existing PWA, open the backup icon and export a SithWave JSON backup.
2. Open SithWave Android and add the same music folder. Android requires a new folder permission for the installed app.
3. Open the backup icon, import the JSON file, and confirm the result. Songs that cannot be matched are reported; existing library data is merged rather than deleted.

The backup contains library settings, favorites, playlists, ratings, and play counts, but not audio files. The original PWA database remains unchanged.

On Xiaomi, allow SithWave background activity and set its battery use to **No restrictions** if HyperOS pauses playback after the screen is locked.
