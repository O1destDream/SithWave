const DEFAULT_ARTWORK = './default-artwork.png';
// ===== SIGURNI KLIKOVI ZA MINI PLAYER (OTVARANJE, FAVORIT, PLAY/PAUZA) =====
document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;

  if (e.target.closest('#mini-fav')) {
    e.stopImmediatePropagation();
    const song = state.currentQueue[state.currentIndex];
    if (!song) return;
    if (state.favorites.has(song.id)) state.favorites.delete(song.id);
    else state.favorites.add(song.id);
    if (window.SithWaveNative) {
      window.SithWaveNative.setFavoriteState(song.id, state.favorites.has(song.id));
      updateMediaSession(song);
    }
    saveMeta();
    updatePlayerUI(song);
    renderList();
    return;
  }

  if (e.target.closest('#mini-play')) {
    e.stopImmediatePropagation();
    if (window.SithWaveNative) window.SithWaveNative.togglePlayback();
    else if (audio.paused) audio.play();
    else audio.pause();
    return;
  }

  if (e.target.closest('#open-full-player')) {
    e.stopImmediatePropagation();
    document.getElementById('full-player')?.classList.remove('hidden');
  }
}, true);


const MAX_MEDIA_ARTWORK_BLOB_BYTES = 128 * 1024;
const PLAYER_ICONS = {
  play: '<path fill="currentColor" stroke="none" d="m8 5 12 7-12 7z"/>',
  pause: '<path fill="currentColor" stroke="none" d="M7 5h4v14H7zM15 5h4v14h-4z"/>',
  heart: '<path d="M20.8 4.6a5.4 5.4 0 0 0-7.6 0L12 5.8l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6l1.2 1.2L12 21l7.6-7.6 1.2-1.2a5.4 5.4 0 0 0 0-7.6Z"/>',
  heartFilled: '<path fill="currentColor" stroke="none" d="M20.8 4.6a5.4 5.4 0 0 0-7.6 0L12 5.8l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6l1.2 1.2L12 21l7.6-7.6 1.2-1.2a5.4 5.4 0 0 0 0-7.6Z"/>'
};
const SORT_FIELDS = {
  title: 'Ime',
  artist: 'Izvođač',
  album: 'Album',
  rating: 'Ocjena',
  plays: 'Broj slušanja',
  added: 'Datum dodavanja',
  genre: 'Žanr',
  year: 'Godina'
};
const SORT_CONTEXT_FIELDS = {
  all: ['title', 'artist', 'album', 'rating', 'plays', 'added', 'genre', 'year'],
  favorites: ['added'],
  recent: [],
  'most-played': ['plays'],
  'playlists-root': ['title', 'added'],
  'playlists-songs': ['title', 'added'],
  'artists-root': ['artist'],
  'artists-songs': ['title', 'added'],
  'albums-root': ['album'],
  'albums-songs': ['title', 'added'],
  'genres-root': ['genre'],
  'genres-songs': ['title', 'added']
};

function createDefaultSortPreferences() {
  const preferences = {};
  Object.entries(SORT_CONTEXT_FIELDS).forEach(([context, fields]) => {
    const by = context === 'most-played' ? 'plays' : fields[0] || 'added';
    preferences[context] = { by, asc: !['plays', 'added'].includes(by) };
  });
  return preferences;
}

function normalizeSortPreferences(value) {
  const preferences = createDefaultSortPreferences();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return preferences;
  Object.entries(SORT_CONTEXT_FIELDS).forEach(([context, fields]) => {
    const saved = value[context];
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !fields.length) return;
    if (!fields.includes(saved.by)) return;
    preferences[context].by = saved.by;
    if (typeof saved.asc === 'boolean') preferences[context].asc = saved.asc;
  });
  return preferences;
}

function getSortContextKey() {
  if (['playlists', 'artists', 'albums', 'genres'].includes(state.tab)) {
    return `${state.tab}-${state.selectedGroup ? 'songs' : 'root'}`;
  }
  return state.tab;
}

function getPlaylistCreatedAt(playlist) {
  if (Number.isFinite(playlist.createdAt)) return playlist.createdAt;
  const match = String(playlist.id || '').match(/^pl_(\d+)/);
  return match ? Number(match[1]) : 0;
}

function applySortPreferenceForView() {
  const context = getSortContextKey();
  const fields = SORT_CONTEXT_FIELDS[context] || SORT_CONTEXT_FIELDS.all;
  const preference = state.sortPreferences[context] || createDefaultSortPreferences()[context];
  if (!fields.length) {
    state.sortBy = 'added';
    state.sortAsc = false;
    return;
  }
  state.sortBy = fields.includes(preference.by) ? preference.by : fields[0];
  state.sortAsc = typeof preference.asc === 'boolean' ? preference.asc : true;
}

function saveCurrentSortPreference() {
  const context = getSortContextKey();
  const fields = SORT_CONTEXT_FIELDS[context] || [];
  if (fields.length && fields.includes(state.sortBy)) {
    state.sortPreferences[context] = { by: state.sortBy, asc: state.sortAsc };
  }
}

