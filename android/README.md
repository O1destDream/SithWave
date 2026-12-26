# SithWave Android

This project packages the SithWave interface in an Android WebView and uses an Android foreground media service for audio playback, lock-screen controls, and notification actions. Music is opened directly from the folder selected through Android's document picker; the web library also keeps its offline copy and metadata in IndexedDB.

## Build

1. Install Android Studio with Android SDK Platform 35 and a JDK 17 runtime.
2. Open the `android` folder in Android Studio and allow Gradle sync to download the declared dependencies.
3. Choose **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
4. Install the generated debug APK on the phone.

Every push also runs the **Build Android APK** GitHub Actions workflow. Download the `sithwave-debug-apk` artifact from the completed workflow run to get `app-debug.apk`.

From a Windows terminal, the equivalent build command is `.\gradlew.bat assembleDebug` after `JAVA_HOME` points to JDK 17 and Android SDK Platform 35 is installed.

## Move data from the PWA

1. In the existing PWA, open the backup icon and export a SithWave JSON backup.
2. Open SithWave Android and add the same music folder. Android requires a new folder permission for the installed app.
3. Open the backup icon, import the JSON file, and confirm the result. Songs that cannot be matched are reported; existing library data is merged rather than deleted.

The backup contains library settings, favorites, playlists, ratings, and play counts, but not audio files. The original PWA database remains unchanged.

On Xiaomi, allow SithWave background activity and set its battery use to **No restrictions** if HyperOS pauses playback after the screen is locked.
