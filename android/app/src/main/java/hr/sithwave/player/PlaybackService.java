package hr.sithwave.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.media.app.NotificationCompat.MediaStyle;

import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import com.google.android.exoplayer2.C;
import com.google.android.exoplayer2.ExoPlayer;
import com.google.android.exoplayer2.MediaItem;
import com.google.android.exoplayer2.PlaybackException;
import com.google.android.exoplayer2.PlaybackParameters;
import com.google.android.exoplayer2.Player;
import com.google.android.exoplayer2.audio.AudioAttributes;
import com.google.android.exoplayer2.source.ShuffleOrder.DefaultShuffleOrder;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class PlaybackService extends Service {
    public static final String ACTION_WEB_EVENT = "hr.sithwave.player.WEB_EVENT";
    public static final String ACTION_SET_QUEUE = "hr.sithwave.player.SET_QUEUE";
    public static final String ACTION_UPDATE_METADATA = "hr.sithwave.player.UPDATE_METADATA";
    public static final String ACTION_SET_FAVORITE = "hr.sithwave.player.SET_FAVORITE";
    public static final String ACTION_SYNC_FAVORITES = "hr.sithwave.player.SYNC_FAVORITES";
    public static final String ACTION_SET_OPTIONS = "hr.sithwave.player.SET_OPTIONS";
    public static final String ACTION_REMOTE = "hr.sithwave.player.REMOTE";
    public static final String ACTION_SEEK = "hr.sithwave.player.SEEK";
    public static final String ACTION_SET_RATE = "hr.sithwave.player.SET_RATE";
    public static final String ACTION_SET_EQUALIZER_BAND = "hr.sithwave.player.SET_EQUALIZER_BAND";
    public static final String ACTION_RESET_EQUALIZER = "hr.sithwave.player.RESET_EQUALIZER";
    public static final String ACTION_REQUEST_STATE = "hr.sithwave.player.REQUEST_STATE";
    public static final String ACTION_STOP = "hr.sithwave.player.STOP";

    public static final String EXTRA_ACTION = "action";
    public static final String EXTRA_TRACK_JSON = "trackJson";
    public static final String EXTRA_FAVORITES_JSON = "favoritesJson";
    public static final String EXTRA_QUEUE_REQUEST_ID = "queueRequestId";
    public static final String EXTRA_SHUFFLE_ORDER_JSON = "shuffleOrderJson";
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_BUFFERING = "buffering";
    public static final String EXTRA_POSITION = "position";
    public static final String EXTRA_DURATION = "duration";
    public static final String EXTRA_RATE = "rate";
    public static final String EXTRA_SONG_ID = "songId";
    public static final String EXTRA_FAVORITE = "favorite";
    public static final String EXTRA_SHUFFLE = "shuffle";
    public static final String EXTRA_LOOP_MODE = "loopMode";
    public static final String EXTRA_MESSAGE = "message";
    public static final String EXTRA_BAND = "band";
    public static final String EXTRA_GAIN = "gain";
    public static final String EXTRA_PLAY_COUNT = "playCount";

    private static final String CHANNEL_ID = "sithwave_playback";
    private static final int NOTIFICATION_ID = 8201;
    private static final String PREFS_NAME = "sithwave_media_session";
    private static final String PREF_FAVORITES = "favorites";
    private static final String PREF_FAVORITES_INITIALIZED = "favoritesInitialized";
    private static final String PREF_RECENT = "recent";
    private static final String PREF_PLAY_COUNT_PREFIX = "playcount_";
    private static final String PREF_OPTIONS_INITIALIZED = "optionsInitialized";
    private static final int[] EQ_FREQUENCIES = { 60, 230, 910, 3600, 14000 };
    // Keep the navigation queue in-process instead of putting it in a Binder Intent.
    private static final Map<Long, QueueRequest> PENDING_QUEUE_REQUESTS = new HashMap<>();
    private static long nextQueueRequestId = 1L;

    static final class QueueRequest {
        final String queueJson;
        final int startIndex;
        final boolean shuffle;
        @Nullable final String loopMode;
        @Nullable final String shuffleOrderJson;

        QueueRequest(String queueJson, int startIndex, boolean shuffle,
                     @Nullable String loopMode, @Nullable String shuffleOrderJson) {
            this.queueJson = queueJson;
            this.startIndex = startIndex;
            this.shuffle = shuffle;
            this.loopMode = loopMode;
            this.shuffleOrderJson = shuffleOrderJson;
        }
    }

    static synchronized long stageQueueRequest(String queueJson, int startIndex, boolean shuffle,
                                              @Nullable String loopMode, @Nullable String shuffleOrderJson) {
        long requestId = nextQueueRequestId++;
        if (nextQueueRequestId <= 0L) nextQueueRequestId = 1L;
        while (PENDING_QUEUE_REQUESTS.containsKey(requestId)) {
            requestId = nextQueueRequestId++;
            if (nextQueueRequestId <= 0L) nextQueueRequestId = 1L;
        }
        PENDING_QUEUE_REQUESTS.put(requestId,
            new QueueRequest(queueJson, startIndex, shuffle, loopMode, shuffleOrderJson));
        return requestId;
    }

    private static synchronized QueueRequest takeQueueRequest(long requestId) {
        return PENDING_QUEUE_REQUESTS.remove(requestId);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService artworkReader = Executors.newSingleThreadExecutor();
    private final int[] equalizerGains = new int[5];
    private ExoPlayer player;
    private MediaSessionCompat mediaSession;
    private NotificationManager notificationManager;
    private Equalizer equalizer;
    private int equalizerAudioSessionId = C.AUDIO_SESSION_ID_UNSET;
    private String songId = "";
    private String title = "SithWave";
    private String artist = "";
    private String album = "";
    private String countedSongId = "";
    private String loopMode = "all";
    private Bitmap artwork;
    private boolean favorite;
    private boolean shuffle = true;
    private boolean foreground;

    private final Runnable progressUpdater = new Runnable() {
        @Override
        public void run() {
            if (player == null || mediaSession == null) return;
            updatePlaybackState();
            sendPlayerState("state", null);
            if (player.isPlaying()) handler.postDelayed(this, 1000);
        }
    };

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
            updateCurrentTrack();
            if (player.isPlaying()) recordCurrentPlay();
            sendPlayerState("track", null);
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (isPlaying) recordCurrentPlay();
            if (isPlaying && hasEqualizerGain()) ensureEqualizer();
            updatePlaybackState();
            updateNotification();
            sendPlayerState("state", null);
            handler.removeCallbacks(progressUpdater);
            if (isPlaying) handler.post(progressUpdater);
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_READY) updateSessionMetadata();
            updatePlaybackState();
            updateNotification();
            sendPlayerState("state", null);
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            sendWebEvent("error", error.getMessage() == null ? "Reprodukcija datoteke nije uspjela." : error.getMessage());
            if (foreground) {
                stopForeground(true);
                foreground = false;
            }
            stopSelf();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        notificationManager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        createNotificationChannel();
        player = new ExoPlayer.Builder(this).build();
        player.setAudioAttributes(new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build(), true);
        player.setWakeMode(C.WAKE_MODE_LOCAL);
        player.addListener(playerListener);

        mediaSession = new MediaSessionCompat(this, "SithWave");
        mediaSession.setFlags(MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS |
            MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                player.play();
            }

            @Override
            public void onPause() {
                player.pause();
            }

            @Override
            public void onStop() {
                stopPlayback();
            }

            @Override
            public void onSkipToPrevious() {
                skipPrevious();
            }

            @Override
            public void onSkipToNext() {
                player.seekToNextMediaItem();
            }

            @Override
            public void onSeekTo(long position) {
                player.seekTo(position);
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                handleCustomAction(action);
            }
        });
        mediaSession.setSessionActivity(createContentIntent());
        mediaSession.setActive(true);
        loadEqualizerGains();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) return START_NOT_STICKY;
        String action = intent.getAction();
        if (ACTION_SET_QUEUE.equals(action)) {
            startForegroundNotification();
            QueueRequest request = takeQueueRequest(intent.getLongExtra(EXTRA_QUEUE_REQUEST_ID, -1L));
            if (request != null) {
                setQueue(request.queueJson, request.startIndex, request.shuffle,
                    request.loopMode, request.shuffleOrderJson);
            } else {
                playCurrentTrackFromIntent(intent.getStringExtra(EXTRA_TRACK_JSON));
            }
        } else if (ACTION_UPDATE_METADATA.equals(action)) {
            updateCurrentMetadata(intent.getStringExtra(EXTRA_TRACK_JSON));
        } else if (ACTION_SET_FAVORITE.equals(action)) {
            setFavoriteState(
                intent.getStringExtra(EXTRA_SONG_ID),
                intent.getBooleanExtra(EXTRA_FAVORITE, false),
                false
            );
        } else if (ACTION_SYNC_FAVORITES.equals(action)) {
            syncFavorites(intent.getStringExtra(EXTRA_FAVORITES_JSON));
        } else if (ACTION_SET_OPTIONS.equals(action)) {
            setPlaybackOptions(
                intent.getBooleanExtra(EXTRA_SHUFFLE, shuffle),
                intent.getStringExtra(EXTRA_LOOP_MODE),
                intent.getStringExtra(EXTRA_SHUFFLE_ORDER_JSON)
            );
        } else if (ACTION_REMOTE.equals(action)) {
            handleRemoteAction(intent.getStringExtra(EXTRA_ACTION));
        } else if (ACTION_SEEK.equals(action)) {
            player.seekTo(intent.getLongExtra(EXTRA_POSITION, 0L));
        } else if (ACTION_SET_RATE.equals(action)) {
            setPlaybackRate(intent.getFloatExtra(EXTRA_RATE, 1f));
        } else if (ACTION_SET_EQUALIZER_BAND.equals(action)) {
            setEqualizerBand(intent.getIntExtra(EXTRA_BAND, -1), intent.getIntExtra(EXTRA_GAIN, 0));
        } else if (ACTION_RESET_EQUALIZER.equals(action)) {
            resetEqualizer();
        } else if (ACTION_REQUEST_STATE.equals(action)) {
            if (player.getCurrentMediaItem() != null) {
                updateCurrentTrack();
                sendPlayerState("state", null);
            }
        } else if (ACTION_STOP.equals(action)) {
            stopPlayback();
        }
        if (!foreground && !ACTION_SET_QUEUE.equals(action)) stopSelf(startId);
        return START_NOT_STICKY;
    }

    private void playCurrentTrackFromIntent(@Nullable String trackJson) {
        if (trackJson == null) {
            sendWebEvent("error", "Nije moguće otvoriti odabranu pjesmu.");
            stopForeground(true);
            foreground = false;
            stopSelf();
            return;
        }
        try {
            JSONArray queue = new JSONArray().put(new JSONObject(trackJson));
            setQueue(queue.toString(), 0, false, null, null);
        } catch (JSONException error) {
            android.util.Log.e("SithWave", "Could not read the selected playback track.", error);
            sendWebEvent("error", "Podaci odabrane pjesme nisu valjani.");
            stopForeground(true);
            foreground = false;
            stopSelf();
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void setQueue(@Nullable String queueJson, int startIndex, boolean shouldShuffle,
                          @Nullable String requestedLoopMode, @Nullable String shuffleOrderJson) {
        try {
            JSONArray queue = new JSONArray(queueJson == null ? "[]" : queueJson);
            if (queue.length() == 0) throw new JSONException("Red čekanja je prazan.");
            ArrayList<MediaItem> items = new ArrayList<>(queue.length());
            SharedPreferences.Editor storedCounts = getPreferences().edit();
            boolean hasNewCounts = false;
            for (int index = 0; index < queue.length(); index++) {
                JSONObject song = queue.getJSONObject(index);
                String id = song.getString("id");
                int storedCount = getPlayCount(id);
                int suppliedCount = song.optInt("playCount", 0);
                if (suppliedCount > storedCount) {
                    storedCounts.putInt(PREF_PLAY_COUNT_PREFIX + id, suppliedCount);
                    hasNewCounts = true;
                }
                Uri uri = Uri.parse(song.getString("uri"));
                if (!"content".equals(uri.getScheme()) && !"file".equals(uri.getScheme())) {
                    throw new JSONException("Pjesma nema valjanu lokalnu adresu.");
                }
                com.google.android.exoplayer2.MediaMetadata metadata =
                    new com.google.android.exoplayer2.MediaMetadata.Builder()
                        .setTitle(song.optString("title", "Unknown"))
                        .setArtist(song.optString("artist", "Unknown"))
                        .setAlbumTitle(song.optString("album", "Unknown"))
                        .build();
                items.add(new MediaItem.Builder()
                    .setMediaId(id)
                    .setUri(uri)
                    .setMediaMetadata(metadata)
                    .build());
            }
            if (hasNewCounts) storedCounts.apply();

            shuffle = shouldShuffle;
            countedSongId = "";
            if (isValidLoopMode(requestedLoopMode)) loopMode = requestedLoopMode;
            int safeIndex = Math.max(0, Math.min(startIndex, items.size() - 1));
            player.setMediaItems(items, safeIndex, 0L);
            int[] shuffleOrder = parseShuffleOrder(shuffleOrderJson, items.size());
            if (shuffleOrder != null) player.setShuffleOrder(new DefaultShuffleOrder(shuffleOrder, System.nanoTime()));
            player.setShuffleModeEnabled(shuffle);
            player.setRepeatMode(toRepeatMode(loopMode));
            player.prepare();
            player.play();
            getPreferences().edit()
                .putBoolean("shuffle", shuffle)
                .putString("loopMode", loopMode)
                .putBoolean(PREF_OPTIONS_INITIALIZED, true)
                .apply();
            updateCurrentTrack();
            updatePlaybackState();
            updateNotification();
        } catch (JSONException | IllegalArgumentException error) {
            android.util.Log.e("SithWave", "Could not create the Android playback queue.", error);
            sendWebEvent("error", error.getMessage() == null ? "Red čekanja nije moguće pokrenuti." : error.getMessage());
            stopForeground(true);
            foreground = false;
            stopSelf();
        }
    }

    @Nullable
    private int[] parseShuffleOrder(@Nullable String json, int length) throws JSONException {
        if (json == null || json.isEmpty()) return null;
        JSONArray values = new JSONArray(json);
        if (values.length() != length) return null;
        int[] order = new int[length];
        boolean[] seen = new boolean[length];
        for (int index = 0; index < length; index++) {
            int value = values.getInt(index);
            if (value < 0 || value >= length || seen[value]) return null;
            seen[value] = true;
            order[index] = value;
        }
        return order;
    }

    private void updateCurrentTrack() {
        MediaItem current = player.getCurrentMediaItem();
        if (current == null) return;
        songId = current.mediaId == null ? "" : current.mediaId;
        title = current.mediaMetadata.title == null ? "Unknown" : current.mediaMetadata.title.toString();
        artist = current.mediaMetadata.artist == null ? "Unknown" : current.mediaMetadata.artist.toString();
        album = current.mediaMetadata.albumTitle == null ? "Unknown" : current.mediaMetadata.albumTitle.toString();
        favorite = isFavorite(songId);
        artwork = null;
        updateSessionMetadata();
        updatePlaybackState();
        updateNotification();
        Uri uri = current.localConfiguration == null ? null : current.localConfiguration.uri;
        if (uri != null) loadEmbeddedArtwork(uri, songId);
    }

    private void updateCurrentMetadata(@Nullable String json) {
        if (json == null) return;
        try {
            JSONObject metadata = new JSONObject(json);
            String requestedId = metadata.optString("id", "");
            if (!requestedId.equals(songId)) return;
            title = metadata.optString("title", title);
            artist = metadata.optString("artist", artist);
            album = metadata.optString("album", album);
            favorite = metadata.optBoolean("favorite", favorite);
            shuffle = metadata.optBoolean("shuffle", shuffle);
            String requestedLoop = metadata.optString("loopMode", loopMode);
            if (isValidLoopMode(requestedLoop)) loopMode = requestedLoop;
            setFavoriteState(songId, favorite, false);
            String artData = metadata.optString("artwork", "");
            if (!artData.isEmpty()) artwork = decodeArtwork(artData);
            updateSessionMetadata();
            updatePlaybackState();
            updateNotification();
        } catch (JSONException error) {
            android.util.Log.e("SithWave", "Could not read player metadata.", error);
        }
    }

    private void loadEmbeddedArtwork(Uri uri, String forSongId) {
        artworkReader.execute(() -> {
            Bitmap bitmap = null;
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(this, uri);
                byte[] bytes = retriever.getEmbeddedPicture();
                if (bytes != null) bitmap = decodeArtworkBytes(bytes);
            } catch (RuntimeException error) {
                android.util.Log.w("SithWave", "Could not read embedded album artwork.", error);
            } finally {
                try {
                    retriever.release();
                } catch (IOException error) {
                    android.util.Log.w("SithWave", "Could not release the album artwork metadata retriever.", error);
                }
            }
            Bitmap result = bitmap;
            handler.post(() -> {
                if (result == null || !forSongId.equals(songId)) return;
                artwork = result;
                updateSessionMetadata();
                updateNotification();
            });
        });
    }

    @Nullable
    private Bitmap decodeArtwork(String dataUrl) {
        int separator = dataUrl.indexOf(',');
        if (separator < 0 || dataUrl.length() - separator > 3 * 1024 * 1024) return null;
        try {
            return decodeArtworkBytes(Base64.decode(dataUrl.substring(separator + 1), Base64.DEFAULT));
        } catch (IllegalArgumentException error) {
            android.util.Log.w("SithWave", "Could not decode the album cover for the media notification.", error);
            return null;
        }
    }

    @Nullable
    private Bitmap decodeArtworkBytes(byte[] bytes) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        int sampleSize = 1;
        while (bounds.outWidth / sampleSize > 512 || bounds.outHeight / sampleSize > 512) sampleSize *= 2;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sampleSize;
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
    }

    private void updateSessionMetadata() {
        if (mediaSession == null) return;
        long duration = player == null || player.getDuration() == C.TIME_UNSET
            ? 0L
            : Math.max(0L, player.getDuration());
        MediaMetadataCompat.Builder metadata = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, songId)
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
        if (artwork != null) metadata.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artwork);
        mediaSession.setMetadata(metadata.build());
    }

    private void updatePlaybackState() {
        if (mediaSession == null || player == null) return;
        long actions = PlaybackStateCompat.ACTION_PLAY |
            PlaybackStateCompat.ACTION_PAUSE |
            PlaybackStateCompat.ACTION_PLAY_PAUSE |
            PlaybackStateCompat.ACTION_STOP |
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT |
            PlaybackStateCompat.ACTION_SEEK_TO;
        int state = player.isPlaying()
            ? PlaybackStateCompat.STATE_PLAYING
            : player.getPlaybackState() == Player.STATE_ENDED
                ? PlaybackStateCompat.STATE_STOPPED
                : player.getPlaybackState() == Player.STATE_BUFFERING
                    ? PlaybackStateCompat.STATE_BUFFERING
                    : PlaybackStateCompat.STATE_PAUSED;
        PlaybackStateCompat.Builder builder = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, player.getCurrentPosition(), player.getPlaybackParameters().speed, SystemClock.elapsedRealtime());
        builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
            "favorite",
            favorite ? "Ukloni iz favorita" : "Dodaj u favorite",
            favorite ? R.drawable.ic_heart_filled : R.drawable.ic_heart
        ).build());
        builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
            "shuffle",
            shuffle ? "Isključi nasumičnu reprodukciju" : "Uključi nasumičnu reprodukciju",
            shuffle ? R.drawable.ic_shuffle : R.drawable.ic_shuffle_off
        ).build());
        builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
            "repeat",
            loopLabel(),
            loopMode.equals("one") ? R.drawable.ic_repeat_one : R.drawable.ic_repeat
        ).build());
        builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
            "stop",
            "Zatvori player",
            R.drawable.ic_close
        ).build());
        mediaSession.setPlaybackState(builder.build());
    }

    private void sendPlayerState(String action, @Nullable String message) {
        if (player == null) return;
        Intent intent = new Intent(ACTION_WEB_EVENT)
            .setPackage(getPackageName())
            .putExtra(EXTRA_ACTION, action)
            .putExtra(EXTRA_SONG_ID, songId)
            .putExtra(EXTRA_POSITION, Math.max(0L, player.getCurrentPosition()))
            .putExtra(EXTRA_DURATION, Math.max(0L, player.getDuration() == C.TIME_UNSET ? 0L : player.getDuration()))
            .putExtra(EXTRA_PLAYING, player.isPlaying())
            .putExtra(EXTRA_BUFFERING, player.getPlaybackState() == Player.STATE_BUFFERING)
            .putExtra(EXTRA_RATE, player.getPlaybackParameters().speed)
            .putExtra(EXTRA_PLAY_COUNT, getPlayCount(songId))
            .putExtra(EXTRA_FAVORITE, favorite)
            .putExtra(EXTRA_SHUFFLE, shuffle)
            .putExtra(EXTRA_LOOP_MODE, loopMode);
        if (message != null) intent.putExtra(EXTRA_MESSAGE, message);
        sendBroadcast(intent);
    }

    private void updateNotification() {
        if (mediaSession == null || player == null) return;
        Notification notification = buildNotification();
        if (foreground) notificationManager.notify(NOTIFICATION_ID, notification);
        else startForegroundNotification();
    }

    private void startForegroundNotification() {
        if (mediaSession == null) return;
        startForeground(NOTIFICATION_ID, buildNotification());
        foreground = true;
    }

    private Notification buildNotification() {
        boolean isPlaying = player != null && player.isPlaying();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_sithwave)
            .setContentTitle(title.isEmpty() ? "SithWave" : title)
            .setContentText(artist)
            .setSubText(album)
            .setLargeIcon(artwork)
            .setContentIntent(createContentIntent())
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(isPlaying)
            .addAction(R.drawable.ic_previous, "Prethodna pjesma", remoteAction("previous", 0))
            .addAction(isPlaying ? R.drawable.ic_pause : R.drawable.ic_play, isPlaying ? "Pauziraj" : "Pusti", remoteAction(isPlaying ? "pause" : "play", 1))
            .addAction(R.drawable.ic_next, "Sljedeća pjesma", remoteAction("next", 2))
            .addAction(favorite ? R.drawable.ic_heart_filled : R.drawable.ic_heart, favorite ? "Ukloni iz favorita" : "Dodaj u favorite", remoteAction("favorite", 3))
            .addAction(shuffle ? R.drawable.ic_shuffle : R.drawable.ic_shuffle_off,
                shuffle ? "Isključi nasumičnu reprodukciju" : "Uključi nasumičnu reprodukciju",
                remoteAction("shuffle", 4))
            .addAction(loopMode.equals("one") ? R.drawable.ic_repeat_one : R.drawable.ic_repeat, loopLabel(), remoteAction("repeat", 5))
            .setStyle(new MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2)
                .setShowCancelButton(true)
                .setCancelButtonIntent(remoteAction("stop", 6)));
        return builder.build();
    }

    private PendingIntent remoteAction(String action, int requestCode) {
        Intent intent = new Intent(this, PlaybackService.class)
            .setAction(ACTION_REMOTE)
            .putExtra(EXTRA_ACTION, action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getService(this, requestCode, intent, flags);
    }

    private PendingIntent createContentIntent() {
        Intent intent = new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(this, 0, intent, flags);
    }

    private void handleCustomAction(String action) {
        handleRemoteAction(action);
    }

    private void handleRemoteAction(@Nullable String action) {
        if (action == null || player == null) return;
        switch (action) {
            case "toggle":
                if (player.isPlaying()) player.pause();
                else player.play();
                break;
            case "play":
                player.play();
                break;
            case "pause":
                player.pause();
                break;
            case "stop":
                stopPlayback();
                return;
            case "previous":
                skipPrevious();
                break;
            case "next":
                player.seekToNextMediaItem();
                break;
            case "favorite":
                setFavoriteState(songId, !isFavorite(songId), true);
                break;
            case "shuffle":
                setPlaybackOptions(!shuffle, loopMode, null);
                sendWebEvent("shuffle", shuffle);
                break;
            case "repeat":
                String nextLoop = loopMode.equals("all") ? "one" : loopMode.equals("one") ? "off" : "all";
                setPlaybackOptions(shuffle, nextLoop, null);
                sendWebEvent("loop", loopMode);
                break;
            default:
                break;
        }
        updatePlaybackState();
        updateNotification();
    }

    private void skipPrevious() {
        if (player.getCurrentPosition() > 4000) {
            player.seekTo(0L);
        } else if (player.hasPreviousMediaItem()) {
            player.seekToPreviousMediaItem();
        } else {
            player.seekTo(0L);
        }
    }

    private void stopPlayback() {
        if (player != null) {
            player.pause();
            player.seekTo(0L);
        }
        sendPlayerState("stop", null);
        if (foreground) {
            stopForeground(true);
            foreground = false;
        }
        stopSelf();
    }

    private void setFavoriteState(@Nullable String id, boolean value, boolean notifyWeb) {
        if (id == null || id.isEmpty()) return;
        Set<String> favorites = new HashSet<>(getPreferences().getStringSet(PREF_FAVORITES, new HashSet<>()));
        if (value) favorites.add(id);
        else favorites.remove(id);
        getPreferences().edit()
            .putStringSet(PREF_FAVORITES, favorites)
            .putBoolean(PREF_FAVORITES_INITIALIZED, true)
            .apply();
        if (id.equals(songId)) {
            favorite = value;
            updatePlaybackState();
            updateNotification();
        }
        if (notifyWeb) sendWebEvent("favorite", id, value);
    }

    private void recordCurrentPlay() {
        if (songId.isEmpty() || songId.equals(countedSongId)) return;
        countedSongId = songId;
        SharedPreferences preferences = getPreferences();
        int playCount = getPlayCount(songId) + 1;
        JSONArray recent = new JSONArray();
        Set<String> seen = new HashSet<>();
        seen.add(songId);
        recent.put(songId);
        try {
            JSONArray previous = new JSONArray(preferences.getString(PREF_RECENT, "[]"));
            for (int index = 0; index < previous.length() && recent.length() < 100; index++) {
                String id = previous.optString(index, "");
                if (!id.isEmpty() && seen.add(id)) recent.put(id);
            }
        } catch (JSONException error) {
            android.util.Log.w("SithWave", "Could not read the native recent-play history.", error);
        }
        preferences.edit()
            .putInt(PREF_PLAY_COUNT_PREFIX + songId, playCount)
            .putString(PREF_RECENT, recent.toString())
            .apply();
    }

    private int getPlayCount(String id) {
        if (id == null || id.isEmpty()) return 0;
        return getPreferences().getInt(PREF_PLAY_COUNT_PREFIX + id, 0);
    }

    private void syncFavorites(@Nullable String json) {
        if (json == null) return;
        try {
            JSONArray values = new JSONArray(json);
            Set<String> favorites = new HashSet<>();
            for (int index = 0; index < values.length(); index++) {
                String id = values.optString(index, "");
                if (!id.isEmpty()) favorites.add(id);
            }
            getPreferences().edit()
                .putStringSet(PREF_FAVORITES, favorites)
                .putBoolean(PREF_FAVORITES_INITIALIZED, true)
                .apply();
            favorite = favorites.contains(songId);
            updatePlaybackState();
            if (foreground) updateNotification();
        } catch (JSONException error) {
            android.util.Log.e("SithWave", "Could not synchronize favorites with the Android service.", error);
            sendWebEvent("error", "Favoriti se nisu mogli sinkronizirati s Android playerom.");
        }
    }

    private void setPlaybackOptions(boolean enabledShuffle, @Nullable String requestedLoopMode,
                                    @Nullable String shuffleOrderJson) {
        if (enabledShuffle && player.getMediaItemCount() > 0) {
            int[] requestedOrder = null;
            if (shuffleOrderJson != null && !shuffleOrderJson.isEmpty()) {
                try {
                    requestedOrder = parseShuffleOrder(shuffleOrderJson, player.getMediaItemCount());
                } catch (JSONException error) {
                    android.util.Log.w("SithWave", "Could not apply the requested shuffle order.", error);
                }
            }
            if (requestedOrder != null) {
                player.setShuffleOrder(new DefaultShuffleOrder(requestedOrder, System.nanoTime()));
            } else if (!shuffle) {
                player.setShuffleOrder(new DefaultShuffleOrder(player.getMediaItemCount(), System.nanoTime()));
            }
        }
        shuffle = enabledShuffle;
        if (isValidLoopMode(requestedLoopMode)) loopMode = requestedLoopMode;
        player.setShuffleModeEnabled(shuffle);
        player.setRepeatMode(toRepeatMode(loopMode));
        getPreferences().edit()
            .putBoolean("shuffle", shuffle)
            .putString("loopMode", loopMode)
            .putBoolean(PREF_OPTIONS_INITIALIZED, true)
            .apply();
        updatePlaybackState();
        if (foreground) updateNotification();
    }

    private void setPlaybackRate(float rate) {
        float safeRate = Math.max(0.5f, Math.min(1.75f, rate));
        player.setPlaybackParameters(new PlaybackParameters(safeRate));
        updatePlaybackState();
        sendPlayerState("state", null);
    }

    private void setEqualizerBand(int index, int gainDb) {
        if (index < 0 || index >= equalizerGains.length) return;
        equalizerGains[index] = Math.max(-12, Math.min(12, gainDb));
        getPreferences().edit().putInt("eq_" + index, equalizerGains[index]).apply();
        if (!ensureEqualizer()) return;
        try {
            short band = findNearestBand(EQ_FREQUENCIES[index] * 1000);
            short[] range = equalizer.getBandLevelRange();
            short level = (short) Math.max(range[0], Math.min(range[1], equalizerGains[index] * 100));
            equalizer.setBandLevel(band, level);
        } catch (RuntimeException error) {
            android.util.Log.e("SithWave", "Android equalizer could not apply a band.", error);
            sendWebEvent("error", "Equalizer nije dostupan na ovom uređaju.");
        }
    }

    private void resetEqualizer() {
        Arrays.fill(equalizerGains, 0);
        SharedPreferences.Editor editor = getPreferences().edit();
        for (int index = 0; index < equalizerGains.length; index++) editor.putInt("eq_" + index, 0);
        editor.apply();
        if (!ensureEqualizer()) return;
        try {
            short[] range = equalizer.getBandLevelRange();
            short level = (short) Math.max(range[0], Math.min(range[1], 0));
            for (short band = 0; band < equalizer.getNumberOfBands(); band++) equalizer.setBandLevel(band, level);
        } catch (RuntimeException error) {
            android.util.Log.e("SithWave", "Android equalizer could not be reset.", error);
            sendWebEvent("error", "Equalizer nije moguće resetirati.");
        }
    }

    private boolean ensureEqualizer() {
        int audioSessionId = player.getAudioSessionId();
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET) return false;
        if (equalizer != null && equalizerAudioSessionId == audioSessionId) return true;
        releaseEqualizer();
        try {
            equalizer = new Equalizer(0, audioSessionId);
            equalizer.setEnabled(true);
            equalizerAudioSessionId = audioSessionId;
            for (int index = 0; index < equalizerGains.length; index++) {
                short band = findNearestBand(EQ_FREQUENCIES[index] * 1000);
                short[] range = equalizer.getBandLevelRange();
                short level = (short) Math.max(range[0], Math.min(range[1], equalizerGains[index] * 100));
                equalizer.setBandLevel(band, level);
            }
            return true;
        } catch (RuntimeException error) {
            android.util.Log.e("SithWave", "Android equalizer could not be enabled.", error);
            releaseEqualizer();
            sendWebEvent("error", "Equalizer nije dostupan na ovom uređaju.");
            return false;
        }
    }

    private short findNearestBand(int frequencyMilliHz) {
        short selected = 0;
        long nearest = Long.MAX_VALUE;
        for (short band = 0; band < equalizer.getNumberOfBands(); band++) {
            long distance = Math.abs((long) equalizer.getCenterFreq(band) - frequencyMilliHz);
            if (distance < nearest) {
                nearest = distance;
                selected = band;
            }
        }
        return selected;
    }

    private void loadEqualizerGains() {
        for (int index = 0; index < equalizerGains.length; index++) {
            equalizerGains[index] = getPreferences().getInt("eq_" + index, 0);
        }
    }

    private boolean hasEqualizerGain() {
        for (int gain : equalizerGains) {
            if (gain != 0) return true;
        }
        return false;
    }

    private void releaseEqualizer() {
        if (equalizer != null) {
            equalizer.release();
            equalizer = null;
        }
        equalizerAudioSessionId = C.AUDIO_SESSION_ID_UNSET;
    }

    private static int toRepeatMode(String mode) {
        if ("one".equals(mode)) return Player.REPEAT_MODE_ONE;
        if ("all".equals(mode)) return Player.REPEAT_MODE_ALL;
        return Player.REPEAT_MODE_OFF;
    }

    private static boolean isValidLoopMode(@Nullable String value) {
        return "all".equals(value) || "one".equals(value) || "off".equals(value);
    }

    private boolean isFavorite(String id) {
        return id != null && !id.isEmpty() &&
            getPreferences().getStringSet(PREF_FAVORITES, new HashSet<>()).contains(id);
    }

    private String loopLabel() {
        if (loopMode.equals("all")) return "Ponavljaj ovu pjesmu";
        if (loopMode.equals("one")) return "Isključi ponavljanje";
        return "Uključi ponavljanje";
    }

    private void sendWebEvent(String action, boolean value) {
        Intent intent = new Intent(ACTION_WEB_EVENT)
            .setPackage(getPackageName())
            .putExtra(EXTRA_ACTION, action)
            .putExtra(EXTRA_SHUFFLE, value);
        sendBroadcast(intent);
    }

    private void sendWebEvent(String action, String id, boolean value) {
        Intent intent = new Intent(ACTION_WEB_EVENT)
            .setPackage(getPackageName())
            .putExtra(EXTRA_ACTION, action)
            .putExtra(EXTRA_SONG_ID, id)
            .putExtra(EXTRA_FAVORITE, value);
        sendBroadcast(intent);
    }

    private void sendWebEvent(String action, String value) {
        Intent intent = new Intent(ACTION_WEB_EVENT)
            .setPackage(getPackageName())
            .putExtra(EXTRA_ACTION, action);
        if ("loop".equals(action)) intent.putExtra(EXTRA_LOOP_MODE, value);
        else intent.putExtra(EXTRA_MESSAGE, value);
        sendBroadcast(intent);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "SithWave reprodukcija",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Kontrole glazbe i trenutačna pjesma");
        notificationManager.createNotificationChannel(channel);
    }

    private SharedPreferences getPreferences() {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    }

    public static String getSettingsJson(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        JSONObject settings = new JSONObject();
        try {
            settings.put("favorites", new JSONArray(preferences.getStringSet(PREF_FAVORITES, new HashSet<>())));
            settings.put("favoritesInitialized", preferences.getBoolean(PREF_FAVORITES_INITIALIZED, false));
            JSONObject playCounts = new JSONObject();
            for (String key : preferences.getAll().keySet()) {
                if (!key.startsWith(PREF_PLAY_COUNT_PREFIX)) continue;
                Object value = preferences.getAll().get(key);
                if (value instanceof Integer) playCounts.put(key.substring(PREF_PLAY_COUNT_PREFIX.length()), value);
            }
            settings.put("playCounts", playCounts);
            settings.put("recent", new JSONArray(preferences.getString(PREF_RECENT, "[]")));
            boolean initialized = preferences.getBoolean(PREF_OPTIONS_INITIALIZED, false);
            settings.put("optionsInitialized", initialized);
            if (initialized) {
                settings.put("shuffle", preferences.getBoolean("shuffle", true));
                settings.put("loopMode", preferences.getString("loopMode", "all"));
            }
            return settings.toString();
        } catch (JSONException error) {
            android.util.Log.e("SithWave", "Could not serialize native playback settings.", error);
            return "{\"favorites\":[],\"optionsInitialized\":false}";
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(progressUpdater);
        artworkReader.shutdown();
        releaseEqualizer();
        if (player != null) {
            player.removeListener(playerListener);
            player.release();
            player = null;
        }
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        if (foreground) stopForeground(true);
        foreground = false;
        super.onDestroy();
    }
}