function playerIcon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PLAYER_ICONS[name]}</svg>`;
}

function getNativePlaybackQueue(queue = state.currentQueue) {
  return queue.filter((item) =>
    typeof item.nativeUri === 'string' && /^(content|file):/i.test(item.nativeUri)
  );
}

function syncNativePlaybackOptions(refreshShuffleOrder = false) {
  if (window.SithWaveNative) {
    let shuffleOrder = '';
    if (refreshShuffleOrder && state.shuffle) {
      const queue = getNativePlaybackQueue();
      const currentId = state.currentQueue[state.currentIndex]?.id;
      const startIndex = queue.findIndex((song) => song.id === currentId);
      if (startIndex >= 0) {
        shuffleOrder = JSON.stringify(createWeightedShuffleOrder(queue, startIndex));
      }
    }
    window.SithWaveNative.setPlaybackOptions(state.shuffle, state.loopMode, shuffleOrder);
  }
}

function updateShuffleControl() {
  const button = document.getElementById('fp-shuffle');
  if (!button) return;
  button.classList.toggle('active', state.shuffle);
  const label = state.shuffle ? 'Isključi nasumičnu reprodukciju' : 'Uključi nasumičnu reprodukciju';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(state.shuffle));
}

function updateLoopControl() {
  const loopButton = document.getElementById('fp-loop');
  const loopLabel = state.loopMode === 'one'
    ? 'Ponavljanje trenutne pjesme'
    : state.loopMode === 'all' ? 'Ponavljanje svih pjesama' : 'Ponavljanje isključeno';
  if (loopButton) {
    loopButton.classList.toggle('active', state.loopMode !== 'off');
    loopButton.title = loopLabel;
    loopButton.setAttribute('aria-label', loopLabel);
  }
  const badge = document.getElementById('loop-one-badge');
  if (badge) badge.hidden = state.loopMode !== 'one';
  const settingsSelect = document.getElementById('settings-loop-mode');
  if (settingsSelect) settingsSelect.value = state.loopMode;
}

function setNavigationDrawerOpen(isOpen, restoreFocus = false) {
  const drawer = document.getElementById('navigation-drawer');
  const scrim = document.getElementById('drawer-scrim');
  if (!drawer || !scrim) return;
  const drawerButton = document.getElementById('btn-open-drawer');
  if (!isOpen && drawer.contains(document.activeElement)) {
    drawerButton?.focus({ preventScroll: true });
  }
  drawer.classList.toggle('open', isOpen);
  drawer.setAttribute('aria-hidden', String(!isOpen));
  scrim.hidden = !isOpen;
  document.getElementById('btn-open-drawer')?.setAttribute('aria-expanded', String(isOpen));
  document.body.classList.toggle('drawer-open', isOpen);
  if (isOpen) {
    document.getElementById('btn-close-drawer')?.focus({ preventScroll: true });
  } else if (restoreFocus) {
    drawerButton?.focus({ preventScroll: true });
  }
}

function openNavigationDrawer() {
  setNavigationDrawerOpen(true);
}

function closeNavigationDrawer(restoreFocus = false) {
  setNavigationDrawerOpen(false, restoreFocus);
}

let activeAppHistoryState = null;
let playbackToastTimeout = null;

function showPlaybackToast(message) {
  const toast = document.getElementById('player-toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(playbackToastTimeout);
  playbackToastTimeout = setTimeout(() => toast.classList.remove('visible'), 2000);
}

// ===== STANJE APLIKACIJE =====
const state = {
  songs: [],
  favorites: new Set(),
  recent: [],
  playlists: {},
  profiles: {
    default: { id: 'default', name: 'Default', ratings: {} }
  },
  activeGlobalProfile: 'default',
  tab: 'all',
  selectedGroup: null,
  search: '',
  sortBy: 'title',
  sortAsc: true,
  sortPreferences: createDefaultSortPreferences(),
  viewMode: 0,
  currentQueue: [],
  currentIndex: -1,
  history: [],
  shuffle: true,
  loopMode: 'all',
  waveformPeaks: [],
  nativePosition: 0,
  nativeDuration: 0,
  nativePlaying: false
};

// Težine za ocjene 1 - 5
const WEIGHTS = { 1: 1, 2: 3, 3: 6, 4: 13, 5: 24 };

// ===== INDEXED DB (TRAJNO SPREMANJE POSTAVKI, OCJENA I PLAYLISTA) =====
const DB_NAME = 'SithWaveDB';
const METADATA_VERSION = 3;
let db;
let metadataRefreshPromise = Promise.resolve();

function openDB() {
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'id' });
    };
    req.onsuccess = (e) => { db = e.target.result; resolve(); };
    req.onerror = () => resolve();
  });
}

function saveSongFiles(songs) {
  if (!db) return Promise.reject(new Error('Lokalna baza pjesama nije dostupna.'));
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    songs.forEach((song) => {
      store.put({
        id: song.id,
        file: song.file,
        path: song.path || '',
        nativeUri: song.nativeUri || '',
        addedAt: song.addedAt,
        title: song.title,
        artist: song.artist,
        album: song.album,
        genre: song.genre,
        year: song.year,
        coverBlob: song.coverBlob || null,
        playCount: song.playCount || 0,
        metadataVersion: song.metadataVersion || METADATA_VERSION
      });
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Spremanje pjesama nije uspjelo.'));
    tx.onabort = () => reject(tx.error || new Error('Spremanje pjesama je prekinuto.'));
  });
}

function loadSongFiles() {
  return new Promise((resolve) => {
    if (!db) {
      resolve();
      return;
    }
    const tx = db.transaction('files', 'readonly');
    const request = tx.objectStore('files').getAll();
    tx.oncomplete = () => {
      const records = request.result || [];
      const songs = records.map((record) => {
        if (!record.file) return null;
        let cover = DEFAULT_ARTWORK;
        if (record.coverBlob) {
          cover = URL.createObjectURL(record.coverBlob);
        }
        return {
          id: record.id,
          file: record.file,
          path: record.path || '',
          nativeUri: record.nativeUri || '',
          addedAt: record.addedAt || 0,
          title: record.title || record.file.name.replace(/\.[^/.]+$/, ''),
          artist: record.artist || 'Unknown',
          album: record.album || 'Unknown',
          genre: record.genre || '',
          year: record.year || '',
          cover,
          coverBlob: record.coverBlob || null,
          playCount: Number.isFinite(record.playCount) ? record.playCount : 0,
          metadataVersion: record.metadataVersion || 0
        };
      }).filter(Boolean);
      songs.sort((a, b) => a.addedAt - b.addedAt);
      state.songs = songs;
      resolve();
    };
    tx.onerror = () => resolve();
  });
}

function saveMeta() {
  if (!db) return;
  writeMetaTransaction().catch((error) => console.error('Spremanje postavki nije uspjelo.', error));
}

function writeMetaTransaction() {
  if (!db) return Promise.reject(new Error('Lokalna baza postavki nije dostupna.'));
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    const store = tx.objectStore('meta');
    store.put([...state.favorites], 'favorites');
    store.put(state.recent, 'recent');
    store.put(state.playlists, 'playlists');
    store.put(state.profiles, 'profiles');
    store.put(state.activeGlobalProfile, 'activeGlobalProfile');
    store.put(state.shuffle, 'shuffle');
    store.put(state.loopMode, 'loopMode');
    store.put(state.viewMode, 'viewMode');
    store.put(state.sortBy, 'sortBy');
    store.put(state.sortAsc, 'sortAsc');
    store.put(state.sortPreferences, 'sortPreferences');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Spremanje postavki nije uspjelo.'));
    tx.onabort = () => reject(tx.error || new Error('Spremanje postavki je prekinuto.'));
  });
}

function createLibraryBackup() {
  return {
    format: 'sithwave-library-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    songs: state.songs.map((song) => ({
      id: song.id,
      path: song.path || song.file.webkitRelativePath || '',
      name: song.file.name,
      size: song.file.size,
      lastModified: song.file.lastModified || 0,
      title: song.title,
      artist: song.artist,
      album: song.album,
      genre: song.genre,
      year: song.year,
      addedAt: song.addedAt || 0,
      playCount: song.playCount || 0
    })),
    meta: {
      favorites: [...state.favorites],
      recent: state.recent,
      playlists: state.playlists,
      profiles: state.profiles,
      activeGlobalProfile: state.activeGlobalProfile,
      shuffle: state.shuffle,
      loopMode: state.loopMode,
      viewMode: state.viewMode,
      sortBy: state.sortBy,
      sortAsc: state.sortAsc,
      sortPreferences: state.sortPreferences
    }
  };
}

function validateBackupText(text) {
  const backup = JSON.parse(text);
  if (!backup || backup.format !== 'sithwave-library-backup' || backup.version !== 1 ||
    !Array.isArray(backup.songs) || !backup.meta || typeof backup.meta !== 'object') {
    throw new Error('Datoteka nije valjana SithWave sigurnosna kopija.');
  }
  if (backup.songs.length > 20000) throw new Error('Sigurnosna kopija sadrži previše zapisa.');
  return backup;
}

function normalizePlaylistPath(value) {
  let path = String(value || '').trim();
  try {
    path = decodeURIComponent(path);
  } catch (error) {
    console.warn('Putanja playliste sadrži neispravne escape znakove.', error);
  }
  return path.replace(/^file:\/\//i, '').replace(/\\/g, '/').replace(/^\/+/, '').toLocaleLowerCase('hr');
}

function parseM3uPlaylist(text, fileName) {
  if (typeof text !== 'string' || text.length > 5 * 1024 * 1024) {
    throw new Error('Playlistu nije moguće učitati ili je veća od 5 MB.');
  }
  const byPath = new Map();
  const byName = new Map();
  const byMetadata = new Map();
  const addToIndex = (index, key, song) => {
    if (!key) return;
    const matches = index.get(key) || [];
    matches.push(song);
    index.set(key, matches);
  };
  for (const song of state.songs) {
    const path = normalizePlaylistPath(song.path || song.file.webkitRelativePath);
    addToIndex(byPath, path, song);
    addToIndex(byName, normalizePlaylistPath(song.file.name), song);
    addToIndex(byMetadata, `${song.artist} - ${song.title}`.toLocaleLowerCase('hr'), song);
    addToIndex(byMetadata, song.title.toLocaleLowerCase('hr'), song);
  }

  const songIds = [];
  let unmatchedCount = 0;
  let pendingTitle = '';
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const comma = line.indexOf(',');
      pendingTitle = comma >= 0 ? line.slice(comma + 1).trim().toLocaleLowerCase('hr') : '';
      continue;
    }
    if (line.startsWith('#')) continue;

    const normalizedPath = normalizePlaylistPath(line);
    const fileNameOnly = normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1);
    const pathMatches = byPath.get(normalizedPath) || [];
    const nameMatches = byName.get(fileNameOnly) || [];
    let candidates = pathMatches.length === 1 ? pathMatches : nameMatches;
    if (candidates.length !== 1 && pendingTitle) candidates = byMetadata.get(pendingTitle) || [];
    if (candidates.length === 1) songIds.push(candidates[0].id);
    else unmatchedCount++;
    pendingTitle = '';
  }

  const name = String(fileName || 'Uvezena playlista').replace(/\.m3u8?$/i, '').trim() || 'Uvezena playlista';
  return { name: name.slice(0, 80), songIds, unmatchedCount };
}

function parseXspfPlaylist(text, fileName) {
  if (typeof text !== 'string' || text.length > 5 * 1024 * 1024) {
    throw new Error('XSPF playlista nije moguće učitati ili je veća od 5 MB.');
  }
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const playlist = document.documentElement;
  if (playlist.localName !== 'playlist' || document.getElementsByTagName('parsererror').length) {
    throw new Error('Datoteka nije valjana XSPF playlista.');
  }
  const childByName = (element, name) => Array.from(element.children).find((child) => child.localName === name);
  const title = childByName(playlist, 'title')?.textContent.trim();
  const trackList = childByName(playlist, 'trackList');
  const songsByFileName = new Map();
  for (const song of state.songs) {
    const key = normalizePlaylistPath(song.file.name);
    const matches = songsByFileName.get(key) || [];
    matches.push(song);
    songsByFileName.set(key, matches);
  }

  const songIds = [];
  let unmatchedCount = 0;
  const tracks = trackList ? Array.from(trackList.children).filter((child) => child.localName === 'track') : [];
  for (const track of tracks) {
    const location = childByName(track, 'location')?.textContent.trim();
    const path = String(location || '').split(/[?#]/, 1)[0].replace(/\\/g, '/');
    const fileNameOnly = path.slice(path.lastIndexOf('/') + 1);
    const matches = songsByFileName.get(normalizePlaylistPath(fileNameOnly)) || [];
    if (matches.length === 1) songIds.push(matches[0].id);
    else unmatchedCount++;
  }

  const fallbackName = String(fileName || 'Uvezena playlista').replace(/\.xspf$/i, '').trim();
  return {
    name: (title || fallbackName || 'Uvezena playlista').slice(0, 80),
    songIds,
    unmatchedCount
  };
}

function parsePlaylistContent(text, fileName) {
  return /\.xspf$/i.test(fileName)
    ? parseXspfPlaylist(text, fileName)
    : parseM3uPlaylist(text, fileName);
}

function createXspfPlaylist(playlist) {
  const songsById = new Map(state.songs.map((song) => [song.id, song]));
  const tracks = playlist.songIds.map((songId) => songsById.get(songId)).filter(Boolean).map((song) =>
    `    <track><location>${escapeXml(song.file.name)}</location></track>`
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<playlist version="1" xmlns="http://xspf.org/ns/0/">',
    `  <title>${escapeXml(playlist.name)}</title>`,
    '  <trackList>',
    ...tracks,
    '  </trackList>',
    '</playlist>',
    ''
  ].join('\n');
}

function backupSongMatches(song, savedSong) {
  if (!song || !savedSong || !song.file || typeof savedSong.name !== 'string') return false;
  return song.file.name === savedSong.name && song.file.size === savedSong.size;
}

async function restoreLibraryBackup(backup) {
  if (!db) throw new Error('Lokalna baza nije spremna. Zatvori i ponovno otvori aplikaciju.');
  if (backup.songs.length && !state.songs.length) {
    throw new Error('Najprije dodaj mapu s glazbom, pa uvezi kopiju kako bi se podaci povezali s pjesmama.');
  }

  const mappedIds = new Map();
  const mappedSongIds = new Set();
  const updatedSongs = new Set();
  let unmatchedCount = 0;
  for (const savedSong of backup.songs) {
    if (!savedSong || typeof savedSong.id !== 'string') {
      unmatchedCount++;
      continue;
    }
    let song = state.songs.find((item) => item.id === savedSong.id);
    if (!song || mappedSongIds.has(song.id)) {
      song = null;
      let candidates = state.songs.filter((item) => backupSongMatches(item, savedSong));
      candidates = candidates.filter((item) => !mappedSongIds.has(item.id));
      if (Number.isFinite(savedSong.lastModified) && savedSong.lastModified > 0) {
        const byModified = candidates.filter((item) => (item.file.lastModified || 0) === savedSong.lastModified);
        if (byModified.length) candidates = byModified;
      }
      if (savedSong.path) {
        const byPath = candidates.filter((item) => item.path === savedSong.path || item.file.webkitRelativePath === savedSong.path);
        if (byPath.length) candidates = byPath;
      }
      if (candidates.length > 1) {
        const byMetadata = candidates.filter((item) =>
          item.title === savedSong.title && item.artist === savedSong.artist && item.album === savedSong.album
        );
        if (byMetadata.length) candidates = byMetadata;
      }
      if (candidates.length === 1) song = candidates[0];
    }
    if (!song) {
      unmatchedCount++;
      continue;
    }
    mappedIds.set(savedSong.id, song.id);
    mappedSongIds.add(song.id);
    song.addedAt = Number.isFinite(savedSong.addedAt) ? savedSong.addedAt : song.addedAt;
    song.playCount = Math.max(song.playCount || 0, Number.isFinite(savedSong.playCount) ? savedSong.playCount : 0);
    updatedSongs.add(song);
  }

  if (backup.songs.length && !mappedIds.size) {
    throw new Error('Nijedna pjesma iz kopije nije pronađena. Provjeri jesi li dodala istu mapu s glazbom.');
  }
  const mapSongIds = (ids) => Array.isArray(ids)
    ? ids.map((id) => mappedIds.get(id)).filter(Boolean)
    : [];

  const meta = backup.meta;
  state.favorites = new Set([...state.favorites, ...mapSongIds(meta.favorites)]);
  state.recent = [...new Set([...mapSongIds(meta.recent), ...state.recent])].slice(0, 100);

  if (meta.profiles && typeof meta.profiles === 'object' && !Array.isArray(meta.profiles)) {
    for (const [id, profile] of Object.entries(meta.profiles)) {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || !profile || typeof profile !== 'object') continue;
      const current = state.profiles[id] || { id, name: String(profile.name || id).slice(0, 100), ratings: {} };
      if (!current.ratings || typeof current.ratings !== 'object') current.ratings = {};
      if (profile.ratings && typeof profile.ratings === 'object') {
        for (const [songId, value] of Object.entries(profile.ratings)) {
          const mappedId = mappedIds.get(songId);
          if (mappedId && Number.isInteger(value) && value >= 1 && value <= 5) current.ratings[mappedId] = value;
        }
      }
      state.profiles[id] = current;
    }
  }

  if (meta.playlists && typeof meta.playlists === 'object' && !Array.isArray(meta.playlists)) {
    for (const [id, playlist] of Object.entries(meta.playlists)) {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || !playlist || typeof playlist !== 'object' || typeof playlist.name !== 'string') continue;
      const songIds = mapSongIds(playlist.songIds);
      const profileId = typeof playlist.profileId === 'string' &&
        (playlist.profileId === 'off' || state.profiles[playlist.profileId]) ? playlist.profileId : 'default';
      const current = state.playlists[id];
      const cover = typeof playlist.cover === 'string' ? playlist.cover : '';
      const createdAt = Number.isFinite(playlist.createdAt)
        ? playlist.createdAt
        : getPlaylistCreatedAt({ id });
      state.playlists[id] = current
        ? { ...current, name: playlist.name.slice(0, 100), profileId, cover: current.cover || cover, createdAt: current.createdAt ?? createdAt, songIds: [...new Set([...current.songIds, ...songIds])] }
        : { id, name: playlist.name.slice(0, 100), profileId, cover, createdAt, songIds };
    }
  }

  if (meta.activeGlobalProfile === 'off' || (typeof meta.activeGlobalProfile === 'string' && state.profiles[meta.activeGlobalProfile])) {
    state.activeGlobalProfile = meta.activeGlobalProfile;
  }
  if (typeof meta.shuffle === 'boolean') state.shuffle = meta.shuffle;
  if (['all', 'one', 'off'].includes(meta.loopMode)) state.loopMode = meta.loopMode;
  if ([0, 1, 2].includes(meta.viewMode)) state.viewMode = meta.viewMode;
  if (meta.sortPreferences && typeof meta.sortPreferences === 'object' && !Array.isArray(meta.sortPreferences)) {
    state.sortPreferences = normalizeSortPreferences(meta.sortPreferences);
  } else if (Object.prototype.hasOwnProperty.call(SORT_FIELDS, meta.sortBy)) {
    const oldSortWasDefaultMostPlayed = meta.sortBy === 'plays' && meta.sortAsc === false && meta.sortManuallySelected === false;
    state.sortPreferences.all = {
      by: oldSortWasDefaultMostPlayed ? 'title' : meta.sortBy,
      asc: oldSortWasDefaultMostPlayed || typeof meta.sortAsc !== 'boolean' ? true : meta.sortAsc
    };
  }
  applySortPreferenceForView();

  await saveSongFiles([...updatedSongs]);
  await writeMetaTransaction();
  if (window.SithWaveNative) window.SithWaveNative.syncFavorites(JSON.stringify([...state.favorites]));
  renderAll();
  return { restoredCount: mappedIds.size, unmatchedCount };
}

function loadMeta() {
  return new Promise((resolve) => {
    const tx = db.transaction('meta', 'readonly');
    const store = tx.objectStore('meta');
    const rFav = store.get('favorites');
    const rRec = store.get('recent');
    const rPl = store.get('playlists');
    const rProf = store.get('profiles');
    const rAct = store.get('activeGlobalProfile');
    const rShuffle = store.get('shuffle');
    const rLoop = store.get('loopMode');
    const rView = store.get('viewMode');
    const rSort = store.get('sortBy');
    const rSortAsc = store.get('sortAsc');
    const rSortManual = store.get('sortManuallySelected');
    const rSortPreferences = store.get('sortPreferences');
    tx.oncomplete = () => {
      if (rFav.result) state.favorites = new Set(rFav.result);
      if (rRec.result) state.recent = rRec.result;
      if (rPl.result) state.playlists = rPl.result;
      if (rProf.result) state.profiles = rProf.result;
      if (rAct.result) state.activeGlobalProfile = rAct.result;
      if (typeof rShuffle.result === 'boolean') state.shuffle = rShuffle.result;
      if (rLoop.result) state.loopMode = rLoop.result;
      if (Number.isInteger(rView.result)) state.viewMode = rView.result;
      const hasSortPreferences = rSortPreferences.result &&
        typeof rSortPreferences.result === 'object' && !Array.isArray(rSortPreferences.result);
      if (hasSortPreferences) {
        state.sortPreferences = normalizeSortPreferences(rSortPreferences.result);
      } else {
        const oldSortBy = Object.prototype.hasOwnProperty.call(SORT_FIELDS, rSort.result) ? rSort.result : 'title';
        const oldSortAsc = typeof rSortAsc.result === 'boolean' ? rSortAsc.result : true;
        const oldSortWasDefaultMostPlayed = oldSortBy === 'plays' && !oldSortAsc && rSortManual.result !== true;
        state.sortPreferences.all = {
          by: oldSortWasDefaultMostPlayed ? 'title' : oldSortBy,
          asc: oldSortWasDefaultMostPlayed || oldSortBy === 'title' && typeof rSortAsc.result !== 'boolean'
            ? true
            : oldSortAsc
        };
      }
      applySortPreferenceForView();
      resolve(!hasSortPreferences);
    };
  });
}

function applyVorbisField(meta, key, value) {
  const normalized = key.toUpperCase();
  const text = value.trim();
  if (!text) return;
  if (normalized === 'TITLE') meta.title = text;
  if (normalized === 'ARTIST' || normalized === 'ALBUMARTIST') meta.artist = text;
  if (normalized === 'ALBUM') meta.album = text;
  if (normalized === 'GENRE') meta.genre = text;
  if (normalized === 'DATE' || normalized === 'YEAR') meta.year = text.slice(0, 4);
}

function readUint32LE(bytes, offset) {
  if (offset + 4 > bytes.length) return null;
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
}

function readUint32BE(bytes, offset) {
  if (offset + 4 > bytes.length) return null;
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
}

function parseVorbisComments(meta, bytes) {
  let offset = 0;
  const vendorLength = readUint32LE(bytes, offset);
  if (vendorLength == null || offset + 4 + vendorLength + 4 > bytes.length) return;
  offset += 4 + vendorLength;
  const commentCount = readUint32LE(bytes, offset);
  if (commentCount == null) return;
  offset += 4;

  const decoder = new TextDecoder('utf-8');
  for (let index = 0; index < commentCount && offset + 4 <= bytes.length; index++) {
    const length = readUint32LE(bytes, offset);
    offset += 4;
    if (length == null || offset + length > bytes.length) return;
    const comment = decoder.decode(bytes.subarray(offset, offset + length));
    const separator = comment.indexOf('=');
    if (separator > 0) {
      const key = comment.slice(0, separator);
      const value = comment.slice(separator + 1);
      if (key.toUpperCase() === 'METADATA_BLOCK_PICTURE' && value.length < 24 * 1024 * 1024) {
        try {
          const binary = atob(value);
          const picture = Uint8Array.from(binary, (character) => character.charCodeAt(0));
          parseFlacPicture(meta, picture);
        } catch (error) {
          console.warn('Ugrađeni cover u Vorbis komentarima nije moguće pročitati.', error);
        }
      } else {
        applyVorbisField(meta, key, value);
      }
    }
    offset += length;
  }
}

function parseFlacPicture(meta, bytes) {
  if (bytes.length < 8) return;
  let offset = 4;
  const mimeLength = readUint32BE(bytes, offset);
  if (mimeLength == null || offset + 4 + mimeLength + 4 > bytes.length) return;
  offset += 4;
  const mime = new TextDecoder('utf-8').decode(bytes.subarray(offset, offset + mimeLength));
  offset += mimeLength;
  const descriptionLength = readUint32BE(bytes, offset);
  if (descriptionLength == null) return;
  offset += 4 + descriptionLength;

  for (let index = 0; index < 4; index++) {
    if (offset + 4 > bytes.length) return;
    offset += 4;
  }
  const imageLength = readUint32BE(bytes, offset);
  offset += 4;
  if (imageLength == null || imageLength === 0 || offset + imageLength > bytes.length) return;
  meta.coverBlob = new Blob([bytes.slice(offset, offset + imageLength)], { type: mime || 'image/jpeg' });
  meta.cover = URL.createObjectURL(meta.coverBlob);
}

async function parseFlacMetadata(file, meta) {
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (signature.length < 4 || signature[0] !== 0x66 || signature[1] !== 0x4c || signature[2] !== 0x61 || signature[3] !== 0x43) return;

  let offset = 4;
  const metadataLimit = Math.min(file.size, 32 * 1024 * 1024);
  while (offset + 4 <= metadataLimit) {
    const header = new Uint8Array(await file.slice(offset, offset + 4).arrayBuffer());
    if (header.length < 4) break;
    const isLast = (header[0] & 0x80) !== 0;
    const blockType = header[0] & 0x7f;
    const blockLength = (header[1] << 16) | (header[2] << 8) | header[3];
    const blockStart = offset + 4;
    const blockEnd = blockStart + blockLength;
    if (blockEnd > metadataLimit) break;

    if (blockType === 4) {
      parseVorbisComments(meta, new Uint8Array(await file.slice(blockStart, blockEnd).arrayBuffer()));
    } else if (blockType === 6) {
      parseFlacPicture(meta, new Uint8Array(await file.slice(blockStart, blockEnd).arrayBuffer()));
    }

    offset = blockEnd;
    if (isLast) break;
  }
}

async function readMp4Atoms(file, start, end) {
  const atoms = [];
  let offset = start;
  while (offset + 8 <= end) {
    const header = new DataView(await file.slice(offset, Math.min(offset + 16, end)).arrayBuffer());
    let size = header.getUint32(0);
    const type = String.fromCharCode(header.getUint8(4), header.getUint8(5), header.getUint8(6), header.getUint8(7));
    let headerSize = 8;
    if (size === 1) {
      if (header.byteLength < 16) break;
      size = header.getUint32(8) * 4294967296 + header.getUint32(12);
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (!Number.isSafeInteger(size) || size < headerSize || offset + size > end) break;
    atoms.push({ type, start: offset + headerSize, end: offset + size });
    offset += size;
  }
  return atoms;
}

async function parseMp4Metadata(file, meta) {
  const topLevel = await readMp4Atoms(file, 0, file.size);
  const movie = topLevel.find((atom) => atom.type === 'moov');
  if (!movie) return;
  const movieChildren = await readMp4Atoms(file, movie.start, movie.end);
  const metadataAtoms = movieChildren.filter((atom) => atom.type === 'meta');
  const userData = movieChildren.find((atom) => atom.type === 'udta');
  if (userData) {
    metadataAtoms.push(...(await readMp4Atoms(file, userData.start, userData.end)).filter((atom) => atom.type === 'meta'));
  }

  for (const metadata of metadataAtoms) {
    const children = await readMp4Atoms(file, metadata.start + 4, metadata.end);
    const itemList = children.find((atom) => atom.type === 'ilst');
    if (!itemList) continue;
    const items = await readMp4Atoms(file, itemList.start, itemList.end);
    for (const item of items) {
      const dataAtom = (await readMp4Atoms(file, item.start, item.end)).find((atom) => atom.type === 'data');
      if (!dataAtom || dataAtom.start + 8 > dataAtom.end) continue;
      const descriptor = new DataView(await file.slice(dataAtom.start, dataAtom.start + 4).arrayBuffer());
      const dataType = descriptor.getUint32(0) & 0xffffff;
      const content = new Uint8Array(await file.slice(dataAtom.start + 8, dataAtom.end).arrayBuffer());
      const isText = ['\u00a9nam', '\u00a9ART', 'aART', '\u00a9alb', '\u00a9gen', '\u00a9day'].includes(item.type);
      const text = isText ? new TextDecoder('utf-8').decode(content).replace(/\0/g, '').trim() : '';

      if (item.type === '\u00a9nam') meta.title = text || meta.title;
      if (item.type === '\u00a9ART' || item.type === 'aART') meta.artist = text || meta.artist;
      if (item.type === '\u00a9alb') meta.album = text || meta.album;
      if (item.type === '\u00a9gen') meta.genre = text;
      if (item.type === '\u00a9day') meta.year = text.slice(0, 4);
      if (item.type === 'covr' && content.length) {
        const mime = dataType === 14 ? 'image/png' : dataType === 13 ? 'image/jpeg' : 'image/jpeg';
        meta.coverBlob = new Blob([content], { type: mime });
        meta.cover = URL.createObjectURL(meta.coverBlob);
      }
    }
  }
}

async function parseOggMetadata(file, meta) {
  const bytes = new Uint8Array(await file.slice(0, 2 * 1024 * 1024).arrayBuffer());
  const signatures = [
    [0x03, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73],
    [0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]
  ];
  for (const signature of signatures) {
    for (let offset = 0; offset <= bytes.length - signature.length; offset++) {
      if (signature.every((value, index) => bytes[offset + index] === value)) {
        parseVorbisComments(meta, bytes.subarray(offset + signature.length));
        return;
      }
    }
  }
}

async function parseId3Metadata(file, meta) {
  const header = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  if (header.length < 10 || header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) return false;

  const tagSize = ((header[6] & 0x7f) << 21) |
    ((header[7] & 0x7f) << 14) |
    ((header[8] & 0x7f) << 7) |
    (header[9] & 0x7f);
  const buffer = await file.slice(0, Math.min(file.size, tagSize + 10, 32 * 1024 * 1024)).arrayBuffer();
  const view = new DataView(buffer);
  const version = view.getUint8(3);
  let offset = 10;

  while (offset + 10 <= view.byteLength) {
    const frameId = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const frameSize = version === 4
      ? ((view.getUint8(offset + 4) & 0x7f) << 21) |
      ((view.getUint8(offset + 5) & 0x7f) << 14) |
      ((view.getUint8(offset + 6) & 0x7f) << 7) |
      (view.getUint8(offset + 7) & 0x7f)
      : view.getUint32(offset + 4);
    const frameStart = offset + 10;
    const frameEnd = frameStart + frameSize;
    if (frameSize <= 0 || frameEnd > view.byteLength) break;

    const encoding = view.getUint8(frameStart);
    const decoderLabel = encoding === 0 ? 'windows-1252' : encoding === 1 ? 'utf-16' : encoding === 2 ? 'utf-16be' : 'utf-8';
    if (['TIT2', 'TPE1', 'TALB', 'TCON', 'TYER', 'TDRC'].includes(frameId) && frameSize > 1) {
      const text = new TextDecoder(decoderLabel).decode(new Uint8Array(buffer, frameStart + 1, frameSize - 1)).replace(/\0/g, '').trim();
      if (frameId === 'TIT2' && text) meta.title = text;
      if (frameId === 'TPE1' && text) meta.artist = text;
      if (frameId === 'TALB' && text) meta.album = text;
      if (frameId === 'TCON') meta.genre = text.replace(/^\(\d+\)/, '');
      if (frameId === 'TYER' || frameId === 'TDRC') meta.year = text.slice(0, 4);
    } else if (frameId === 'APIC' && frameSize > 4) {
      let cursor = frameStart + 1;
      let mime = '';
      while (cursor < frameEnd && view.getUint8(cursor) !== 0) mime += String.fromCharCode(view.getUint8(cursor++));
      cursor += 2;
      if (encoding === 1 || encoding === 2) {
        while (cursor + 1 < frameEnd && (view.getUint8(cursor) !== 0 || view.getUint8(cursor + 1) !== 0)) cursor += 2;
        cursor += 2;
      } else {
        while (cursor < frameEnd && view.getUint8(cursor) !== 0) cursor++;
        cursor++;
      }
      if (cursor < frameEnd) {
        meta.coverBlob = new Blob([buffer.slice(cursor, frameEnd)], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });
        meta.cover = URL.createObjectURL(meta.coverBlob);
      }
    }
    offset = frameEnd;
  }
  return true;
}

async function parseAudioMetadata(file) {
  const fallbackTitle = file.name.replace(/\.[^/.]+$/, '');
  const meta = {
    title: fallbackTitle,
    artist: 'Unknown',
    album: 'Unknown',
    genre: '',
    year: '',
    cover: DEFAULT_ARTWORK,
    coverBlob: null
  };

  try {
    const hasId3 = await parseId3Metadata(file, meta);
    if (!hasId3 && /\.flac$/i.test(file.name)) {
      await parseFlacMetadata(file, meta);
    } else if (!hasId3 && (/\.(m4a|mp4|m4b)$/i.test(file.name) || file.type === 'audio/mp4')) {
      await parseMp4Metadata(file, meta);
    } else if (!hasId3 && (/\.(ogg|opus)$/i.test(file.name) || file.type.includes('ogg'))) {
      await parseOggMetadata(file, meta);
    }
  } catch (error) {
    console.warn(`Metapodaci datoteke ${file.name} nisu se mogli pročitati.`, error);
  }
  return meta;
}

function setLibraryImportBusy(active, label = 'Uvoz u tijeku') {
  const addButton = document.getElementById('btn-add-folder');
  const progress = document.getElementById('library-progress');
  const spinner = document.getElementById('library-spinner');
  if (!addButton || !progress || !spinner) return;

  addButton.disabled = active;
  addButton.classList.toggle('is-loading', active);
  addButton.querySelector('span').textContent = active ? label : 'Dodaj glazbu';
  progress.hidden = !active;
  spinner.hidden = !active;
  progress.removeAttribute('value');
  if (!active) progress.value = 0;
}

// ===== UČITAVANJE GLAZBE S MOBITELA =====
async function handleFilesSelected(fileList) {
  setLibraryImportBusy(true, 'Pripremam uvoz');
  await metadataRefreshPromise;
  const audioFiles = Array.from(fileList).map((item) => {
    if (item instanceof File) return { file: item, path: item.webkitRelativePath || item.name };
    if (item && item.file instanceof File) return item;
    if (item && typeof item.url === 'string' && typeof item.name === 'string') {
      return {
        ...item,
        loadFile: async () => {
          const response = await fetch(item.url);
          if (!response.ok) {
            const reasons = {
              403: 'Android je odbio dozvolu za čitanje.',
              404: 'Android više ne može pronaći odabranu datoteku.',
              500: 'Android nije uspio otvoriti datoteku.'
            };
            throw new Error(`HTTP ${response.status}: ${reasons[response.status] || response.statusText || 'Čitanje nije uspjelo.'}`);
          }
          const blob = await response.blob();
          return new File([blob], item.name, {
            type: item.type || blob.type || 'application/octet-stream',
            lastModified: Number.isFinite(item.lastModified) ? item.lastModified : Date.now()
          });
        }
      };
    }
    return null;
  }).filter((entry) => {
    if (!entry) return false;
    const name = entry.file?.name || entry.name || '';
    const type = entry.file?.type || entry.type || '';
    return type.startsWith('audio/') || /\.(mp3|flac|m4a|wav|ogg|aac)$/i.test(name);
  });
  if (!audioFiles.length) {
    setLibraryImportBusy(false);
    renderAll();
    alert('Nisu pronađene podržane audio datoteke. Odaberite MP3, FLAC, M4A, WAV, OGG ili AAC pjesme.');
    return;
  }

  const existingById = new Map(state.songs.map((song) => [song.id, song]));
  const existingByLegacyId = new Map(state.songs.map((song) => [`${song.file.name}_${song.file.size}`, song]));
  const stateSongIds = new Set(state.songs.map((song) => song.id));
  let addedTime = state.songs.reduce((max, song) => Math.max(max, song.addedAt || 0), 0) + 1;
  const batchSize = 20;
  const progress = document.getElementById('library-progress');
  const subtitle = document.getElementById('context-subtitle');
  let addedCount = 0;
  let refreshedCount = 0;
  let processedCount = 0;
  let failedCount = 0;
  const failedExamples = [];

  setLibraryImportBusy(true);
  progress.max = audioFiles.length;
  progress.value = 0;
  progress.hidden = false;

  try {
    for (let start = 0; start < audioFiles.length; start += batchSize) {
      const batch = [];
      const batchFiles = audioFiles.slice(start, start + batchSize);

      for (let batchIndex = 0; batchIndex < batchFiles.length; batchIndex++) {
        const entry = batchFiles[batchIndex];
        const currentProgress = processedCount + batchIndex + 1;
        progress.value = currentProgress;
        subtitle.textContent = `Čitam pjesmu ${currentProgress} / ${audioFiles.length} · novih ${addedCount}`;
        let file;
        try {
          file = entry.file || await entry.loadFile();
        } catch (error) {
          failedCount++;
          if (failedExamples.length < 3) {
            const name = entry.name || entry.file?.name || 'Nepoznata datoteka';
            failedExamples.push(`${name}: ${error.message || error}`);
          }
          console.warn(`Datoteka ${entry.name || 'nepoznatog naziva'} preskočena je jer se ne može pročitati.`, error);
          continue;
        }
        const path = entry.path || file.webkitRelativePath || file.name;
        const { nativeUri } = entry;
        const legacyId = `${file.name}_${file.size}`;
        const id = `${path}_${file.size}_${file.lastModified || 0}`;
        const existingSong = existingById.get(id) || existingByLegacyId.get(legacyId);
        if (existingSong) {
          let changed = false;
          if (path && existingSong.path !== path) {
            existingSong.path = path;
            changed = true;
          }
          if (nativeUri && existingSong.nativeUri !== nativeUri) {
            existingSong.nativeUri = nativeUri;
            changed = true;
          }
          if (existingSong.metadataVersion < METADATA_VERSION) {
            updateSongMetadata(existingSong, await parseAudioMetadata(file));
            batch.push(existingSong);
            refreshedCount++;
          } else if (changed) {
            batch.push(existingSong);
          }
          continue;
        }

        const meta = await parseAudioMetadata(file);
        const song = { id, file, path, nativeUri: nativeUri || '', addedAt: addedTime++, playCount: 0, metadataVersion: METADATA_VERSION, ...meta };
        batch.push(song);
        existingById.set(id, song);
        addedCount++;
      }

      if (batch.length) {
        await saveSongFiles(batch);
        batch.forEach((song) => {
          if (!stateSongIds.has(song.id)) {
            state.songs.push(song);
            stateSongIds.add(song.id);
          }
        });
      }

      processedCount += batchFiles.length;
      progress.value = processedCount;
      subtitle.textContent = `Provjereno ${processedCount} / ${audioFiles.length} · novih ${addedCount} · omota ažurirano ${refreshedCount}`;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    if (addedCount) saveMeta();
    renderAll();
    if (refreshedCount) subtitle.textContent = `${state.songs.length} pjesama · ažurirano ${refreshedCount} omota i metapodataka`;
    if (failedCount) {
      const examples = failedExamples.join('\n');
      const remaining = failedCount > failedExamples.length ? `\n...i još ${failedCount - failedExamples.length} datoteka.` : '';
      const importStatus = failedCount === audioFiles.length
        ? 'Nijedna odabrana datoteka nije se mogla učitati.'
        : 'Datoteke koje se mogu pročitati obrađene su.';
      alert(
        `Nije moguće pročitati ${failedCount} od ${audioFiles.length} odabranih datoteka. ${importStatus}\n\n` +
        `${examples}${remaining}\n\n` +
        `Učitano novih: ${addedCount}; osvježeno: ${refreshedCount}.`
      );
    } else if (!addedCount && !refreshedCount) {
      alert('Sve pjesme iz odabrane mape već su u knjižnici.');
    }
  } finally {
    setLibraryImportBusy(false);
  }
}

function updateSongMetadata(song, metadata) {
  const previousCover = song.cover;
  const fallbackTitle = song.file.name.replace(/\.[^/.]+$/, '');
  const updated = { ...metadata };
  if (metadata.title === fallbackTitle && song.title) updated.title = song.title;
  if (metadata.artist === 'Unknown' && song.artist) updated.artist = song.artist;
  if (metadata.album === 'Unknown' && song.album) updated.album = song.album;
  if (!metadata.genre && song.genre) updated.genre = song.genre;
  if (!metadata.year && song.year) updated.year = song.year;
  if (!metadata.coverBlob && song.coverBlob) {
    updated.coverBlob = song.coverBlob;
    updated.cover = song.cover;
  }
  Object.assign(song, updated, { metadataVersion: METADATA_VERSION });
  if (previousCover && previousCover.startsWith('blob:') && previousCover !== song.cover) {
    URL.revokeObjectURL(previousCover);
  }
}

async function refreshStoredMetadata() {
  const staleSongs = state.songs.filter((song) => song.metadataVersion < METADATA_VERSION);
  if (!staleSongs.length) return;

  const progress = document.getElementById('library-progress');
  const subtitle = document.getElementById('context-subtitle');
  const batchSize = 20;
  progress.max = staleSongs.length;
  progress.value = 0;
  progress.hidden = false;

  for (let start = 0; start < staleSongs.length; start += batchSize) {
    const batch = staleSongs.slice(start, start + batchSize);
    for (const song of batch) {
      updateSongMetadata(song, await parseAudioMetadata(song.file));
    }
    await saveSongFiles(batch);
    progress.value = Math.min(start + batch.length, staleSongs.length);
    subtitle.textContent = `Ažuriram omote i podatke ${progress.value} / ${staleSongs.length}`;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  progress.hidden = true;
  renderAll();
}

async function collectDirectoryAudioFiles(directoryHandle, parentPath = '') {
  const files = [];
  for await (const entry of directoryHandle.values()) {
    const path = parentPath ? `${parentPath}/${entry.name}` : entry.name;
    if (entry.kind === 'directory') {
      const nestedFiles = await collectDirectoryAudioFiles(entry, path);
      nestedFiles.forEach((item) => files.push(item));
    } else if (entry.kind === 'file') {
      const file = await entry.getFile();
      if (file.type.startsWith('audio/') || /\.(mp3|flac|m4a|wav|ogg|aac)$/i.test(file.name)) {
        files.push({ file, path });
      }
    }
  }
  return files;
}

async function selectMusicFolder() {
  if (window.SithWaveNative) {
    window.SithWaveNative.selectMusicFolder();
    return;
  }
  if (typeof window.showDirectoryPicker !== 'function') {
    const folderInput = document.getElementById('folder-input');
    if ('webkitdirectory' in folderInput) {
      folderInput.click();
    } else {
      document.getElementById('file-input').click();
    }
    return;
  }
  try {
    const directoryHandle = await window.showDirectoryPicker({ mode: 'read' });
    setLibraryImportBusy(true, 'Skeniram mapu');
    document.getElementById('context-subtitle').textContent = 'Skeniram mapu za glazbom…';
    const files = await collectDirectoryAudioFiles(directoryHandle);
    await handleFilesSelected(files);
  } catch (error) {
    if (error.name === 'AbortError') {
      setLibraryImportBusy(false);
      return;
    }
    setLibraryImportBusy(false);
    renderAll();
    console.error('Učitavanje glazbene mape nije uspjelo:', error);
    alert(`Učitavanje glazbe nije uspjelo: ${error.message || error}`);
  }
}

window.onNativeFolderSelected = (items) => {
  handleFilesSelected(items).catch((error) => {
    setLibraryImportBusy(false);
    renderAll();
    console.error('Učitavanje glazbene mape nije uspjelo:', error);
    alert(`Učitavanje glazbene mape nije uspjelo: ${error.message || error}`);
  });
};
window.onNativeFolderScanStarted = () => {
  setLibraryImportBusy(true, 'Skeniram mapu');
  document.getElementById('context-subtitle').textContent = 'Skeniram mapu za glazbom…';
};
window.onNativeFolderScanProgress = (entriesVisited, audioFilesFound) => {
  const subtitle = document.getElementById('context-subtitle');
  subtitle.textContent = `Pregledano ${entriesVisited} stavki · pronađeno ${audioFilesFound} pjesama`;
};
window.onNativeBackupExported = () => alert('Sigurnosna kopija je spremljena.');
window.onNativeBackupExportError = (message) => alert(message || 'Sigurnosna kopija nije se mogla spremiti.');
window.onNativePlaylistExported = () => alert('Playlista je spremljena.');
window.onNativePlaylistExportError = (message) => alert(message || 'Playlista nije se mogla spremiti.');
window.onNativeFolderError = (message) => {
  setLibraryImportBusy(false);
  renderAll();
  alert(`Učitavanje glazbene mape nije uspjelo: ${message}`);
};
const viewHistoryStack = [];

function pushViewStep() {
  viewHistoryStack.push({
    tab: state.tab,
    selectedGroup: state.selectedGroup,
    scrollTop: document.getElementById('main-view')?.scrollTop || 0
  });
  if (viewHistoryStack.length > 30) viewHistoryStack.shift();
}

function goBackOneStep() {
  if (!viewHistoryStack.length) return false;
  const prev = viewHistoryStack.pop();
  state.tab = prev.tab;
  state.selectedGroup = prev.selectedGroup;
  applySortPreferenceForView();
  clearSearch();
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === state.tab);
  });
  renderAll();
  requestAnimationFrame(() => {
    const mv = document.getElementById('main-view');
    if (mv) mv.scrollTop = prev.scrollTop || 0;
  });
  return true;
}

window.onSithWaveBack = () => {
  const player = document.getElementById('full-player');
  const visibleModal = [...document.querySelectorAll('.modal')].reverse()
    .find((modal) => !modal.classList.contains('hidden'));
  if (visibleModal) {
    hideModal(visibleModal.id);
    return true;
  }
  if (document.getElementById('navigation-drawer')?.classList.contains('open')) {
    closeNavigationDrawer();
    return true;
  }
  if (!player.classList.contains('hidden')) {
    hideFullPlayer();
    return true;
  }
  return goBackOneStep();
};


// ===== AUDIO ENGINE, EQUALIZER I BRZINA =====
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'auto';
let audioCtx, sourceNode, eqFilters = [];
let activeSeek = false;
let currentAudioUrl = null;

function initAudioGraph() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  sourceNode = audioCtx.createMediaElementSource(audio);
  const freqs = [60, 230, 910, 3600, 14000];
  eqFilters = freqs.map((f) => {
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'peaking';
    filter.frequency.value = f;
    filter.Q.value = 1.2;
    filter.gain.value = 0;
    return filter;
  });
  sourceNode.connect(eqFilters[0]);
  for (let i = 0; i < eqFilters.length - 1; i++) {
    eqFilters[i].connect(eqFilters[i + 1]);
  }
  eqFilters[eqFilters.length - 1].connect(audioCtx.destination);
}

// ===== CRTAČ ZVUČNIH VALOVA (WAVEFORM) =====
async function buildWaveform(file) {
  const bars = 75;
  try {
    const tempCtx = new (window.AudioContext || window.webkitAudioContext)();
    const arrayBuf = await file.slice(0, 8 * 1024 * 1024).arrayBuffer();
    const audioBuf = await tempCtx.decodeAudioData(arrayBuf);
    const raw = audioBuf.getChannelData(0);
    const step = Math.floor(raw.length / bars);
    const peaks = [];
    for (let i = 0; i < bars; i++) {
      let max = 0;
      for (let j = 0; j < step; j += 16) {
        const val = Math.abs(raw[i * step + j] || 0);
        if (val > max) max = val;
      }
      peaks.push(Math.max(0.12, max));
    }
    state.waveformPeaks = peaks;
    tempCtx.close();
  } catch (_) {
    state.waveformPeaks = Array.from({ length: bars }, (_, i) => 0.25 + Math.abs(Math.sin(i * 0.45)) * 0.65);
  }
  drawWaveform(0);
}

function drawWaveform(progressRatio) {
  const canvas = document.getElementById('waveform-canvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const peaks = state.waveformPeaks;
  if (!peaks.length) return;
  const barW = w / peaks.length;

  peaks.forEach((p, idx) => {
    const ratio = idx / peaks.length;
    ctx.fillStyle = ratio <= progressRatio ? '#3b82f6' : '#283347';
    const barH = p * (h - 10);
    const x = idx * barW + 1.5;
    const y = (h - barH) / 2;
    ctx.beginPath();
    ctx.roundRect(x, y, Math.max(2, barW - 3), barH, 3);
    ctx.fill();
  });
}

// ===== PAMETNI WEIGHTED SHUFFLE =====
function getActiveProfileId() {
  if (state.tab === 'playlists' && state.selectedGroup && state.playlists[state.selectedGroup]) {
    return state.playlists[state.selectedGroup].profileId;
  }
  return state.activeGlobalProfile;
}

function getSongRating(songId) {
  const profId = getActiveProfileId();
  if (profId === 'off') return 3;
  const prof = state.profiles[profId] || state.profiles.default;
  return prof.ratings[songId] || 3;
}

function createWeightedShuffleOrder(queue, startIndex) {
  const order = [startIndex];
  const remaining = new Set(queue.map((_, index) => index).filter((index) => index !== startIndex));
  let recentIds = [...state.history.slice(-2), queue[startIndex].id];
  const profileId = getActiveProfileId();

  while (remaining.size) {
    let candidates = [...remaining].filter((index) => !recentIds.includes(queue[index].id));
    if (!candidates.length) candidates = [...remaining];
    let totalWeight = 0;
    const weighted = candidates.map((index) => {
      const rating = profileId === 'off' ? 3 : getSongRating(queue[index].id);
      const weight = WEIGHTS[rating] || 6;
      totalWeight += weight;
      return { index, weight };
    });
    let roll = Math.random() * totalWeight;
    let selectedIndex = weighted[weighted.length - 1].index;
    for (const candidate of weighted) {
      roll -= candidate.weight;
      if (roll <= 0) {
        selectedIndex = candidate.index;
        break;
      }
    }
    order.push(selectedIndex);
    remaining.delete(selectedIndex);
    recentIds = [...recentIds.slice(-2), queue[selectedIndex].id];
  }
  return order;
}

function pickNextWeightedIndex() {
  const q = state.currentQueue;
  if (!q.length) return -1;
  if (q.length === 1) return 0;

  const profId = getActiveProfileId();
  const recentBlock = new Set(state.history.slice(-2));
  if (state.currentIndex >= 0 && q[state.currentIndex]) {
    recentBlock.add(q[state.currentIndex].id);
  }

  let candidates = q.map((song, idx) => ({ song, idx })).filter((item) => !recentBlock.has(item.song.id));
  if (!candidates.length) {
    candidates = q.map((song, idx) => ({ song, idx })).filter((item) => item.idx !== state.currentIndex);
  }

  let totalWeight = 0;
  const weighted = candidates.map((c) => {
    const rating = profId === 'off' ? 3 : getSongRating(c.song.id);
    const w = WEIGHTS[rating] || 6;
    totalWeight += w;
    return { idx: c.idx, w };
  });

  let roll = Math.random() * totalWeight;
  for (const item of weighted) {
    roll -= item.w;
    if (roll <= 0) return item.idx;
  }
  return weighted[weighted.length - 1].idx;
}

// ===== REPRODUKCIJA I KONTROLE =====
async function playSongAt(index, pushHistory = true) {
  if (index < 0 || index >= state.currentQueue.length) return;
  const song = state.currentQueue[index];
  if (window.SithWaveNative) {
    const playableQueue = getNativePlaybackQueue();
    const playableIndex = playableQueue.findIndex((item) => item.id === song.id);
    if (playableIndex < 0) {
      alert('Ova pjesma nema Androidovu dozvolu za pristup. Ponovno odaberi mapu glazbe u SithWave aplikaciji.');
      return;
    }
    const skippedCount = state.currentQueue.length - playableQueue.length;
    document.getElementById('playback-status-text').textContent = 'Pokrećem reprodukciju…';
    document.getElementById('playback-status').hidden = false;
    if (pushHistory && state.currentIndex >= 0 && state.currentQueue[state.currentIndex]) {
      state.history.push(state.currentQueue[state.currentIndex].id);
    }
    state.currentIndex = index;
    state.nativePlaying = true;
    const queue = playableQueue.map((item) => ({
      id: item.id,
      uri: item.nativeUri,
      title: item.title,
      artist: item.artist,
      album: item.album,
      playCount: item.playCount || 0
    }));
    const shuffleOrder = state.shuffle ? createWeightedShuffleOrder(playableQueue, playableIndex) : [];
    window.SithWaveNative.playQueue(
      JSON.stringify(queue),
      playableIndex,
      state.shuffle,
      state.loopMode,
      JSON.stringify(shuffleOrder),
      JSON.stringify(queue[playableIndex])
    );
    updatePlayerUI(song);
    updateMediaSession(song);
    buildWaveform(song.file);
    highlightActiveSongRow();
    if (skippedCount) showPlaybackToast(`Preskočeno: ${formatSongCount(skippedCount)} bez Android pristupa`);
    return;
  }
  if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume();

  if (pushHistory && state.currentIndex >= 0 && state.currentQueue[state.currentIndex]) {
    state.history.push(state.currentQueue[state.currentIndex].id);
  }

  state.currentIndex = index;
  if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
  currentAudioUrl = URL.createObjectURL(song.file);
  audio.src = currentAudioUrl;
  try {
    await audio.play();
  } catch (error) {
    audio.pause();
    console.error(`Reprodukcija pjesme "${song.title}" nije uspjela.`, error);
    document.getElementById('context-subtitle').textContent = `Reprodukcija nije uspjela: ${song.title}`;
    return;
  }

  song.playCount = (song.playCount || 0) + 1;
  updatePlayerUI(song);
  updateMediaSession(song);
  let playCountSaveError = null;
  try {
    await saveSongFiles([song]);
  } catch (error) {
    playCountSaveError = error;
    console.error(`Broj slušanja pjesme "${song.title}" nije spremljen.`, error);
  }
  state.recent = [song.id, ...state.recent.filter((id) => id !== song.id)].slice(0, 100);
  saveMeta();

  buildWaveform(song.file);
  highlightActiveSongRow();
  if (playCountSaveError) document.getElementById('context-subtitle').textContent = 'Broj slušanja nije spremljen';
}

function playNext(auto = false) {
  if (window.SithWaveNative) {
    window.SithWaveNative.skipNext();
    return;
  }
  if (!state.currentQueue.length) return;
  if (auto && state.loopMode === 'off') return;
  if (auto && state.loopMode === 'one') {
    audio.currentTime = 0;
    audio.play();
    return;
  }
  if (state.shuffle) {
    const nextIdx = pickNextWeightedIndex();
    playSongAt(nextIdx, true);
  } else {
    let nextIdx = state.currentIndex + 1;
    if (nextIdx >= state.currentQueue.length) {
      if (state.loopMode === 'all') nextIdx = 0;
      else return;
    }
    playSongAt(nextIdx, true);
  }
}

function playPrev() {
  if (window.SithWaveNative) {
    window.SithWaveNative.skipPrevious();
    return;
  }
  if (audio.currentTime > 4) {
    audio.currentTime = 0;
    return;
  }
  if (state.history.length > 0) {
    const prevId = state.history.pop();
    const idx = state.currentQueue.findIndex((s) => s.id === prevId);
    if (idx !== -1) {
      playSongAt(idx, false);
      return;
    }
  }
  const prevIdx = (state.currentIndex - 1 + state.currentQueue.length) % state.currentQueue.length;
  playSongAt(prevIdx, false);
}

let stopRequested = false;

function updateMediaPosition() {
  if (window.SithWaveNative) {
    return;
  }
  const session = navigator.mediaSession;
  if (!session || typeof session.setPositionState !== 'function' || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    session.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate,
      position: Math.max(0, Math.min(audio.currentTime, audio.duration))
    });
  } catch (error) {
    console.warn('Pozicija pjesme nije se mogla ažurirati u Android obavijesti.', error);
  }
}

function stopPlayback() {
  stopRequested = true;
  audio.pause();
  audio.currentTime = 0;
  if (!window.SithWaveNative && 'mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
  if (!window.SithWaveNative) updateMediaPosition();
}

// ===== ANDROID OBAVIJESTI I ZAKLJUČANI EKRAN =====
function updateMediaSession(song) {
  if (window.SithWaveNative) {
    const syncTrack = (artwork) => {
      if (state.currentQueue[state.currentIndex]?.id !== song.id) return;
      window.SithWaveNative.updateCurrentMetadata(JSON.stringify({
        id: song.id,
        title: song.title,
        artist: song.artist,
        album: song.album,
        favorite: state.favorites.has(song.id),
        shuffle: state.shuffle,
        loopMode: state.loopMode,
        artwork
      }));
    };
    if (song.coverBlob && song.coverBlob.size <= MAX_MEDIA_ARTWORK_BLOB_BYTES) {
      const reader = new FileReader();
      reader.onload = () => syncTrack(String(reader.result || ''));
      reader.onerror = () => {
        console.error(`Omot pjesme "${song.title}" nije moguće poslati u Android media obavijest.`, reader.error);
        syncTrack('');
      };
      reader.readAsDataURL(song.coverBlob);
    } else {
      syncTrack('');
    }
    return;
  }
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: song.title,
    artist: song.artist,
    album: song.album,
    artwork: [{ src: song.cover, sizes: '512x512', type: song.coverBlob?.type || 'image/png' }]
  });
  const handlers = {
    play: () => audio.play(),
    pause: () => audio.pause(),
    stop: stopPlayback,
    previoustrack: playPrev,
    nexttrack: () => playNext(false),
    seekto: (d) => {
      if (!Number.isFinite(d.seekTime) || !Number.isFinite(audio.duration)) return;
      const target = Math.max(0, Math.min(audio.duration, d.seekTime));
      if (d.fastSeek && typeof audio.fastSeek === 'function') audio.fastSeek(target);
      else audio.currentTime = target;
    },
    seekbackward: (d) => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); },
    seekforward: (d) => { if (audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + (d.seekOffset || 10)); }
  };
  Object.entries(handlers).forEach(([action, handler]) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch (error) {
      console.warn(`Android media kontrola "${action}" nije dostupna.`, error);
    }
  });
  navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  updateMediaPosition();
}

// ===== SUČELJE I PROFILI OCJENA =====
function populateProfileSelectors() {
  const optionsHtml = `<option value="off">Isključeno (bez zvjezdica)</option>` +
    Object.values(state.profiles).map((p) => {
      const label = p.id === 'default' ? 'Default (sve na 3)' : p.name;
      return `<option value="${escapeHtml(p.id)}">${escapeHtml(label)}</option>`;
    }).join('');
  const fpSel = document.getElementById('fp-profile-select');
  const ctxSel = document.getElementById('context-profile-select');
  const managerSel = document.getElementById('profile-manager-select');
  fpSel.innerHTML = optionsHtml;
  ctxSel.innerHTML = optionsHtml;
  if (managerSel) managerSel.innerHTML = optionsHtml;

  const activeId = getActiveProfileId();
  fpSel.value = activeId;
  ctxSel.value = activeId;
  if (managerSel) managerSel.value = activeId;
  const deleteProfileButton = document.getElementById('delete-profile');
  if (deleteProfileButton) deleteProfileButton.disabled = !managerSel || ['off', 'default'].includes(managerSel.value);

  const starsBox = document.getElementById('stars-container');
  starsBox.classList.toggle('hidden', activeId === 'off');
  updateStarHighlights();
}

function updateStarHighlights() {
  const song = state.currentQueue[state.currentIndex];
  const profileId = getActiveProfileId();
  const val = song && profileId !== 'off' ? getSongRating(song.id) : null;
  document.querySelectorAll('.star-btn').forEach((btn) => {
    btn.classList.toggle('active', val !== null && Number(btn.dataset.val) === val);
  });
}

function applyAlbumAccent(image) {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  context.drawImage(image, 0, 0, 16, 16);
  const pixels = context.getImageData(0, 0, 16, 16).data;
  const totals = [0, 0, 0];
  let samples = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const channels = [pixels[index], pixels[index + 1], pixels[index + 2]];
    const brightness = (channels[0] * 299 + channels[1] * 587 + channels[2] * 114) / 1000;
    if (Math.max(...channels) - Math.min(...channels) < 28 || brightness < 42 || brightness > 238) continue;
    channels.forEach((channel, channelIndex) => { totals[channelIndex] += channel; });
    samples++;
  }
  if (samples < 8) {
    document.documentElement.style.removeProperty('--album-accent');
    document.documentElement.style.removeProperty('--album-glow');
    return;
  }
  const average = totals.map((value) => value / samples);
  const brightness = (average[0] * 299 + average[1] * 587 + average[2] * 114) / 1000;
  const lift = brightness < 90 ? 90 - brightness : 0;
  const color = average.map((channel) => Math.min(255, Math.round(channel + lift)));
  document.documentElement.style.setProperty('--album-accent', `rgb(${color.join(' ')})`);
  document.documentElement.style.setProperty('--album-glow', `rgba(${color.join(', ')}, 0.2)`);
}

function updatePlayerUI(song) {
  document.getElementById('mini-player').classList.remove('hidden');
  document.getElementById('mini-cover').src = song.cover;
  document.getElementById('mini-title').textContent = song.title;
  document.getElementById('mini-artist').textContent = song.artist;

  document.getElementById('fp-cover').src = song.cover;
  const backdrop = document.getElementById('fp-backdrop-image');
  backdrop.onload = () => applyAlbumAccent(backdrop);
  backdrop.src = song.cover;
  document.getElementById('fp-title').textContent = song.title;
  document.getElementById('fp-artist').textContent = song.artist;
  const extraParts = [song.album !== 'Unknown' ? song.album : '', song.genre, song.year].filter(Boolean);
  document.getElementById('fp-extra').textContent = extraParts.join(' • ');

  const sourceTitle = document.getElementById('context-title').textContent;
  document.getElementById('fp-source-name').textContent = sourceTitle;

  const isFav = state.favorites.has(song.id);
  document.getElementById('mini-fav').innerHTML = playerIcon(isFav ? 'heartFilled' : 'heart');
  document.getElementById('fp-fav').innerHTML = playerIcon(isFav ? 'heartFilled' : 'heart');
  document.getElementById('mini-fav').classList.toggle('active', isFav);
  document.getElementById('fp-fav').classList.toggle('active', isFav);
  document.getElementById('mini-fav').setAttribute('aria-label', isFav ? 'Ukloni iz favorita' : 'Dodaj u favorite');
  document.getElementById('fp-fav').setAttribute('aria-label', isFav ? 'Ukloni iz favorita' : 'Dodaj u favorite');

  populateProfileSelectors();
}

function showFullPlayer(pushHistory = true) {
  const player = document.getElementById('full-player');
  if (!player.classList.contains('hidden')) return;
  player.classList.remove('hidden');
  if (pushHistory) {
    const current = replaceCurrentHistoryView();
    const entry = {
      ...current,
      sithWaveView: 'player',
      navDepth: Number.isInteger(current.navDepth) ? current.navDepth : 0,
      view: captureLibraryView(),
      modals: Array.isArray(current.modals) ? current.modals : []
    };
    history.pushState(entry, '', location.href);
    activeAppHistoryState = entry;
  }
}

function hideFullPlayer(fromHistory = false) {
  const player = document.getElementById('full-player');
  if (player.classList.contains('hidden')) return;
  player.classList.add('hidden');
  if (!fromHistory && history.state?.sithWaveView === 'player') history.back();
}

function clearSearch() {
  state.search = '';
  const searchInput = document.getElementById('search-input');
  const clearButton = document.getElementById('clear-search');
  if (searchInput) searchInput.value = '';
  if (clearButton) clearButton.hidden = true;
}

function captureLibraryView() {
  return {
    tab: state.tab,
    selectedGroup: state.selectedGroup,
    search: state.search,
    scrollTop: document.getElementById('main-view')?.scrollTop || 0
  };
}

function replaceCurrentHistoryView() {
  let current = activeAppHistoryState || history.state;
  if (!current || !['library', 'player'].includes(current.sithWaveView)) {
    current = {
      sithWaveView: 'library',
      navDepth: 0,
      modals: [],
      view: captureLibraryView()
    };
  }
  const entry = { ...current, view: captureLibraryView() };
  history.replaceState(entry, '', location.href);
  activeAppHistoryState = entry;
  return entry;
}

function restoreLibraryView(view) {
  if (!view || typeof view !== 'object') return;
  const validTabs = ['all', 'favorites', 'recent', 'most-played', 'playlists', 'artists', 'albums', 'genres'];
  if (validTabs.includes(view.tab)) state.tab = view.tab;
  state.selectedGroup = typeof view.selectedGroup === 'string' ? view.selectedGroup : null;
  state.search = typeof view.search === 'string' ? view.search : '';
  applySortPreferenceForView();

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.tab);
  });
  const searchInput = document.getElementById('search-input');
  const clearButton = document.getElementById('clear-search');
  searchInput.value = state.search;
  clearButton.hidden = !state.search;
  renderAll();
  requestAnimationFrame(() => {
    document.getElementById('main-view').scrollTop = Number.isFinite(view.scrollTop) ? view.scrollTop : 0;
  });
}

function restoreAppHistoryState(entry) {
  if (!entry || !['library', 'player'].includes(entry.sithWaveView)) return false;
  activeAppHistoryState = entry;
  const view = entry.view;
  const mainView = document.getElementById('main-view');
  let lastMainScrollTop = 0;
  mainView.addEventListener('scroll', () => {
    const currentTop = mainView.scrollTop;
    const appRoot = document.getElementById('app');
    if (['favorites', 'playlists', 'recent'].includes(state.tab)) {
      appRoot?.classList.remove('hide-topbar');
      lastMainScrollTop = currentTop;
      return;
    }
    mainView.classList.toggle('is-scrolled', currentTop > 24);
    if (currentTop <= 16) {
      appRoot?.classList.remove('hide-topbar');
    } else if (currentTop > lastMainScrollTop + 8) {
      appRoot?.classList.add('hide-topbar');
    } else if (currentTop < lastMainScrollTop - 8) {
      appRoot?.classList.remove('hide-topbar');
    }
    lastMainScrollTop = currentTop;
  }, { passive: true });

  const needsViewRestore = !view ||
    view.tab !== state.tab ||
    view.selectedGroup !== state.selectedGroup ||
    view.search !== state.search ||
    (Number.isFinite(view.scrollTop) && view.scrollTop !== mainView.scrollTop);
  if (needsViewRestore) restoreLibraryView(view);
  document.getElementById('full-player').classList.toggle('hidden', entry.sithWaveView !== 'player');
  const visibleModals = new Set(Array.isArray(entry.modals) ? entry.modals : []);
  document.querySelectorAll('.modal').forEach((modal) => {
    modal.classList.toggle('hidden', !visibleModals.has(modal.id));
  });
  return true;
}

function pushLibraryHistory(previousView) {
  const current = activeAppHistoryState || history.state || {};
  const previous = { ...current, view: previousView };
  history.replaceState(previous, '', location.href);
  const entry = {
    ...previous,
    sithWaveView: 'library',
    navDepth: (Number.isInteger(previous.navDepth) ? previous.navDepth : 0) + 1,
    view: captureLibraryView(),
    modals: Array.isArray(previous.modals) ? previous.modals : []
  };
  history.pushState(entry, '', location.href);
  activeAppHistoryState = entry;
}

function focusFirstModalControl(modal) {
  const firstControl = [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')]
    .find((control) => !control.hidden);
  firstControl?.focus({ preventScroll: true });
}

function showModal(id) {
  const modal = document.getElementById(id);
  if (!modal || !modal.classList.contains('hidden')) return;
  const current = replaceCurrentHistoryView();
  const currentModals = Array.isArray(current.modals) ? current.modals : [];
  const entry = {
    ...current,
    view: captureLibraryView(),
    modals: [...currentModals, id]
  };
  history.pushState(entry, '', location.href);
  activeAppHistoryState = entry;
  modal.classList.remove('hidden');
  focusFirstModalControl(modal);
}

function hideModal(id) {
  const modal = document.getElementById(id);
  if (!modal || modal.classList.contains('hidden')) return;
  const current = activeAppHistoryState || history.state;
  const currentModals = Array.isArray(current?.modals) ? current.modals : [];
  modal.classList.add('hidden');
  if (currentModals[currentModals.length - 1] === id) {
    history.back();
  } else if (currentModals.includes(id)) {
    const entry = { ...current, modals: currentModals.filter((modalId) => modalId !== id) };
    history.replaceState(entry, '', location.href);
    activeAppHistoryState = entry;
  }
}

function replaceTopModal(previousId, nextId) {
  const previous = document.getElementById(previousId);
  const next = document.getElementById(nextId);
  const current = activeAppHistoryState || history.state;
  const modals = Array.isArray(current?.modals) ? current.modals : [];
  if (previous && next && modals[modals.length - 1] === previousId) {
    const entry = { ...current, modals: [...modals.slice(0, -1), nextId] };
    history.replaceState(entry, '', location.href);
    activeAppHistoryState = entry;
    previous.classList.add('hidden');
    next.classList.remove('hidden');
    focusFirstModalControl(next);
    return;
  }
  hideModal(previousId);
  showModal(nextId);
}

function initializeLibraryHistory() {
  const current = history.state;
  const entry = {
    ...(current && current.sithWaveView === 'library' ? current : {}),
    sithWaveView: 'library',
    navDepth: Number.isInteger(current?.navDepth) && current.navDepth >= 0 ? current.navDepth : 0,
    view: current?.view && typeof current.view === 'object' ? current.view : captureLibraryView(),
    modals: []
  };
  history.replaceState(entry, '', location.href);
  restoreAppHistoryState(entry);
}

function activateTab(tab, shouldScroll = true) {
  if (!tab) return;
  const previousView = captureLibraryView();
  const nextTab = tab.dataset.tab;
  const viewChanged = previousView.tab !== nextTab || previousView.selectedGroup !== null || previousView.search !== '';
  if (viewChanged) pushViewStep();
  state.tab = nextTab;
  state.selectedGroup = null;
  applySortPreferenceForView();
  clearSearch();
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.tab);
  });

  document.getElementById('main-view').scrollTop = 0;
  if (shouldScroll) tab.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  renderAll();
  if (viewChanged) pushLibraryHistory(previousView);
}

function formatSongCount(count) {
  const remainder100 = count % 100;
  const remainder10 = count % 10;
  const unit = remainder100 >= 11 && remainder100 <= 14
    ? 'pjesama'
    : remainder10 === 1 ? 'pjesma' : remainder10 >= 2 && remainder10 <= 4 ? 'pjesme' : 'pjesama';
  return `${count} ${unit}`;
}

function firstLetter(value) {
  const letter = String(value).trim().charAt(0).toLocaleUpperCase('hr');
  return /^\p{L}$/u.test(letter) ? letter : '#';
}

function initializeAlphabetIndex(container, alphabetIndex, letters) {
  if (!letters.length) return;
  container.classList.add('has-alphabet-index');
  alphabetIndex.innerHTML = letters.map((letter, index) =>
    `<button type="button" class="alphabet-jump" data-target="${index}" aria-label="Slovo ${escapeHtml(letter)}">${escapeHtml(letter)}</button>`
  ).join('');
  alphabetIndex.hidden = false;
}

let listRenderVersion = 0;
let renderedSongQueue = [];

function appendListRowsInFrames(container, rowCount, renderRow, version, onComplete) {
  let cursor = 0;
  const appendBatch = () => {
    if (version !== listRenderVersion) return;
    const end = Math.min(cursor + 48, rowCount);
    const rows = [];
    while (cursor < end) rows.push(renderRow(cursor++));
    if (rows.length) container.insertAdjacentHTML('beforeend', rows.join(''));
    if (cursor < rowCount) requestAnimationFrame(appendBatch);
    else if (onComplete) onComplete();
  };
  if (rowCount) requestAnimationFrame(appendBatch);
  else if (onComplete) onComplete();
}

function updateCollectionHeader(countText) {
  const title = document.getElementById('collection-title');
  const count = document.getElementById('collection-count');
  const backButton = document.getElementById('collection-back');
  if (!title || !count || !backButton) return;
  if (state.tab === 'favorites') title.textContent = 'Favoriti';
  else if (state.tab === 'recent') title.textContent = 'Nedavno';
  else if (state.tab === 'playlists') {
    title.textContent = state.selectedGroup
      ? state.playlists[state.selectedGroup]?.name || 'Playliste'
      : 'Playliste';
  }
  count.textContent = countText;
  backButton.setAttribute(
    'aria-label',
    state.tab === 'playlists' && state.selectedGroup
      ? 'Natrag na popis playlista'
      : 'Natrag na sve pjesme'
  );
}

function representativeCover(songs) {
  let selected = null;
  for (const song of songs) {
    if (!song.cover || song.cover === DEFAULT_ARTWORK) continue;
    if (!selected || (song.playCount || 0) > (selected.playCount || 0)) selected = song;
  }
  return selected ? selected.cover : DEFAULT_ARTWORK;
}

// ===== FILTRIRANJE, SORTIRANJE I PRIKAZ KNJIŽNICE =====
function getFilteredSongs() {
  let list = [...state.songs];

  if (state.tab === 'favorites') {
    list = list.filter((s) => state.favorites.has(s.id));
  } else if (state.tab === 'recent') {
    const map = new Map(state.songs.map((s) => [s.id, s]));
    list = state.recent.map((id) => map.get(id)).filter(Boolean);
  } else if (state.tab === 'playlists' && state.selectedGroup) {
    const pl = state.playlists[state.selectedGroup];
    const map = new Map(state.songs.map((s) => [s.id, s]));
    list = pl ? pl.songIds.map((id) => map.get(id)).filter(Boolean) : [];
  } else if (state.tab === 'artists' && state.selectedGroup) {
    list = list.filter((s) => s.artist === state.selectedGroup);
  } else if (state.tab === 'albums' && state.selectedGroup) {
    list = list.filter((s) => s.album === state.selectedGroup);
  } else if (state.tab === 'genres' && state.selectedGroup) {
    list = list.filter((s) => (s.genre || 'Bez žanra') === state.selectedGroup);
  }

  if (state.search.trim()) {
    const q = state.search.toLowerCase();
    list = list.filter((s) =>
      s.title.toLowerCase().includes(q) ||
      s.artist.toLowerCase().includes(q) ||
      s.album.toLowerCase().includes(q) ||
      s.genre.toLowerCase().includes(q)
    );
  }

  if (state.tab !== 'recent') {
    const valueForSort = (song) => {
      const value = song[state.sortBy];
      if (value !== null && value !== undefined && String(value).trim()) return String(value);
      return state.sortBy === 'genre' ? 'Bez žanra'
        : ['artist', 'album'].includes(state.sortBy) ? 'Unknown' : '';
    };
    list.sort((a, b) => {
      let res = 0;
      if (state.sortBy === 'rating') res = getSongRating(a.id) - getSongRating(b.id);
      else if (state.sortBy === 'added') res = a.addedAt - b.addedAt;
      else if (state.sortBy === 'plays') res = (a.playCount || 0) - (b.playCount || 0);
      else res = valueForSort(a).localeCompare(valueForSort(b), 'hr');
      return state.sortAsc ? res : -res;
    });
  }
  return list;
}

function renderEmptyState(container, title, description, showImport = false) {
  container.innerHTML = `
    <div class="empty-state">
      <div class="empty-state-mark">
        <svg class="icon" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
      </div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(description)}</p>
      ${showImport ? '<button id="empty-add-library" class="secondary-btn">Odaberi glazbenu mapu</button>' : ''}
    </div>`;
  const importButton = document.getElementById('empty-add-library');
  if (importButton) importButton.onclick = selectMusicFolder;
}
function highlightActiveSongRow() {
  const activeId = state.currentQueue[state.currentIndex]?.id;
  document.querySelectorAll('#list-container .song-item[data-song-id]').forEach((row) => {
    row.classList.toggle('playing', row.dataset.songId === activeId);
  });
}

function renderList() {
  const container = document.getElementById('list-container');
  const alphabetIndex = document.getElementById('alphabet-index');
  const contextBar = document.getElementById('context-bar');
  const collectionHeader = document.getElementById('collection-header');
  const backBtn = document.getElementById('back-group-btn');
  const newPlBtn = document.getElementById('btn-new-playlist');
  const importPlBtn = document.getElementById('btn-import-playlist');
  const exportPlBtn = document.getElementById('btn-export-playlist');
  const deletePlBtn = document.getElementById('btn-delete-playlist');
  const editPlBtn = document.getElementById('btn-edit-playlist');
  const playContextBtn = document.getElementById('btn-play-context');
  const titleEl = document.getElementById('context-title');
  const subEl = document.getElementById('context-subtitle');
  const contextProfileSelect = document.getElementById('context-profile-select');

  const renderVersion = ++listRenderVersion;
  const usesSeparateScreen = ['favorites', 'playlists', 'recent'].includes(state.tab);
  renderedSongQueue = [];
  document.body.classList.toggle('separate-screen', usesSeparateScreen);
  collectionHeader.hidden = !usesSeparateScreen;
  contextBar.hidden = state.tab === 'favorites' || state.tab === 'recent';
  alphabetIndex.hidden = true;
  alphabetIndex.innerHTML = '';
  container.classList.remove('has-alphabet-index');
  container.innerHTML = '';
  const isGroupRoot = ['playlists', 'artists', 'albums', 'genres'].includes(state.tab) && !state.selectedGroup;
  contextProfileSelect.hidden = state.tab === 'playlists' && !state.selectedGroup;
  backBtn.hidden = !state.selectedGroup;
  newPlBtn.hidden = state.tab !== 'playlists' || !!state.selectedGroup;
  importPlBtn.hidden = state.tab !== 'playlists' || !!state.selectedGroup;
  exportPlBtn.hidden = state.tab !== 'playlists' || !state.selectedGroup;
  deletePlBtn.hidden = state.tab !== 'playlists' || !state.selectedGroup || !state.playlists[state.selectedGroup];
  editPlBtn.hidden = state.tab !== 'playlists' || !state.selectedGroup || !state.playlists[state.selectedGroup];
  playContextBtn.hidden = state.tab === 'playlists' && !state.selectedGroup;
  playContextBtn.querySelector('span').textContent =
    state.tab === 'playlists' && state.selectedGroup ? 'Pusti nasumično' : 'Nasumična reprodukcija';
  document.querySelectorAll('.quick-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.shortcutTab === state.tab);
  });

  if (isGroupRoot) {
    container.className = 'list-view-cards grouped-directory';
    let entries;
    let rowCountLabel;

    if (state.tab === 'playlists') {
      entries = Object.values(state.playlists).map((playlist) => {
        const songs = playlist.songIds.map((id) => state.songs.find((song) => song.id === id)).filter(Boolean);
        return {
          id: playlist.id,
          name: playlist.name,
          count: playlist.songIds.length,
          cover: playlist.cover || representativeCover(songs),
          createdAt: getPlaylistCreatedAt(playlist)
        };
      });
      titleEl.textContent = 'Moje playliste';
      rowCountLabel = 'lista';
    } else {
      const key = state.tab === 'artists' ? 'artist' : state.tab === 'albums' ? 'album' : 'genre';
      const groups = new Map();
      state.songs.forEach((s) => {
        const name = s[key] || (key === 'genre' ? 'Bez žanra' : 'Unknown');
        const group = groups.get(name) || { count: 0, songs: [] };
        group.count++;
        group.songs.push(s);
        groups.set(name, group);
      });
      titleEl.textContent = state.tab === 'artists' ? 'Izvođači' : state.tab === 'albums' ? 'Albumi' : 'Žanrovi';
      entries = Array.from(groups.entries()).map(([name, group]) => ({
        id: name,
        name,
        count: group.count,
        cover: representativeCover(group.songs)
      }));
      rowCountLabel = 'stavki';
    }

    const query = state.search.trim().toLocaleLowerCase('hr');
    if (query) entries = entries.filter((entry) => entry.name.toLocaleLowerCase('hr').includes(query));
    const alphabeticallySorted = state.tab !== 'playlists' || state.sortBy !== 'added';
    entries.sort((a, b) => {
      const result = state.tab === 'playlists' && state.sortBy === 'added'
        ? a.createdAt - b.createdAt
        : a.name.localeCompare(b.name, 'hr');
      return state.sortAsc ? result : -result;
    });
    subEl.textContent = `${entries.length} ${rowCountLabel}`;
    updateCollectionHeader(subEl.textContent);

    if (!entries.length) {
      renderEmptyState(
        container,
        state.search.trim() ? 'Nema rezultata' : state.songs.length ? 'Ovdje još nema sadržaja' : 'Dodaj svoju glazbu',
        state.search.trim()
          ? 'Pokušaj drugi naziv ili očisti pretragu.'
          : state.songs.length ? 'Kad napraviš playlistu, pojavit će se ovdje.' : 'Odaberi mapu s glazbom. Pjesme će ostati spremljene i za offline slušanje.',
        !state.songs.length
      );
      return;
    }

    const letters = [];
    let currentLetter = null;
    appendListRowsInFrames(container, entries.length, (index) => {
      const entry = entries[index];
      let heading = '';
      if (alphabeticallySorted) {
        const letter = firstLetter(entry.name);
        if (letter !== currentLetter) {
          currentLetter = letter;
          const targetIndex = letters.length;
          letters.push(letter);
          heading = `<h3 class="alphabet-heading" id="alphabet-heading-${targetIndex}">${escapeHtml(letter)}</h3>`;
        }
      }
      return `${heading}<div class="song-item" data-group="${escapeHtml(entry.id)}"><img src="${escapeHtml(entry.cover)}" alt="" loading="lazy" /><div class="song-meta"><div class="song-title">${escapeHtml(entry.name)}</div><div class="song-sub">${formatSongCount(entry.count)}</div></div></div>`;
    }, renderVersion, () => {
      if (alphabeticallySorted) initializeAlphabetIndex(container, alphabetIndex, letters);
    });
    return;
  }

  const classes = ['list-view-cards', 'list-view-compact', 'list-view-grid'];
  container.className = classes[state.viewMode];

  const songs = getFilteredSongs();
  const activeSong = state.currentQueue[state.currentIndex];
  const profId = getActiveProfileId();

  titleEl.textContent = state.selectedGroup
    ? (state.tab === 'playlists' ? state.playlists[state.selectedGroup]?.name : state.selectedGroup)
    : document.querySelector(`.tab[data-tab="${state.tab}"] span`).textContent;
  subEl.textContent = formatSongCount(songs.length);
  updateCollectionHeader(subEl.textContent);
  renderedSongQueue = songs;

  if (!songs.length) {
    const hasLibrary = state.songs.length > 0;
    renderEmptyState(
      container,
      hasLibrary ? 'Nema rezultata' : 'Dodaj svoju glazbu',
      hasLibrary ? 'Pokušaj promijeniti pretragu ili odaberi drugu kategoriju.' : 'Odaberi mapu s glazbom. Pjesme će ostati spremljene i za offline slušanje.',
      !hasLibrary
    );
    return;
  }

  const songItemMarkup = (s) => {
    const details = [s.artist, s.album !== 'Unknown' ? s.album : '', s.genre, s.year].filter(Boolean);
    const playCount = s.playCount || 0;
    const badge = state.tab === 'most-played'
      ? `<span class="song-badge">${playCount} ${playCount === 1 ? 'slušanje' : 'slušanja'}</span>`
      : profId !== 'off' ? `<span class="song-badge">${getSongRating(s.id)} ★</span>` : '';
    return `<div class="song-item ${activeSong?.id === s.id ? 'playing' : ''}" data-song-id="${escapeHtml(s.id)}"> <img src="${escapeHtml(s.cover)}" alt="" loading="lazy" /> <div class="song-meta"> <div class="song-title">${escapeHtml(s.title)}</div> <div class="song-sub">${details.map(escapeHtml).join(' · ')}</div> </div> ${badge} </div>`;
  };
  const alphabeticalField = ['title', 'artist', 'album', 'genre'].includes(state.sortBy) ? state.sortBy : null;
  const letters = [];
  let currentLetter = null;
  appendListRowsInFrames(container, songs.length, (index) => {
    const song = songs[index];
    let heading = '';
    if (alphabeticalField) {
      const label = song[alphabeticalField] || (alphabeticalField === 'genre' ? 'Bez žanra' : 'Unknown');
      const letter = firstLetter(label);
      if (letter !== currentLetter) {
        currentLetter = letter;
        const targetIndex = letters.length;
        letters.push(letter);
        heading = `<h3 class="alphabet-heading" id="alphabet-heading-${targetIndex}">${escapeHtml(letter)}</h3>`;
      }
    }
    return `${heading}${songItemMarkup(song)}`;
  }, renderVersion, () => initializeAlphabetIndex(container, alphabetIndex, letters));
}
function renderAll() {
  if (state.tab === 'playlists' && state.selectedGroup && !state.playlists[state.selectedGroup]) {
    state.selectedGroup = null;
  }
  updateSortControls();
  populateProfileSelectors();
  renderList();
}

function updateSortControls() {
  const context = getSortContextKey();
  const fields = SORT_CONTEXT_FIELDS[context] || SORT_CONTEXT_FIELDS.all;
  const label = document.getElementById('sort-label');
  const optionsList = document.getElementById('sort-options-list');
  const direction = document.getElementById('sort-dir-btn');
  const sortOpen = document.getElementById('sort-open-btn');
  const viewMode = document.getElementById('view-mode-btn');
  if (!label || !optionsList || !direction || !sortOpen || !viewMode) return;
  const hideViewMode = ['playlists', 'artists', 'albums', 'genres'].includes(state.tab) && !state.selectedGroup;
  viewMode.hidden = hideViewMode;
  sortOpen.hidden = fields.length === 0;

  label.textContent = fields.length ? 'Sortiraj po' : 'Nedavno slušano';
  optionsList.innerHTML = fields.map((field) => `
    <button class="sort-option" type="button" role="radio" aria-checked="${field === state.sortBy}" data-sort-field="${field}">
      <span>${SORT_FIELDS[field]}</span>
      <svg class="icon sort-option-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
    </button>`).join('');
  direction.hidden = fields.length === 0;
  direction.textContent = `${state.sortAsc ? '↑' : '↓'} ${state.sortAsc ? 'Uzlazno' : 'Silazno'}`;
  const directionLabel = state.sortAsc ? 'uzlazno' : 'silazno';
  direction.title = `Sortirano po ${SORT_FIELDS[state.sortBy] || 'datumu dodavanja'} (${directionLabel}); promijeni redoslijed`;
  direction.setAttribute('aria-label', `Promijeni redoslijed sortiranja, trenutno ${directionLabel}`);
  viewMode.title = ['Kartice', 'Kompaktan popis', 'Mreža'][state.viewMode];
  viewMode.setAttribute('aria-label', `Promijeni prikaz, trenutno ${viewMode.title}`);
  const displayMode = document.getElementById('display-mode-select');
  if (displayMode) displayMode.value = String(state.viewMode);
}

function formatTime(sec) {
  if (!isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function updateSeekAccessibility(position, duration) {
  const boundedPosition = Number.isFinite(position) ? Math.max(0, position) : 0;
  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const value = String(safeDuration ? Math.round(boundedPosition / safeDuration * 100) : 0);
  ['waveform-canvas', 'mini-progress-track'].forEach((id) => {
    const control = document.getElementById(id);
    if (!control) return;
    control.setAttribute('aria-valuenow', value);
    control.setAttribute('aria-valuetext', `${formatTime(boundedPosition)} od ${formatTime(safeDuration)}`);
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[char]);
}

// ===== POVEZIVANJE DOGAĐAJA (EVENTS) =====
window.addEventListener('DOMContentLoaded', async () => {
  const listContainer = document.getElementById('list-container');
  listContainer.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const groupElement = event.target.closest('[data-group]');
    if (groupElement && listContainer.contains(groupElement)) {
      const previousView = captureLibraryView();
      pushViewStep();
      clearSearch();
      state.selectedGroup = groupElement.dataset.group;
      applySortPreferenceForView();
      document.getElementById('main-view').scrollTop = 0;
      renderAll();
      pushLibraryHistory(previousView);
      return;
    }
    const songElement = event.target.closest('[data-song-id]');
    if (!songElement || !listContainer.contains(songElement)) return;
    const queue = renderedSongQueue;
    const songIndex = queue.findIndex((song) => song.id === songElement.dataset.songId);
    if (songIndex < 0) return;
    clearSearch();
    replaceCurrentHistoryView();
    state.currentQueue = queue;
    state.history = [];
    playSongAt(songIndex, false);
  });
  if (!window.SithWaveNative && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
  await openDB();
  const migratedLegacySort = await loadMeta();
  if (migratedLegacySort && db) await writeMetaTransaction();
  let nativeSettings = {};
  if (window.SithWaveNative) {
    try {
      nativeSettings = JSON.parse(window.SithWaveNative.getSettings() || '{}');
      if (Array.isArray(nativeSettings.favorites)) {
        const favoriteIds = nativeSettings.favorites.filter((id) => typeof id === 'string');
        state.favorites = nativeSettings.favoritesInitialized
          ? new Set(favoriteIds)
          : new Set([...state.favorites, ...favoriteIds]);
      }
      if (nativeSettings.optionsInitialized) {
        if (typeof nativeSettings.shuffle === 'boolean') state.shuffle = nativeSettings.shuffle;
        if (['all', 'one', 'off'].includes(nativeSettings.loopMode)) state.loopMode = nativeSettings.loopMode;
      }
      await writeMetaTransaction();
    } catch (error) {
      console.error('Android player postavke nisu se mogle učitati.', error);
    }
  }
  await loadSongFiles();
  if (window.SithWaveNative) {
    window.SithWaveNative.syncFavorites(JSON.stringify([...state.favorites]));
    const nativePlayCounts = nativeSettings.playCounts && typeof nativeSettings.playCounts === 'object'
      ? nativeSettings.playCounts
      : {};
    const changedSongs = [];
    for (const song of state.songs) {
      const count = nativePlayCounts[song.id];
      if (Number.isInteger(count) && count > (song.playCount || 0)) {
        song.playCount = count;
        changedSongs.push(song);
      }
    }
    if (changedSongs.length) await saveSongFiles(changedSongs);
    if (Array.isArray(nativeSettings.recent)) {
      state.recent = [...new Set([
        ...nativeSettings.recent.filter((id) => typeof id === 'string'),
        ...state.recent
      ])].slice(0, 100);
    }
    await writeMetaTransaction();
  }
  updateShuffleControl();
  updateLoopControl();
  document.getElementById('mini-play').innerHTML = playerIcon('play');
  document.getElementById('fp-play').innerHTML = playerIcon('play');
  renderAll();
  initializeLibraryHistory();

  document.getElementById('btn-open-drawer').onclick = openNavigationDrawer;
  document.getElementById('btn-close-drawer').onclick = () => closeNavigationDrawer(true);
  document.getElementById('drawer-scrim').onclick = () => closeNavigationDrawer(true);
  document.querySelectorAll('.drawer-action').forEach((button) => {
    button.addEventListener('click', () => closeNavigationDrawer());
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('navigation-drawer').classList.contains('open')) {
      closeNavigationDrawer(true);
    }
  });
  document.getElementById('btn-open-profile-manager').onclick = () => {
    populateProfileSelectors();
    showModal('modal-profile-manager');
  };
  document.getElementById('btn-open-view-style').onclick = () => {
    document.getElementById('display-mode-select').value = String(state.viewMode);
    showModal('modal-view-style');
  };
  document.getElementById('btn-open-settings').onclick = () => {
    document.getElementById('settings-shuffle').checked = state.shuffle;
    document.getElementById('settings-loop-mode').value = state.loopMode;
    showModal('modal-settings');
  };
  document.getElementById('close-sort').onclick = () => hideModal('modal-sort');
  document.getElementById('close-profile-manager').onclick = () => hideModal('modal-profile-manager');
  document.getElementById('close-view-style').onclick = () => hideModal('modal-view-style');
  document.getElementById('close-settings').onclick = () => hideModal('modal-settings');
  document.getElementById('create-profile-from-manager').onclick = () => {
    document.getElementById('new-profile-name').value = '';
    replaceTopModal('modal-profile-manager', 'modal-profile');
  };
  document.getElementById('btn-backup').onclick = () => showModal('modal-backup');
  document.getElementById('close-backup').onclick = () => hideModal('modal-backup');
  document.getElementById('export-backup').onclick = () => {
    const backup = createLibraryBackup();
    const json = JSON.stringify(backup, null, 2);
    const fileName = `sithwave-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (window.SithWaveNative) {
      window.SithWaveNative.exportBackup(json, fileName);
      return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  document.getElementById('import-backup').onclick = () => document.getElementById('backup-file-input').click();
  document.getElementById('backup-file-input').onchange = async (event) => {
    const input = event.target;
    try {
      const file = input.files[0];
      if (!file) return;
      if (/\.xspf$/i.test(file.name)) {
        if (file.size > 5 * 1024 * 1024) throw new Error('XSPF playlista je veća od dopuštenih 5 MB.');
        const imported = parseXspfPlaylist(await file.text(), file.name);
        openImportedPlaylist(imported, 'modal-backup');
        return;
      }
      if (file.size > 10 * 1024 * 1024) throw new Error('Sigurnosna kopija je veća od dopuštenih 10 MB.');
      const backup = validateBackupText(await file.text());
      const result = await restoreLibraryBackup(backup);
      hideModal('modal-backup');
      const message = result.unmatchedCount
        ? `Uvezeno pjesama: ${result.restoredCount}. Nije povezano: ${result.unmatchedCount}.`
        : `Sigurnosna kopija je uvezena. Povezano pjesama: ${result.restoredCount}.`;
      alert(message);
    } catch (error) {
      console.error('Uvoz sigurnosne kopije nije uspio:', error);
      alert(`Uvoz sigurnosne kopije nije uspio: ${error.message || error}`);
    } finally {
      input.value = '';
    }
  };

  document.getElementById('btn-add-folder').onclick = selectMusicFolder;
  const handleFileInputChange = async (e) => {
    try {
      await handleFilesSelected(e.target.files);
    } catch (error) {
      setLibraryImportBusy(false);
      renderAll();
      console.error('Učitavanje odabranih pjesama nije uspjelo:', error);
      alert(`Učitavanje pjesama nije uspjelo: ${error.message || error}`);
    } finally {
      e.target.value = '';
    }
  };
  document.getElementById('folder-input').onchange = handleFileInputChange;
  document.getElementById('file-input').onchange = handleFileInputChange;

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.onclick = () => {
      const inDrawer = !!tab.closest('#drawer-nav');
      if (inDrawer) closeNavigationDrawer();
      activateTab(tab, !inDrawer);
    };
  });
  document.querySelectorAll('[data-shortcut-tab]').forEach((card) => {
    card.onclick = () => {
      const tab = document.querySelector(`#drawer-nav .tab[data-tab="${card.dataset.shortcutTab}"]`);
      activateTab(tab, false);
    };
  });
  document.getElementById('collection-back').onclick = () => {
    if (!goBackOneStep()) {
      activateTab(document.querySelector('#category-tabs .tab[data-tab="all"]'), false);
    }
  };


  document.getElementById('back-group-btn').onclick = () => {
    if (history.state?.navDepth > 0) history.back();
    else {
      state.selectedGroup = null;
      clearSearch();
      document.getElementById('main-view').scrollTop = 0;
      renderAll();
    }
  };

  const searchIn = document.getElementById('search-input');
  searchIn.oninput = () => {
    state.search = searchIn.value;
    document.getElementById('clear-search').hidden = !state.search;
    renderList();
    replaceCurrentHistoryView();
  };
  document.getElementById('clear-search').onclick = () => {
    searchIn.value = '';
    state.search = '';
    document.getElementById('clear-search').hidden = true;
    renderList();
    replaceCurrentHistoryView();
  };

  const alphabetIndex = document.getElementById('alphabet-index');
  const jumpToLetter = (button, behavior) => {
    const heading = document.getElementById(`alphabet-heading-${button.dataset.target}`);
    if (heading) heading.scrollIntoView({ behavior, block: 'start' });
  };
  alphabetIndex.addEventListener('click', (event) => {
    const button = event.target.closest('.alphabet-jump');
    if (button) jumpToLetter(button, 'smooth');
  });
  let alphabetPointerId = null;
  let lastAlphabetTarget = null;
  const jumpAtPointer = (event) => {
    const button = document.elementFromPoint(event.clientX, event.clientY)?.closest('.alphabet-jump');
    if (!button || button.dataset.target === lastAlphabetTarget) return;
    lastAlphabetTarget = button.dataset.target;
    jumpToLetter(button, 'auto');
  };
  alphabetIndex.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.alphabet-jump')) return;
    event.preventDefault();
    alphabetPointerId = event.pointerId;
    lastAlphabetTarget = null;
    alphabetIndex.setPointerCapture(event.pointerId);
    jumpAtPointer(event);
  });
  alphabetIndex.addEventListener('pointermove', (event) => {
    if (event.pointerId === alphabetPointerId) jumpAtPointer(event);
  });
  const stopAlphabetDrag = (event) => {
    if (event.pointerId !== alphabetPointerId) return;
    alphabetPointerId = null;
    lastAlphabetTarget = null;
  };
  alphabetIndex.addEventListener('pointerup', stopAlphabetDrag);
  alphabetIndex.addEventListener('pointercancel', stopAlphabetDrag);
  alphabetIndex.addEventListener('lostpointercapture', stopAlphabetDrag);

  const mainView = document.getElementById('main-view');
  let swipeStart = null;
  let suppressClickUntil = 0;
  mainView.addEventListener('pointerdown', (event) => {
    if (event.isPrimary === false ||
      (event.pointerType === 'mouse' && event.button !== 0) ||
      event.target.closest('button, input, select, textarea, a, canvas, .alphabet-index, [data-no-swipe]')) {
      swipeStart = null;
      return;
    }
    swipeStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, axis: null };
  });
  window.addEventListener('pointermove', (event) => {
    if (!swipeStart || event.pointerId !== swipeStart.pointerId) return;
    const deltaX = event.clientX - swipeStart.x;
    const deltaY = event.clientY - swipeStart.y;
    if (swipeStart.axis === null && Math.abs(deltaY) > 20 && Math.abs(deltaY) > Math.abs(deltaX)) {
      swipeStart = null;
    } else if (swipeStart.axis === null && Math.abs(deltaX) > 28 && Math.abs(deltaX) > Math.abs(deltaY) * 1.4) {
      swipeStart.axis = 'horizontal';
    }
    if (swipeStart?.axis === 'horizontal') {
      event.preventDefault();
    }
  }, { passive: false });
  window.addEventListener('pointerup', (event) => {
    if (!swipeStart || event.pointerId !== swipeStart.pointerId) return;
    const start = swipeStart;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    swipeStart = null;
    if (start.axis !== 'horizontal' || Math.abs(deltaX) < 80 || Math.abs(deltaY) > 60) return;

    if (['favorites', 'playlists', 'recent'].includes(state.tab)) return;
    const tabs = [...document.querySelectorAll('#category-tabs .tab')];

    const currentIndex = tabs.findIndex((tab) => tab.dataset.tab === state.tab);
    const nextIndex = deltaX < 0 ? currentIndex + 1 : currentIndex - 1;
    suppressClickUntil = Date.now() + 450;
    if (nextIndex < 0 || nextIndex >= tabs.length) return;
    activateTab(tabs[nextIndex], false);
  }, { passive: true });
  const cancelSwipe = (event) => {
    if (swipeStart && event.pointerId === swipeStart.pointerId) swipeStart = null;
  };
  window.addEventListener('pointercancel', cancelSwipe);
  window.addEventListener('lostpointercapture', cancelSwipe);
  mainView.addEventListener('click', (event) => {
    if (Date.now() >= suppressClickUntil) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  document.getElementById('sort-open-btn').onclick = () => showModal('modal-sort');
  document.getElementById('sort-options-list').addEventListener('click', (event) => {
    const option = event.target.closest('[data-sort-field]');
    if (!option) return;
    const field = option.dataset.sortField;
    const fields = SORT_CONTEXT_FIELDS[getSortContextKey()] || [];
    if (!fields.includes(field)) return;
    state.sortBy = field;
    state.sortAsc = !['added', 'plays'].includes(state.sortBy);
    saveCurrentSortPreference();
    updateSortControls();
    saveMeta();
    renderList();
    hideModal('modal-sort');
  });

  document.getElementById('sort-dir-btn').onclick = () => {
    if (!(SORT_CONTEXT_FIELDS[getSortContextKey()] || []).length) return;
    state.sortAsc = !state.sortAsc;
    saveCurrentSortPreference();
    updateSortControls();
    saveMeta();
    renderList();
  };
  document.getElementById('view-mode-btn').onclick = () => {
    state.viewMode = (state.viewMode + 1) % 3;
    document.getElementById('display-mode-select').value = String(state.viewMode);
    saveMeta();
    renderList();
  };
  document.getElementById('display-mode-select').onchange = (event) => {
    const mode = Number(event.target.value);
    if (![0, 1, 2].includes(mode)) return;
    state.viewMode = mode;
    saveMeta();
    renderList();
    updateSortControls();
  };

  document.getElementById('btn-play-context').onclick = () => {
    let songs = getFilteredSongs();
    if (!songs.length) return;
    if (state.tab === 'playlists' && state.selectedGroup) {
      songs = [...songs];
      for (let index = songs.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        [songs[index], songs[swapIndex]] = [songs[swapIndex], songs[index]];
      }
    }
    state.currentQueue = songs;
    state.history = [];
    if (!state.shuffle) {
      state.shuffle = true;
      updateShuffleControl();
      syncNativePlaybackOptions(true);
      saveMeta();
    }
    const startIdx = pickNextWeightedIndex();
    playSongAt(startIdx, false);
  };

  const onProfileChange = (val) => {
    if (state.tab === 'playlists' && state.selectedGroup && state.playlists[state.selectedGroup]) {
      state.playlists[state.selectedGroup].profileId = val;
    } else {
      state.activeGlobalProfile = val;
    }
    saveMeta();
    renderAll();
  };
  document.getElementById('fp-profile-select').onchange = (e) => onProfileChange(e.target.value);
  document.getElementById('context-profile-select').onchange = (e) => onProfileChange(e.target.value);
  document.getElementById('profile-manager-select').onchange = (event) => {
    onProfileChange(event.target.value);
    document.getElementById('delete-profile').disabled = ['off', 'default'].includes(event.target.value);
  };
  document.getElementById('delete-profile').onclick = () => {
    const profileId = document.getElementById('profile-manager-select').value;
    const profile = state.profiles[profileId];
    if (!profile || profileId === 'default') return;
    if (!confirm(`Obrisati profil "${profile.name}" i njegove ocjene?`)) return;
    delete state.profiles[profileId];
    if (state.activeGlobalProfile === profileId) state.activeGlobalProfile = 'default';
    Object.values(state.playlists).forEach((playlist) => {
      if (playlist.profileId === profileId) playlist.profileId = 'default';
    });
    saveMeta();
    renderAll();
  };
  document.getElementById('settings-shuffle').onchange = (event) => {
    state.shuffle = event.target.checked;
    updateShuffleControl();
    syncNativePlaybackOptions(true);
    saveMeta();
    showPlaybackToast(`Pametni shuffle ${state.shuffle ? 'uključen' : 'isključen'}`);
  };
  document.getElementById('settings-loop-mode').onchange = (event) => {
    if (!['all', 'one', 'off'].includes(event.target.value)) return;
    state.loopMode = event.target.value;
    updateLoopControl();
    syncNativePlaybackOptions();
    const song = state.currentQueue[state.currentIndex];
    if (song) updateMediaSession(song);
    saveMeta();
  };
  document.getElementById('reset-sort-preferences').onclick = () => {
    if (!confirm('Vrati zadani način sortiranja za sve kartice?')) return;
    state.sortPreferences = createDefaultSortPreferences();
    applySortPreferenceForView();
    saveMeta();
    renderAll();
  };

  document.querySelectorAll('.star-btn').forEach((btn) => {
    btn.onclick = () => {
      const song = state.currentQueue[state.currentIndex];
      const profId = getActiveProfileId();
      if (!song || profId === 'off') return;
      state.profiles[profId].ratings[song.id] = Number(btn.dataset.val);
      saveMeta();
      updateStarHighlights();
      renderList();
    };
  });

  document.getElementById('btn-create-profile').onclick = () => showModal('modal-profile');
  document.getElementById('cancel-profile').onclick = () => hideModal('modal-profile');
  document.getElementById('save-profile').onclick = () => {
    const name = document.getElementById('new-profile-name').value.trim();
    if (!name) return;
    const initMode = document.getElementById('new-profile-init').value;
    const newId = 'prof_' + Date.now();
    const ratings = {};

    if (initMode === 'copy') {
      const curr = state.profiles[getActiveProfileId()] || state.profiles.default;
      Object.assign(ratings, curr.ratings);
    } else {
      const fixedVal = Number(initMode);
      state.songs.forEach((s) => { ratings[s.id] = fixedVal; });
    }

    state.profiles[newId] = { id: newId, name, ratings };
    onProfileChange(newId);
    document.getElementById('new-profile-name').value = '';
    hideModal('modal-profile');
  };

  const togglePlay = () => {
    if (window.SithWaveNative) window.SithWaveNative.togglePlayback();
    else if (audio.paused) audio.play();
    else audio.pause();
  };
  document.getElementById('mini-play').onclick = togglePlay;
  document.getElementById('fp-play').onclick = togglePlay;
  document.getElementById('mini-next').onclick = () => playNext(false);
  document.getElementById('fp-next').onclick = () => playNext(false);
  document.getElementById('mini-prev').onclick = playPrev;
  document.getElementById('fp-prev').onclick = playPrev;

  audio.onplay = () => {
    stopRequested = false;
    document.getElementById('mini-play').innerHTML = playerIcon('pause');
    document.getElementById('fp-play').innerHTML = playerIcon('pause');
    document.getElementById('mini-play').setAttribute('aria-label', 'Pauziraj');
    document.getElementById('fp-play').setAttribute('aria-label', 'Pauziraj');
    if (!window.SithWaveNative && 'mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    updateMediaPosition();
  };
  audio.onpause = () => {
    document.getElementById('mini-play').innerHTML = playerIcon('play');
    document.getElementById('fp-play').innerHTML = playerIcon('play');
    document.getElementById('mini-play').setAttribute('aria-label', 'Pusti');
    document.getElementById('fp-play').setAttribute('aria-label', 'Pusti');
    if (!window.SithWaveNative && 'mediaSession' in navigator) navigator.mediaSession.playbackState = stopRequested ? 'none' : 'paused';
    updateMediaPosition();
  };
  audio.onended = () => {
    playNext(true);
    if (!window.SithWaveNative && 'mediaSession' in navigator && audio.ended) navigator.mediaSession.playbackState = 'paused';
    updateMediaPosition();
  };

  audio.ontimeupdate = () => {
    if (activeSeek) return;
    const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
    document.getElementById('mini-progress-bar').style.width = `${ratio * 100}%`;
    document.getElementById('time-current').textContent = formatTime(audio.currentTime);
    document.getElementById('time-total').textContent = formatTime(audio.duration);
    drawWaveform(ratio);
    updateSeekAccessibility(audio.currentTime, audio.duration);
    updateMediaPosition();
  };
  audio.ondurationchange = updateMediaPosition;
  audio.onerror = () => {
    document.getElementById('mini-play').innerHTML = playerIcon('play');
    document.getElementById('fp-play').innerHTML = playerIcon('play');
    if (!window.SithWaveNative && 'mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  };

  const waveform = document.getElementById('waveform-canvas');
  let lastSeekAt = 0;
  let activeSeekSurface = null;
  const seekToTime = (position, forceCommit = true) => {
    const duration = window.SithWaveNative ? state.nativeDuration : audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const boundedPosition = Math.max(0, Math.min(duration, position));
    const now = performance.now();
    if (forceCommit || now - lastSeekAt >= 180) {
      if (window.SithWaveNative) {
        window.SithWaveNative.seekTo(boundedPosition);
      } else {
        audio.currentTime = boundedPosition;
      }
      lastSeekAt = now;
    }
    if (window.SithWaveNative) state.nativePosition = boundedPosition;
    const ratio = boundedPosition / duration;
    document.getElementById('mini-progress-bar').style.width = `${ratio * 100}%`;
    document.getElementById('time-current').textContent = formatTime(boundedPosition);
    document.getElementById('time-total').textContent = formatTime(duration);
    drawWaveform(ratio);
    updateSeekAccessibility(boundedPosition, duration);
  };
  const seekFromPointer = (surface, event, forceCommit = false) => {
    const rect = surface.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const duration = window.SithWaveNative ? state.nativeDuration : audio.duration;
    seekToTime(ratio * duration, forceCommit);
  };
  const bindSeekSurface = (surface) => {
    let seekingPointerId = null;
    let lastRequestedPosition = 0;
    surface.addEventListener('pointerdown', (event) => {
      if (activeSeekSurface || (event.button !== 0 && event.pointerType !== 'touch')) return;
      event.preventDefault();
      activeSeek = true;
      activeSeekSurface = surface;
      seekingPointerId = event.pointerId;
      surface.setPointerCapture(event.pointerId);
      seekFromPointer(surface, event, true);
      const duration = window.SithWaveNative ? state.nativeDuration : audio.duration;
      const rect = surface.getBoundingClientRect();
      lastRequestedPosition = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * duration;
    });
    surface.addEventListener('pointermove', (event) => {
      if (event.pointerId !== seekingPointerId) return;
      seekFromPointer(surface, event);
      const duration = window.SithWaveNative ? state.nativeDuration : audio.duration;
      const rect = surface.getBoundingClientRect();
      if (rect.width && Number.isFinite(duration)) {
        lastRequestedPosition = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * duration;
      }
    });
    const endSeek = (event, useFinalPointerPosition) => {
      if (event.pointerId !== seekingPointerId) return;
      if (useFinalPointerPosition) {
        seekFromPointer(surface, event, true);
        const duration = window.SithWaveNative ? state.nativeDuration : audio.duration;
        const rect = surface.getBoundingClientRect();
        if (rect.width && Number.isFinite(duration)) {
          lastRequestedPosition = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * duration;
        }
      } else {
        seekToTime(lastRequestedPosition, true);
      }
      seekingPointerId = null;
      activeSeekSurface = null;
      activeSeek = false;
    };
    surface.addEventListener('pointerup', (event) => endSeek(event, true));
    surface.addEventListener('pointercancel', (event) => endSeek(event, false));
    surface.addEventListener('lostpointercapture', (event) => endSeek(event, false));
    surface.addEventListener('keydown', (event) => {
      const duration = window.SithWaveNative ? state.nativeDuration : audio.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      const position = window.SithWaveNative ? state.nativePosition : audio.currentTime;
      if (event.key === 'ArrowLeft') seekToTime(position - 5);
      else if (event.key === 'ArrowRight') seekToTime(position + 5);
      else if (event.key === 'Home') seekToTime(0);
      else if (event.key === 'End') seekToTime(duration);
      else return;
      event.preventDefault();
    });
  };
  bindSeekSurface(waveform);
  bindSeekSurface(document.getElementById('mini-progress-track'));

  const toggleFav = () => {
    const song = state.currentQueue[state.currentIndex];
    if (!song) return;
    if (state.favorites.has(song.id)) state.favorites.delete(song.id);
    else state.favorites.add(song.id);
    if (window.SithWaveNative) {
      window.SithWaveNative.setFavoriteState(song.id, state.favorites.has(song.id));
      updateMediaSession(song);
    }
    saveMeta();
    updatePlayerUI(song);
    renderList();
  };
  window.onSithWaveNativeAction = (action, serializedPayload) => {
    let payload = {};
    try {
      payload = typeof serializedPayload === 'string' ? JSON.parse(serializedPayload) : serializedPayload || {};
    } catch (error) {
      console.error('Android media akcija sadržavala je neispravne podatke.', error);
      return;
    }

    if (action === 'error') {
      state.nativePlaying = false;
      document.getElementById('playback-status').hidden = true;
      document.getElementById('mini-play').innerHTML = playerIcon('play');
      document.getElementById('fp-play').innerHTML = playerIcon('play');
      alert(payload.message || 'Android player nije mogao reproducirati pjesmu.');
    } else if (action === 'favorite') {
      const song = state.songs.find((item) => item.id === payload.songId);
      if (song && typeof payload.favorite === 'boolean') {
        if (payload.favorite) state.favorites.add(song.id);
        else state.favorites.delete(song.id);
        saveMeta();
        updatePlayerUI(song);
        highlightActiveSongRow();
      }
    } else if (['state', 'track', 'stop'].includes(action)) {
      let stateChanged = false;
      const song = typeof payload.songId === 'string'
        ? state.songs.find((item) => item.id === payload.songId)
        : null;
      if (song) {
        const songChanged = state.currentQueue[state.currentIndex]?.id !== song.id;
        let index = state.currentQueue.findIndex((item) => item.id === song.id);
        if (index < 0) {
          state.currentQueue = state.songs;
          index = state.currentQueue.findIndex((item) => item.id === song.id);
        }
        if (index >= 0) state.currentIndex = index;
        if (typeof payload.favorite === 'boolean' && state.favorites.has(song.id) !== payload.favorite) {
          if (payload.favorite) state.favorites.add(song.id);
          else state.favorites.delete(song.id);
          stateChanged = true;
        }
        if (action === 'track' || songChanged) {
          updatePlayerUI(song);
          buildWaveform(song.file);
          updateMediaSession(song);
          highlightActiveSongRow();
        }

        if (Number.isInteger(payload.playCount) && payload.playCount > (song.playCount || 0)) {
          song.playCount = payload.playCount;
          saveSongFiles([song]).catch((error) => console.error(`Broj slušanja pjesme "${song.title}" nije spremljen.`, error));
          renderList();
        }
        if (payload.playing && state.recent[0] !== song.id) {
          state.recent = [song.id, ...state.recent.filter((id) => id !== song.id)].slice(0, 100);
          saveMeta();
        }
      }
      state.nativePlaying = action !== 'stop' && payload.playing === true;
      state.nativePosition = Number.isFinite(payload.position) ? payload.position : 0;
      state.nativeDuration = Number.isFinite(payload.duration) ? payload.duration : 0;
      const playbackStatus = document.getElementById('playback-status');
      playbackStatus.hidden = action === 'stop' || payload.buffering !== true;
      if (!playbackStatus.hidden) {
        document.getElementById('playback-status-text').textContent = 'Učitavam pjesmu…';
      }
      if (!activeSeek) updateSeekAccessibility(state.nativePosition, state.nativeDuration);
      if (Number.isFinite(payload.rate)) {
        document.getElementById('speed-slider').value = payload.rate;
        document.getElementById('speed-val').textContent = `${payload.rate.toFixed(2)}x`;
      }
      if (stateChanged && song) {
        updatePlayerUI(song);
        renderList();
      }
      const progress = state.nativeDuration ? state.nativePosition / state.nativeDuration : 0;
      if (!activeSeek) {
        document.getElementById('mini-progress-bar').style.width = `${progress * 100}%`;
        document.getElementById('time-current').textContent = formatTime(state.nativePosition);
        document.getElementById('time-total').textContent = formatTime(state.nativeDuration);
        drawWaveform(progress);
      }
      document.getElementById('mini-play').innerHTML = playerIcon(state.nativePlaying ? 'pause' : 'play');
      document.getElementById('fp-play').innerHTML = playerIcon(state.nativePlaying ? 'pause' : 'play');
      document.getElementById('mini-play').setAttribute('aria-label', state.nativePlaying ? 'Pauziraj' : 'Pusti');
      document.getElementById('fp-play').setAttribute('aria-label', state.nativePlaying ? 'Pauziraj' : 'Pusti');
      let optionsChanged = stateChanged;
      let optionMessage = '';
      if (typeof payload.shuffle === 'boolean' && state.shuffle !== payload.shuffle) {
        state.shuffle = payload.shuffle;
        updateShuffleControl();
        optionMessage = `Nasumično ${state.shuffle ? 'uključeno' : 'isključeno'}`;
        optionsChanged = true;
      }
      if (['all', 'one', 'off'].includes(payload.loopMode) && state.loopMode !== payload.loopMode) {
        state.loopMode = payload.loopMode;
        updateLoopControl();
        optionMessage = state.loopMode === 'one'
          ? 'Ponavljanje trenutne pjesme'
          : state.loopMode === 'all' ? 'Ponavljanje svih pjesama' : 'Ponavljanje isključeno';
        optionsChanged = true;
      }
      if (optionMessage) showPlaybackToast(optionMessage);
      if (optionsChanged) saveMeta();
    } else if (action === 'shuffle' && typeof payload.shuffle === 'boolean') {
      const changed = state.shuffle !== payload.shuffle;
      state.shuffle = payload.shuffle;
      updateShuffleControl();
      if (changed && state.shuffle) syncNativePlaybackOptions(true);
      if (changed) showPlaybackToast(`Nasumično ${state.shuffle ? 'uključeno' : 'isključeno'}`);
      saveMeta();
    } else if (action === 'loop' && ['all', 'one', 'off'].includes(payload.loopMode)) {
      const changed = state.loopMode !== payload.loopMode;
      state.loopMode = payload.loopMode;
      updateLoopControl();
      const label = state.loopMode === 'one'
        ? 'Ponavljanje trenutne pjesme'
        : state.loopMode === 'all' ? 'Ponavljanje svih pjesama' : 'Ponavljanje isključeno';
      if (changed) showPlaybackToast(label);
      saveMeta();
    }
  };
  document.getElementById('mini-fav').onclick = toggleFav;
  document.getElementById('fp-fav').onclick = toggleFav;

  document.getElementById('fp-shuffle').onclick = (e) => {
    state.shuffle = !state.shuffle;
    updateShuffleControl();
    showPlaybackToast(`Nasumično ${state.shuffle ? 'uključeno' : 'isključeno'}`);
    syncNativePlaybackOptions(state.shuffle);
    const song = state.currentQueue[state.currentIndex];
    if (song) updateMediaSession(song);
    saveMeta();
  };
  document.getElementById('fp-loop').onclick = () => {
    const modes = ['all', 'one', 'off'];
    state.loopMode = modes[(modes.indexOf(state.loopMode) + 1) % 3];
    const loopLabel = state.loopMode === 'one' ? 'Ponavljanje trenutne pjesme' : state.loopMode === 'all' ? 'Ponavljanje svih pjesama' : 'Ponavljanje isključeno';
    updateLoopControl();
    showPlaybackToast(loopLabel);
    syncNativePlaybackOptions();
    const song = state.currentQueue[state.currentIndex];
    if (song) updateMediaSession(song);
    saveMeta();
  };

  document.getElementById('open-full-player').onclick = () => showFullPlayer();
  document.getElementById('close-full-player').onclick = () => hideFullPlayer();
  window.addEventListener('popstate', (event) => {
    if (!restoreAppHistoryState(event.state)) activeAppHistoryState = null;
  });

  let playlistEditorId = null;
  let playlistCoverData = '';
  let playlistSongSelection = new Set();
  const playlistNameInput = document.getElementById('playlist-editor-name');
  const playlistSongSearch = document.getElementById('playlist-song-search');
  const playlistSongOptions = document.getElementById('playlist-song-options');
  const playlistCoverPreview = document.getElementById('playlist-cover-preview');
  const playlistCoverRemove = document.getElementById('playlist-cover-remove');
  const updatePlaylistCoverPreview = () => {
    playlistCoverPreview.src = playlistCoverData;
    playlistCoverPreview.hidden = !playlistCoverData;
    playlistCoverRemove.hidden = !playlistCoverData;
  };
  const renderPlaylistSongOptions = () => {
    const query = playlistSongSearch.value.trim().toLocaleLowerCase('hr');
    const visibleSongs = state.songs.filter((song) =>
      !query || `${song.title} ${song.artist} ${song.album}`.toLocaleLowerCase('hr').includes(query)
    ).sort((a, b) => a.title.localeCompare(b.title, 'hr'));
    document.getElementById('playlist-song-count').textContent =
      `${playlistSongSelection.size} od ${state.songs.length} odabrano`;
    playlistSongOptions.innerHTML = visibleSongs.length
      ? visibleSongs.map((song) => `
          <label class="playlist-song-option">
            <input type="checkbox" value="${escapeHtml(song.id)}" ${playlistSongSelection.has(song.id) ? 'checked' : ''} />
            <span><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml([song.artist, song.album !== 'Unknown' ? song.album : ''].filter(Boolean).join(' · '))}</small></span>
          </label>`).join('')
      : '<p class="playlist-song-empty">Nema pjesama koje odgovaraju pretrazi.</p>';
    playlistSongOptions.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
      checkbox.onchange = () => {
        if (checkbox.checked) playlistSongSelection.add(checkbox.value);
        else playlistSongSelection.delete(checkbox.value);
        document.getElementById('playlist-song-count').textContent =
          `${playlistSongSelection.size} od ${state.songs.length} odabrano`;
      };
    });
  };
  const openPlaylistEditor = (playlistId = null, initialSongIds = [], initialName = '', replaceModalId = null) => {
    const playlist = playlistId ? state.playlists[playlistId] : null;
    if (playlistId && !playlist) return;
    playlistEditorId = playlistId;
    playlistCoverData = typeof playlist?.cover === 'string' ? playlist.cover : '';
    playlistSongSelection = new Set(Array.isArray(playlist?.songIds) ? playlist.songIds : initialSongIds);
    document.getElementById('playlist-editor-title').textContent = playlist ? 'Uredi playlistu' : 'Nova playlista';
    playlistNameInput.setCustomValidity('');
    playlistNameInput.value = playlist?.name || initialName;
    playlistSongSearch.value = '';
    updatePlaylistCoverPreview();
    renderPlaylistSongOptions();
    if (replaceModalId) replaceTopModal(replaceModalId, 'modal-playlist-editor');
    else showModal('modal-playlist-editor');
  };
  const openImportedPlaylist = (imported, replaceModalId = null) => {
    if (!imported.songIds.length) {
      alert(`Nijedna pjesma nije pronađena u knjižnici. Nepovezane stavke: ${imported.unmatchedCount}.`);
      return;
    }
    if (imported.unmatchedCount) {
      alert(`Povezano pjesama: ${imported.songIds.length}. Nije pronađeno: ${imported.unmatchedCount}.`);
    }
    openPlaylistEditor(null, imported.songIds, imported.name, replaceModalId);
  };
  const compressPlaylistCover = (file) => new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/') && !/\.(avif|bmp|gif|heic|jpe?g|png|webp)$/i.test(file.name)) {
      reject(new Error('Odabrana datoteka nije slika.'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Slika omota ne smije biti veća od 12 MB.'));
      return;
    }
    const sourceUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(sourceUrl);
      try {
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 480;
        const context = canvas.getContext('2d');
        if (!side || !context) throw new Error('Slika se ne može obraditi.');
        context.drawImage(
          image,
          (image.naturalWidth - side) / 2,
          (image.naturalHeight - side) / 2,
          side,
          side,
          0,
          0,
          canvas.width,
          canvas.height
        );
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(sourceUrl);
      reject(new Error('Odabrana slika se ne može otvoriti.'));
    };
    image.src = sourceUrl;
  });

  const openPlModal = () => {
    const song = state.currentQueue[state.currentIndex];
    if (!song) return;
    const box = document.getElementById('modal-pl-list');
    box.innerHTML = Object.values(state.playlists).map((pl) => `<button class="secondary-btn" data-plid="${escapeHtml(pl.id)}">+ ${escapeHtml(pl.name)}</button>`).join('');
    box.querySelectorAll('[data-plid]').forEach((b) => {
      b.onclick = () => {
        const pl = state.playlists[b.dataset.plid];
        if (!pl.songIds.includes(song.id)) pl.songIds.push(song.id);
        saveMeta();
        renderList();
        hideModal('modal-playlist');
      };
    });
    showModal('modal-playlist');
  };
  document.getElementById('fp-add-to-pl').onclick = openPlModal;
  document.getElementById('close-pl-modal').onclick = () => hideModal('modal-playlist');
  document.getElementById('quick-pl-open-editor').onclick = () => {
    const song = state.currentQueue[state.currentIndex];
    playlistEditorId = null;
    playlistCoverData = '';
    playlistSongSelection = new Set(song ? [song.id] : []);
    document.getElementById('playlist-editor-title').textContent = 'Nova playlista';
    playlistNameInput.setCustomValidity('');
    playlistNameInput.value = '';
    playlistSongSearch.value = '';
    updatePlaylistCoverPreview();
    renderPlaylistSongOptions();
    replaceTopModal('modal-playlist', 'modal-playlist-editor');
  };
  document.getElementById('cancel-playlist-editor').onclick = () => hideModal('modal-playlist-editor');
  playlistNameInput.oninput = () => playlistNameInput.setCustomValidity('');
  document.getElementById('playlist-song-search').oninput = renderPlaylistSongOptions;
  document.getElementById('playlist-cover-file').onchange = async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    try {
      if (!file) return;
      playlistCoverData = await compressPlaylistCover(file);
      updatePlaylistCoverPreview();
    } catch (error) {
      console.error('Omot playliste nije se mogao učitati.', error);
      alert(`Omot playliste nije se mogao učitati: ${error.message || error}`);
    } finally {
      input.value = '';
    }
  };
  playlistCoverRemove.onclick = () => {
    playlistCoverData = '';
    updatePlaylistCoverPreview();
  };
  document.getElementById('save-playlist-editor').onclick = () => {
    const name = playlistNameInput.value.trim();
    if (!name) {
      playlistNameInput.setCustomValidity('Upiši naziv playliste.');
      playlistNameInput.reportValidity();
      return;
    }
    const id = playlistEditorId || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const existing = state.playlists[id];
    const availableSongIds = new Set(state.songs.map((song) => song.id));
    state.playlists[id] = {
      ...(existing || {}),
      id,
      name: name.slice(0, 80),
      cover: playlistCoverData,
      songIds: [...playlistSongSelection].filter((songId) => availableSongIds.has(songId)),
      profileId: existing?.profileId || 'default',
      createdAt: existing ? getPlaylistCreatedAt(existing) : Date.now()
    };
    saveMeta();
    hideModal('modal-playlist-editor');
    renderAll();
  };
  document.getElementById('quick-pl-create').onclick = () => {
    const name = document.getElementById('quick-pl-name').value.trim();
    const song = state.currentQueue[state.currentIndex];
    if (!name) return;
    const id = 'pl_' + Date.now();
    state.playlists[id] = { id, name, songIds: song ? [song.id] : [], profileId: 'default', createdAt: Date.now() };
    saveMeta();
    document.getElementById('quick-pl-name').value = '';
    hideModal('modal-playlist');
    renderList();
  };
  document.getElementById('btn-new-playlist').onclick = () => openPlaylistEditor();
  document.getElementById('btn-edit-playlist').onclick = () => openPlaylistEditor(state.selectedGroup);
  document.getElementById('btn-import-playlist').onclick = () => document.getElementById('playlist-import-input').click();
  document.getElementById('btn-delete-playlist').onclick = () => {
    const playlist = state.playlists[state.selectedGroup];
    if (!playlist || !window.confirm(`Obrisati playlistu "${playlist.name}"? Pjesme u knjižnici neće biti obrisane.`)) return;
    delete state.playlists[state.selectedGroup];
    saveMeta();
    if (history.state?.navDepth > 0) history.back();
    else {
      state.selectedGroup = null;
      clearSearch();
      renderAll();
      replaceCurrentHistoryView();
    }
  };
  document.getElementById('playlist-import-input').onchange = async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    try {
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) throw new Error('Playlista je veća od dopuštenih 5 MB.');
      const imported = parsePlaylistContent(await file.text(), file.name);
      openImportedPlaylist(imported);
    } catch (error) {
      console.error('Uvoz playliste nije uspio.', error);
      alert(`Uvoz playliste nije uspio: ${error.message || error}`);
    } finally {
      input.value = '';
    }
  };
  document.getElementById('btn-export-playlist').onclick = () => {
    const playlist = state.playlists[state.selectedGroup];
    if (!playlist) return;
    const content = createXspfPlaylist(playlist);
    const safeName = playlist.name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').slice(0, 80) || 'playlist';
    const fileName = `${safeName}.xspf`;
    if (window.SithWaveNative) {
      window.SithWaveNative.exportPlaylist(content, fileName);
      return;
    }
    const url = URL.createObjectURL(new Blob([content], { type: 'application/xspf+xml;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  document.getElementById('btn-eq').onclick = () => showModal('modal-eq');
  document.getElementById('close-eq').onclick = () => hideModal('modal-eq');
  document.getElementById('speed-slider').oninput = (e) => {
    const speed = Number(e.target.value);
    if (window.SithWaveNative) {
      window.SithWaveNative.setPlaybackRate(speed);
    } else {
      audio.playbackRate = speed;
      updateMediaPosition();
    }
    document.getElementById('speed-val').textContent = `${speed.toFixed(2)}x`;
  };
  document.querySelectorAll('.eq-slider').forEach((sl) => {
    sl.oninput = (e) => {
      if (window.SithWaveNative) {
        window.SithWaveNative.setEqualizerBand(Number(e.target.dataset.band), Number(e.target.value));
        return;
      }
      initAudioGraph();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch((error) => console.error('Equalizer nije se mogao uključiti.', error));
      }
      eqFilters[Number(e.target.dataset.band)].gain.value = Number(e.target.value);
    };
  });
  document.getElementById('reset-eq').onclick = () => {
    if (window.SithWaveNative) {
      window.SithWaveNative.setPlaybackRate(1);
      window.SithWaveNative.resetEqualizer();
    } else {
      audio.playbackRate = 1;
    }
    document.getElementById('speed-slider').value = 1;
    document.getElementById('speed-val').textContent = '1.00x';
    document.querySelectorAll('.eq-slider').forEach((sl, i) => {
      sl.value = 0;
      if (eqFilters[i]) eqFilters[i].gain.value = 0;
    });
  };

  metadataRefreshPromise = refreshStoredMetadata().catch((error) => {
    document.getElementById('library-progress').hidden = true;
    renderAll();
    console.error('Ažuriranje omota i metapodataka nije uspjelo:', error);
    alert(`Ažuriranje omota i metapodataka nije uspjelo: ${error.message || error}`);
  });
  if (window.SithWaveNative) window.SithWaveNative.requestState();
});