package hr.sithwave.player;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebChromeClient;
import android.webkit.WebViewClient;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.documentfile.provider.DocumentFile;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final int REQUEST_MUSIC_FOLDER = 3101;
    private static final int REQUEST_NOTIFICATIONS = 3102;
    private static final int REQUEST_BACKUP_FILE = 3103;
    private static final int REQUEST_SAVE_BACKUP = 3104;
    private static final int REQUEST_SAVE_PLAYLIST = 3105;
    private static final int MAX_MEDIA_ARTWORK_INTENT_CHARS = 192 * 1024;
    private static final String APP_URL = "https://appassets.androidplatform.net/assets/public/index.html";
    private static final Pattern AUDIO_EXTENSION = Pattern.compile(".*\\.(mp3|flac|m4a|mp4|m4b|wav|ogg|opus|aac)$", Pattern.CASE_INSENSITIVE);

    private final ConcurrentHashMap<String, Uri> audioUris = new ConcurrentHashMap<>();
    private final ExecutorService folderScanner = Executors.newSingleThreadExecutor();
    private final ExecutorService backupWriter = Executors.newSingleThreadExecutor();
    private WebView webView;
    private WebViewAssetLoader assetLoader;
    private ValueCallback<Uri[]> backupFileCallback;
    private String pendingBackupJson;
    private String pendingPlaylistContent;

    private final BroadcastReceiver mediaEventReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (webView == null || !intent.hasExtra(PlaybackService.EXTRA_ACTION)) return;
            try {
                JSONObject payload = new JSONObject();
                if (intent.hasExtra(PlaybackService.EXTRA_SONG_ID)) {
                    payload.put("songId", intent.getStringExtra(PlaybackService.EXTRA_SONG_ID));
                }

                if (intent.hasExtra(PlaybackService.EXTRA_FAVORITE)) {
                    payload.put("favorite", intent.getBooleanExtra(PlaybackService.EXTRA_FAVORITE, false));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_SHUFFLE)) {
                    payload.put("shuffle", intent.getBooleanExtra(PlaybackService.EXTRA_SHUFFLE, false));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_LOOP_MODE)) {
                    payload.put("loopMode", intent.getStringExtra(PlaybackService.EXTRA_LOOP_MODE));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_POSITION)) {
                    payload.put("position", intent.getLongExtra(PlaybackService.EXTRA_POSITION, 0L) / 1000.0);
                }
                if (intent.hasExtra(PlaybackService.EXTRA_DURATION)) {
                    payload.put("duration", intent.getLongExtra(PlaybackService.EXTRA_DURATION, 0L) / 1000.0);
                }
                if (intent.hasExtra(PlaybackService.EXTRA_PLAYING)) {
                    payload.put("playing", intent.getBooleanExtra(PlaybackService.EXTRA_PLAYING, false));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_BUFFERING)) {
                    payload.put("buffering", intent.getBooleanExtra(PlaybackService.EXTRA_BUFFERING, false));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_RATE)) {
                    payload.put("rate", intent.getFloatExtra(PlaybackService.EXTRA_RATE, 1f));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_PLAY_COUNT)) {
                    payload.put("playCount", intent.getIntExtra(PlaybackService.EXTRA_PLAY_COUNT, 0));
                }
                if (intent.hasExtra(PlaybackService.EXTRA_MESSAGE)) {
                    payload.put("message", intent.getStringExtra(PlaybackService.EXTRA_MESSAGE));
                }
                String action = JSONObject.quote(intent.getStringExtra(PlaybackService.EXTRA_ACTION));
                String data = JSONObject.quote(payload.toString());
                runOnUiThread(() -> webView.evaluateJavascript(
                    "window.onSithWaveNativeAction&&window.onSithWaveNativeAction(" + action + "," + data + ")",
                    null
                ));
            } catch (JSONException error) {
                android.util.Log.e("SithWave", "Could not forward a media action to the player.", error);
            }
        }
    };

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        requestNotificationPermission();
        registerMediaEventReceiver();

        assetLoader = new WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/native-audio/", path -> openNativeAudio(path))
            .build();

        webView = new WebView(this);
        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
            Insets systemBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            view.setPadding(systemBars.left, systemBars.top, systemBars.right, systemBars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        webView.setBackgroundColor(0xff090c12);
        webView.addJavascriptInterface(new NativeBridge(), "SithWaveNative");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equals(uri.getScheme()) ||
                    !"appassets.androidplatform.net".equals(uri.getHost());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, android.webkit.WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (backupFileCallback != null) backupFileCallback.onReceiveValue(null);
                backupFileCallback = filePathCallback;
                boolean acceptsJson = false;
                boolean acceptsXspf = false;
                String[] acceptTypes = fileChooserParams.getAcceptTypes();
                if (acceptTypes != null) {
                    for (String type : acceptTypes) {
                        if ("application/json".equalsIgnoreCase(type)) acceptsJson = true;
                        if ("application/xspf+xml".equalsIgnoreCase(type) || ".xspf".equalsIgnoreCase(type)) {
                            acceptsXspf = true;
                        }
                    }
                }
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(acceptsJson && !acceptsXspf ? "application/json" : "*/*")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    startActivityForResult(intent, REQUEST_BACKUP_FILE);
                    return true;
                } catch (RuntimeException error) {
                    android.util.Log.e("SithWave", "Could not open the backup file picker.", error);
                    backupFileCallback.onReceiveValue(null);
                    backupFileCallback = null;
                    return false;
                }
            }
        });
        setContentView(webView);
        ViewCompat.requestApplyInsets(webView);
        webView.loadUrl(APP_URL);
    }

    private void registerMediaEventReceiver() {
        IntentFilter filter = new IntentFilter(PlaybackService.ACTION_WEB_EVENT);
        ContextCompat.registerReceiver(this, mediaEventReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQUEST_NOTIFICATIONS);
        }
    }

    private WebResourceResponse openNativeAudio(String token) {
        Uri uri = audioUris.get(token);
        if (uri == null) {
            android.util.Log.e("SithWave", "No selected audio file is registered for the requested token.");
            return nativeAudioError(404, "Not Found");
        }
        try {
            String mimeType = getContentResolver().getType(uri);
            if (mimeType == null) mimeType = "application/octet-stream";
            InputStream stream = getContentResolver().openInputStream(uri);
            if (stream == null) return nativeAudioError(404, "Not Found");
            return new WebResourceResponse(mimeType, null, stream);
        } catch (SecurityException error) {
            android.util.Log.e("SithWave", "Permission to read a selected audio file was denied.", error);
            return nativeAudioError(403, "Forbidden");
        } catch (IOException error) {
            android.util.Log.e("SithWave", "Could not read a selected audio file.", error);
            return nativeAudioError(500, "Read Error");
        }
    }

    private WebResourceResponse nativeAudioError(int statusCode, String reasonPhrase) {
        return new WebResourceResponse(
            "text/plain",
            "utf-8",
            statusCode,
            reasonPhrase,
            Collections.emptyMap(),
            new ByteArrayInputStream(new byte[0])
        );
    }

    private void openFolderPicker() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_MUSIC_FOLDER);
        } catch (ActivityNotFoundException | SecurityException error) {
            android.util.Log.e("SithWave", "Could not open the Android music-folder picker.", error);
            if (webView != null) {
                String message = JSONObject.quote("Android ne može otvoriti odabir glazbene mape. Provjeri sistemsku aplikaciju Datoteke.");
                webView.evaluateJavascript("window.onNativeFolderError&&window.onNativeFolderError(" + message + ")", null);
            }
        }
    }

    private void openBackupSavePicker(String backupJson, String fileName) {
        pendingBackupJson = backupJson;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json")
            .putExtra(Intent.EXTRA_TITLE, fileName)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_SAVE_BACKUP);
        } catch (ActivityNotFoundException | SecurityException error) {
            pendingBackupJson = null;
            android.util.Log.e("SithWave", "Could not open the backup save picker.", error);
            notifyBackupExportError("Android ne može otvoriti odabir lokacije za spremanje.");
        }
    }

    private void openPlaylistSavePicker(String playlistContent, String fileName) {
        pendingPlaylistContent = playlistContent;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(fileName.toLowerCase(java.util.Locale.ROOT).endsWith(".xspf")
                ? "application/xspf+xml" : "application/vnd.apple.mpegurl")
            .putExtra(Intent.EXTRA_TITLE, fileName)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_SAVE_PLAYLIST);
        } catch (ActivityNotFoundException | SecurityException error) {
            pendingPlaylistContent = null;
            android.util.Log.e("SithWave", "Could not open the playlist save picker.", error);
            notifyPlaylistExportError("Android ne može otvoriti odabir lokacije za spremanje playliste.");
        }
    }

    private void notifyPlaylistExportError(String message) {
        if (webView == null) return;
        String quotedMessage = JSONObject.quote(message);
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.onNativePlaylistExportError&&window.onNativePlaylistExportError(" + quotedMessage + ")",
                    null
                );
            }
        });
    }

    private void notifyBackupExportError(String message) {
        if (webView == null) return;
        String quotedMessage = JSONObject.quote(message);
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.onNativeBackupExportError&&window.onNativeBackupExportError(" + quotedMessage + ")",
                    null
                );
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, @Nullable Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_BACKUP_FILE) {
            if (backupFileCallback != null) {
                Uri[] result = resultCode == RESULT_OK && data != null && data.getData() != null
                    ? new Uri[] { data.getData() }
                    : null;
                backupFileCallback.onReceiveValue(result);
                backupFileCallback = null;
            }
            return;
        }
        if (requestCode == REQUEST_SAVE_BACKUP) {
            String backupJson = pendingBackupJson;
            pendingBackupJson = null;
            if (resultCode != RESULT_OK) return;
            Uri destination = data == null ? null : data.getData();
            if (destination == null || backupJson == null) {
                notifyBackupExportError("Nije odabrana lokacija za spremanje sigurnosne kopije.");
                return;
            }
            backupWriter.execute(() -> {
                try (OutputStream stream = getContentResolver().openOutputStream(destination, "w")) {
                    if (stream == null) throw new IOException("Odabranu datoteku nije moguće otvoriti za pisanje.");
                    stream.write(backupJson.getBytes(StandardCharsets.UTF_8));
                } catch (IOException | SecurityException error) {
                    android.util.Log.e("SithWave", "Could not save the library backup.", error);
                    notifyBackupExportError("Sigurnosna kopija nije se mogla spremiti: " +
                        (error.getMessage() == null ? "pogreška pri pisanju datoteke." : error.getMessage()));
                    return;
                }
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript("window.onNativeBackupExported&&window.onNativeBackupExported()", null);
                    }
                });
            });
            return;
        }
        if (requestCode == REQUEST_SAVE_PLAYLIST) {
            String playlistContent = pendingPlaylistContent;
            pendingPlaylistContent = null;
            if (resultCode != RESULT_OK) return;
            Uri destination = data == null ? null : data.getData();
            if (destination == null || playlistContent == null) {
                notifyPlaylistExportError("Nije odabrana lokacija za spremanje playliste.");
                return;
            }
            backupWriter.execute(() -> {
                try (OutputStream stream = getContentResolver().openOutputStream(destination, "w")) {
                    if (stream == null) throw new IOException("Odabranu datoteku nije moguće otvoriti za pisanje.");
                    stream.write(playlistContent.getBytes(StandardCharsets.UTF_8));
                } catch (IOException | SecurityException error) {
                    android.util.Log.e("SithWave", "Could not save the playlist.", error);
                    notifyPlaylistExportError("Playlista nije se mogla spremiti: " +
                        (error.getMessage() == null ? "pogreška pri pisanju datoteke." : error.getMessage()));
                    return;
                }
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript("window.onNativePlaylistExported&&window.onNativePlaylistExported()", null);
                    }
                });
            });
            return;
        }
        if (requestCode != REQUEST_MUSIC_FOLDER || resultCode != RESULT_OK || data == null || data.getData() == null) return;

        Uri treeUri = data.getData();
        int permissionFlags = data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
        try {
            getContentResolver().takePersistableUriPermission(treeUri, permissionFlags);
        } catch (SecurityException error) {
            android.util.Log.w("SithWave", "The folder grant could not be persisted; this import will still be attempted.", error);
        }

        webView.evaluateJavascript("window.onNativeFolderScanStarted&&window.onNativeFolderScanStarted()", null);
        folderScanner.execute(() -> scanMusicFolder(treeUri));
    }

    private void scanMusicFolder(Uri treeUri) {
        try {
            DocumentFile root = DocumentFile.fromTreeUri(this, treeUri);
            if (root == null || !root.isDirectory()) throw new IOException("Odabrana mapa nije dostupna.");
            JSONArray files = new JSONArray();
            audioUris.clear();
            FolderScanProgress progress = new FolderScanProgress();
            collectAudioFiles(root, root.getName() == null ? "" : root.getName(), files, progress);
            notifyFolderScanProgress(progress.entriesVisited, files.length());
            String json = JSONObject.quote(files.toString());
            runOnUiThread(() -> {
                if (webView != null) {
                    webView.evaluateJavascript(
                        "window.onNativeFolderSelected&&window.onNativeFolderSelected(JSON.parse(" + json + "))",
                        null
                    );
                }
            });
        } catch (Exception error) {
            android.util.Log.e("SithWave", "Could not scan the selected music folder.", error);
            String message = JSONObject.quote(error.getMessage() == null ? "Mapa se ne može pročitati." : error.getMessage());
            runOnUiThread(() -> {
                if (webView != null) {
                    webView.evaluateJavascript(
                        "window.onNativeFolderError&&window.onNativeFolderError(" + message + ")",
                        null
                    );
                }
            });
        }
    }

    private void collectAudioFiles(
        DocumentFile directory,
        String relativePath,
        JSONArray results,
        FolderScanProgress progress
    ) throws JSONException {
        for (DocumentFile child : directory.listFiles()) {
            progress.entriesVisited++;
            if (progress.entriesVisited % 50 == 0) {
                notifyFolderScanProgress(progress.entriesVisited, results.length());
            }
            String name = child.getName();
            if (name == null || name.startsWith(".")) continue;
            String path = relativePath.isEmpty() ? name : relativePath + "/" + name;
            if (child.isDirectory()) {
                collectAudioFiles(child, path, results, progress);
            } else if (child.isFile() && isAudioFile(name, child.getType())) {
                String token = UUID.randomUUID().toString();
                audioUris.put(token, child.getUri());
                JSONObject item = new JSONObject();
                item.put("name", name);
                item.put("path", path);
                item.put("size", child.length());
                item.put("lastModified", child.lastModified());
                item.put("type", child.getType() == null ? "" : child.getType());
                item.put("nativeUri", child.getUri().toString());
                item.put("url", "https://appassets.androidplatform.net/native-audio/" + token);
                results.put(item);
            }
        }
    }

    private void notifyFolderScanProgress(int entriesVisited, int audioFilesFound) {
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.onNativeFolderScanProgress&&window.onNativeFolderScanProgress(" +
                        entriesVisited + "," + audioFilesFound + ")",
                    null
                );
            }
        });
    }

    private static final class FolderScanProgress {
        int entriesVisited;
    }

    private boolean isAudioFile(String name, @Nullable String mimeType) {
        return (mimeType != null && mimeType.startsWith("audio/")) || AUDIO_EXTENSION.matcher(name).matches();
    }

    private void startPlaybackService(Intent intent) {
        if (Build.VERSION.SDK_INT >= 26) {
            ContextCompat.startForegroundService(this, intent);
        } else {
            startService(intent);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){return window.onSithWaveBack ? window.onSithWaveBack() : false;})()",
                value -> {
                    if (!"true".equals(value)) MainActivity.super.onBackPressed();
                }
            );
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        unregisterReceiver(mediaEventReceiver);
        folderScanner.shutdown();
        backupWriter.shutdown();
        if (backupFileCallback != null) {
            backupFileCallback.onReceiveValue(null);
            backupFileCallback = null;
        }
        if (webView != null) {
            webView.removeJavascriptInterface("SithWaveNative");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private final class NativeBridge {
        @JavascriptInterface
        public void selectMusicFolder() {
            runOnUiThread(MainActivity.this::openFolderPicker);
        }

        @JavascriptInterface
        public void exportBackup(String backupJson, String fileName) {
            if (backupJson == null || fileName == null) {
                notifyBackupExportError("Podaci sigurnosne kopije nisu valjani.");
                return;
            }
            runOnUiThread(() -> openBackupSavePicker(backupJson, fileName));
        }

        @JavascriptInterface
        public void exportPlaylist(String playlistContent, String fileName) {
            if (playlistContent == null || fileName == null) {
                notifyPlaylistExportError("Podaci playliste nisu valjani.");
                return;
            }
            runOnUiThread(() -> openPlaylistSavePicker(playlistContent, fileName));
        }

        @JavascriptInterface
        public void playQueue(String queueJson, int startIndex, boolean shuffle, String loopMode,
                              String shuffleOrderJson, String currentTrackJson) {
            long requestId = PlaybackService.stageQueueRequest(
                queueJson, startIndex, shuffle, loopMode, shuffleOrderJson);
            Intent intent = new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SET_QUEUE)
                .putExtra(PlaybackService.EXTRA_QUEUE_REQUEST_ID, requestId)
                .putExtra(PlaybackService.EXTRA_TRACK_JSON, currentTrackJson);
            startPlaybackService(intent);
        }

        @JavascriptInterface
        public void updateCurrentMetadata(String trackJson) {
            if (trackJson == null) return;
            try {
                JSONObject metadata = new JSONObject(trackJson);
                String artwork = metadata.optString("artwork", "");
                if (artwork.length() > MAX_MEDIA_ARTWORK_INTENT_CHARS) {
                    metadata.put("artwork", "");
                    android.util.Log.w("SithWave", "Omitted oversized media artwork to keep the Android intent small.");
                }
                startService(new Intent(MainActivity.this, PlaybackService.class)
                    .setAction(PlaybackService.ACTION_UPDATE_METADATA)
                    .putExtra(PlaybackService.EXTRA_TRACK_JSON, metadata.toString()));
            } catch (JSONException error) {
                android.util.Log.e("SithWave", "Could not prepare media metadata for the playback service.", error);
            }
        }

        @JavascriptInterface
        public void togglePlayback() {
            startService(remoteIntent("toggle"));
        }

        @JavascriptInterface
        public void skipNext() {
            startService(remoteIntent("next"));
        }

        @JavascriptInterface
        public void skipPrevious() {
            startService(remoteIntent("previous"));
        }

        @JavascriptInterface
        public void seekTo(double position) {
            startService(new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SEEK)
                .putExtra(PlaybackService.EXTRA_POSITION, Math.max(0L, Math.round(position * 1000.0))));
        }

        @JavascriptInterface
        public void setPlaybackRate(float rate) {
            startService(new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SET_RATE)
                .putExtra(PlaybackService.EXTRA_RATE, rate));
        }

        @JavascriptInterface
        public void setFavoriteState(String songId, boolean favorite) {
            Intent intent = new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SET_FAVORITE)
                .putExtra(PlaybackService.EXTRA_SONG_ID, songId)
                .putExtra(PlaybackService.EXTRA_FAVORITE, favorite);
            startService(intent);
        }

        @JavascriptInterface
        public void syncFavorites(String favoritesJson) {
            startService(new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SYNC_FAVORITES)
                .putExtra(PlaybackService.EXTRA_FAVORITES_JSON, favoritesJson));
        }

        @JavascriptInterface
        public void setPlaybackOptions(boolean shuffle, String loopMode, String shuffleOrderJson) {
            Intent intent = new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SET_OPTIONS)
                .putExtra(PlaybackService.EXTRA_SHUFFLE, shuffle)
                .putExtra(PlaybackService.EXTRA_LOOP_MODE, loopMode)
                .putExtra(PlaybackService.EXTRA_SHUFFLE_ORDER_JSON, shuffleOrderJson);
            startService(intent);
        }

        @JavascriptInterface
        public void setEqualizerBand(int band, int gainDb) {
            startService(new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_SET_EQUALIZER_BAND)
                .putExtra(PlaybackService.EXTRA_BAND, band)
                .putExtra(PlaybackService.EXTRA_GAIN, gainDb));
        }

        @JavascriptInterface
        public void resetEqualizer() {
            startService(new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_RESET_EQUALIZER));
        }

        @JavascriptInterface
        public void requestState() {
            startService(new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_REQUEST_STATE));
        }

        @JavascriptInterface
        public void stopSession() {
            startService(new Intent(MainActivity.this, PlaybackService.class).setAction(PlaybackService.ACTION_STOP));
        }

        @JavascriptInterface
        public String getSettings() {
            return PlaybackService.getSettingsJson(MainActivity.this);
        }

        private Intent remoteIntent(String action) {
            return new Intent(MainActivity.this, PlaybackService.class)
                .setAction(PlaybackService.ACTION_REMOTE)
                .putExtra(PlaybackService.EXTRA_ACTION, action);
        }
    }
}
