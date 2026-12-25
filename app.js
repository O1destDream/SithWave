const DEFAULT_ARTWORK = './Izgled.png';
const PLAYER_ICONS = {
  play: '<path fill="currentColor" stroke="none" d="m8 5 12 7-12 7z"/>',
  pause: '<path fill="currentColor" stroke="none" d="M7 5h4v14H7zM15 5h4v14h-4z"/>',
  heart: '<path d="M20.8 4.6a5.4 5.4 0 0 0-7.6 0L12 5.8l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6l1.2 1.2L12 21l7.6-7.6 1.2-1.2a5.4 5.4 0 0 0 0-7.6Z"/>',
  heartFilled: '<path fill="currentColor" stroke="none" d="M20.8 4.6a5.4 5.4 0 0 0-7.6 0L12 5.8l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6l1.2 1.2L12 21l7.6-7.6 1.2-1.2a5.4 5.4 0 0 0 0-7.6Z"/>'
};
document.getElementById('mobile-options-toggle').onclick = (e) => {
  const toolbar = document.querySelector('.toolbar');
  const expanded = toolbar.classList.toggle('filters-open');
  e.currentTarget.setAttribute('aria-expanded', String(expanded));
};

function playerIcon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PLAYER_ICONS[name]}</svg>`;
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
  viewMode: 0,
  currentQueue: [],
  currentIndex: -1,
  history: [],
  shuffle: true,
  loopMode: 'all',
  waveformPeaks: []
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
    tx.oncomplete = () => {
      if (rFav.result) state.favorites = new Set(rFav.result);
      if (rRec.result) state.recent = rRec.result;
      if (rPl.result) state.playlists = rPl.result;
      if (rProf.result) state.profiles = rProf.result;
      if (rAct.result) state.activeGlobalProfile = rAct.result;
      if (typeof rShuffle.result === 'boolean') state.shuffle = rShuffle.result;
      if (rLoop.result) state.loopMode = rLoop.result;
      if (Number.isInteger(rView.result)) state.viewMode = rView.result;
      if (rSort.result) state.sortBy = rSort.result;
      if (typeof rSortAsc.result === 'boolean') state.sortAsc = rSortAsc.result;
      resolve();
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

// ===== UČITAVANJE GLAZBE S MOBITELA =====
async function handleFilesSelected(fileList) {
  await metadataRefreshPromise;
  const audioFiles = Array.from(fileList).map((item) => item instanceof File
    ? { file: item, path: item.webkitRelativePath || item.name }
    : item
  ).filter(({ file }) => file.type.startsWith('audio/') || /\.(mp3|flac|m4a|wav|ogg|aac)$/i.test(file.name));
  if (!audioFiles.length) {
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
  const addButton = document.getElementById('btn-add-folder');
  const buttonLabel = addButton.querySelector('span');
  let addedCount = 0;
  let refreshedCount = 0;
  let processedCount = 0;

  addButton.disabled = true;
  addButton.classList.add('is-loading');
  buttonLabel.textContent = 'Uvoz u tijeku';
  progress.max = audioFiles.length;
  progress.value = 0;
  progress.hidden = false;

  try {
    for (let start = 0; start < audioFiles.length; start += batchSize) {
      const batch = [];
      const batchFiles = audioFiles.slice(start, start + batchSize);

      for (const entry of batchFiles) {
        const { file, path } = entry;
        const legacyId = `${file.name}_${file.size}`;
        const id = `${path}_${file.size}_${file.lastModified || 0}`;
        const existingSong = existingById.get(id) || existingByLegacyId.get(legacyId);
        if (existingSong) {
          if (existingSong.metadataVersion < METADATA_VERSION) {
            updateSongMetadata(existingSong, await parseAudioMetadata(file));
            batch.push(existingSong);
            refreshedCount++;
          }
          continue;
        }

        const meta = await parseAudioMetadata(file);
        const song = { id, file, addedAt: addedTime++, playCount: 0, metadataVersion: METADATA_VERSION, ...meta };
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
    if (!addedCount && !refreshedCount) alert('Sve pjesme iz odabrane mape već su u knjižnici.');
  } finally {
    progress.hidden = true;
    addButton.disabled = false;
    addButton.classList.remove('is-loading');
    buttonLabel.textContent = 'Dodaj glazbu';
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
    document.getElementById('context-subtitle').textContent = 'Pretražujem mapu...';
    const files = await collectDirectoryAudioFiles(directoryHandle);
    await handleFilesSelected(files);
  } catch (error) {
    if (error.name === 'AbortError') return;
    renderAll();
    console.error('Učitavanje glazbene mape nije uspjelo:', error);
    alert(`Učitavanje glazbe nije uspjelo: ${error.message || error}`);
  }
}

// ===== AUDIO ENGINE, EQUALIZER I BRZINA =====
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'auto';
let audioCtx, sourceNode, eqFilters = [];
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
  if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume();

  const song = state.currentQueue[index];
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
  renderList();
  if (playCountSaveError) document.getElementById('context-subtitle').textContent = 'Broj slušanja nije spremljen';
}

function playNext(auto = false) {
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
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
  updateMediaPosition();
}

// ===== ANDROID OBAVIJESTI I ZAKLJUČANI EKRAN =====
function updateMediaSession(song) {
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
  fpSel.innerHTML = optionsHtml;
  ctxSel.innerHTML = optionsHtml;

  const activeId = getActiveProfileId();
  fpSel.value = activeId;
  ctxSel.value = activeId;

  const starsBox = document.getElementById('stars-container');
  starsBox.classList.toggle('hidden', activeId === 'off');
  updateStarHighlights();
}

function updateStarHighlights() {
  const song = state.currentQueue[state.currentIndex];
  const val = song ? getSongRating(song.id) : 3;
  document.querySelectorAll('.star-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.val) === val);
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
  if (pushHistory) history.pushState({ sithWaveView: 'player' }, '', location.href);
}

function hideFullPlayer(fromHistory = false) {
  const player = document.getElementById('full-player');
  if (player.classList.contains('hidden')) return;
  player.classList.add('hidden');
  if (!fromHistory && history.state?.sithWaveView === 'player') history.back();
}

function showAllSongs() {
  state.tab = 'all';
  state.selectedGroup = null;
  state.search = '';
  document.getElementById('search-input').value = '';
  document.getElementById('clear-search').hidden = true;
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === 'all');
  });
  renderAll();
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
    list.sort((a, b) => {
      let res = 0;
      if (state.sortBy === 'rating') res = getSongRating(a.id) - getSongRating(b.id);
      else if (state.sortBy === 'added') res = a.addedAt - b.addedAt;
      else if (state.sortBy === 'plays') res = (a.playCount || 0) - (b.playCount || 0);
      else res = String(a[state.sortBy] || '').localeCompare(String(b[state.sortBy] || ''), 'hr');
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

function renderList() {
  const container = document.getElementById('list-container');
  const backBtn = document.getElementById('back-group-btn');
  const newPlBtn = document.getElementById('btn-new-playlist');
  const titleEl = document.getElementById('context-title');
  const subEl = document.getElementById('context-subtitle');

  const isGroupRoot = ['playlists', 'artists', 'albums', 'genres'].includes(state.tab) && !state.selectedGroup;
  backBtn.classList.toggle('hidden', !state.selectedGroup);
  newPlBtn.classList.toggle('hidden', state.tab !== 'playlists' || !!state.selectedGroup);

  if (isGroupRoot) {
    container.className = 'list-view-cards';
    if (state.tab === 'playlists') {
      const pls = Object.values(state.playlists);
      titleEl.textContent = 'Moje playliste';
      subEl.textContent = `${pls.length} lista`;
      container.innerHTML = pls.length
        ? pls.map((pl) => ` <div class="song-item" data-group="${escapeHtml(pl.id)}"> <img src="${DEFAULT_ARTWORK}" alt="" /> <div class="song-meta"> <div class="song-title">${escapeHtml(pl.name)}</div> <div class="song-sub">${pl.songIds.length} pjesama</div> </div> </div>`).join('')
        : '';
    } else {
      const key = state.tab === 'artists' ? 'artist' : state.tab === 'albums' ? 'album' : 'genre';
      const groups = new Map();
      state.songs.forEach((s) => {
        const name = s[key] || (key === 'genre' ? 'Bez žanra' : 'Unknown');
        groups.set(name, (groups.get(name) || 0) + 1);
      });
      titleEl.textContent = state.tab === 'artists' ? 'Izvođači' : state.tab === 'albums' ? 'Albumi' : 'Žanrovi';
      subEl.textContent = `${groups.size} stavki`;
      container.innerHTML = Array.from(groups.entries()).map(([name, count]) => ` <div class="song-item" data-group="${escapeHtml(name)}"> <img src="${DEFAULT_ARTWORK}" alt="" /> <div class="song-meta"> <div class="song-title">${escapeHtml(name)}</div> <div class="song-sub">${count} pjesama</div> </div> </div>`).join('');
    }
    if (!container.innerHTML) {
      renderEmptyState(container, state.songs.length ? 'Ovdje još nema sadržaja' : 'Dodaj svoju glazbu', state.songs.length ? 'Kad napraviš playlistu, pojavit će se ovdje.' : 'Odaberi mapu s glazbom. Pjesme će ostati spremljene i za offline slušanje.', !state.songs.length);
    }
    container.querySelectorAll('[data-group]').forEach((el) => {
      el.onclick = () => { state.selectedGroup = el.dataset.group; renderAll(); };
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
  subEl.textContent = `${songs.length} pjesama`;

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

  container.innerHTML = songs.map((s, idx) => {
    const details = [s.artist, s.album !== 'Unknown' ? s.album : '', s.genre, s.year].filter(Boolean);
    const playCount = s.playCount || 0;
    const badge = state.tab === 'most-played'
      ? `<span class="song-badge">${playCount} ${playCount === 1 ? 'slušanje' : 'slušanja'}</span>`
      : profId !== 'off' ? `<span class="song-badge">${getSongRating(s.id)} ★</span>` : '';
    return `<div class="song-item ${activeSong?.id === s.id ? 'playing' : ''}" data-idx="${idx}"> <img src="${escapeHtml(s.cover)}" alt="" loading="lazy" /> <div class="song-meta"> <div class="song-title">${escapeHtml(s.title)}</div> <div class="song-sub">${details.map(escapeHtml).join(' · ')}</div> </div> ${badge} </div>`;
  }).join('');

  container.querySelectorAll('[data-idx]').forEach((el) => {
    el.onclick = () => {
      state.currentQueue = songs;
      state.history = [];
      playSongAt(Number(el.dataset.idx), false);
    };
  });
}
function renderAll() {
  populateProfileSelectors();
  renderList();
}

function formatTime(sec) {
  if (!isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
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

// ===== POVEZIVANJE DOGAĐAJA (EVENTS) =====
window.addEventListener('DOMContentLoaded', async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
  await openDB();
  await loadMeta();
  await loadSongFiles();
  document.getElementById('sort-select').value = state.sortBy;
  document.getElementById('sort-dir-btn').textContent = state.sortAsc ? '↑' : '↓';
  document.getElementById('fp-shuffle').classList.toggle('active', state.shuffle);
  const loopBtn = document.getElementById('fp-loop');
  document.getElementById('loop-one-badge').hidden = state.loopMode !== 'one';
  loopBtn.classList.toggle('active', state.loopMode !== 'off');
  document.getElementById('mini-play').innerHTML = playerIcon('play');
  document.getElementById('fp-play').innerHTML = playerIcon('play');
  renderAll();

  document.getElementById('btn-add-folder').onclick = selectMusicFolder;
  const handleFileInputChange = async (e) => {
    try {
      await handleFilesSelected(e.target.files);
    } catch (error) {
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
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      state.tab = tab.dataset.tab;
      state.selectedGroup = null;
      if (state.tab === 'most-played') {
        state.sortBy = 'plays';
        state.sortAsc = false;
        document.getElementById('sort-select').value = 'plays';
        document.getElementById('sort-dir-btn').textContent = '↓';
        saveMeta();
      }
      renderAll();
    };
  });

  document.getElementById('back-group-btn').onclick = () => {
    state.selectedGroup = null;
    renderAll();
  };

  const searchIn = document.getElementById('search-input');
  searchIn.oninput = () => {
    state.search = searchIn.value;
    document.getElementById('clear-search').hidden = !state.search;
    renderList();
  };
  document.getElementById('clear-search').onclick = () => {
    searchIn.value = '';
    state.search = '';
    document.getElementById('clear-search').hidden = true;
    renderList();
  };
  document.getElementById('sort-select').onchange = (e) => { state.sortBy = e.target.value; saveMeta(); renderList(); };
  document.getElementById('sort-dir-btn').onclick = (e) => {
    state.sortAsc = !state.sortAsc;
    e.target.textContent = state.sortAsc ? '↑' : '↓';
    saveMeta();
    renderList();
  };
  document.getElementById('view-mode-btn').onclick = () => {
    state.viewMode = (state.viewMode + 1) % 3;
    saveMeta();
    renderList();
  };

  document.getElementById('btn-play-context').onclick = () => {
    const songs = getFilteredSongs();
    if (!songs.length) return;
    state.currentQueue = songs;
    state.history = [];
    const startIdx = state.shuffle ? pickNextWeightedIndex() : 0;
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

  document.getElementById('btn-create-profile').onclick = () => document.getElementById('modal-profile').classList.remove('hidden');
  document.getElementById('cancel-profile').onclick = () => document.getElementById('modal-profile').classList.add('hidden');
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
    document.getElementById('modal-profile').classList.add('hidden');
  };

  const togglePlay = () => (audio.paused ? audio.play() : audio.pause());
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
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    updateMediaPosition();
  };
  audio.onpause = () => {
    document.getElementById('mini-play').innerHTML = playerIcon('play');
    document.getElementById('fp-play').innerHTML = playerIcon('play');
    document.getElementById('mini-play').setAttribute('aria-label', 'Pusti');
    document.getElementById('fp-play').setAttribute('aria-label', 'Pusti');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = stopRequested ? 'none' : 'paused';
    updateMediaPosition();
  };
  audio.onended = () => {
    playNext(true);
    if ('mediaSession' in navigator && audio.ended) navigator.mediaSession.playbackState = 'paused';
    updateMediaPosition();
  };

  audio.ontimeupdate = () => {
    const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
    document.getElementById('mini-progress-bar').style.width = `${ratio * 100}%`;
    document.getElementById('time-current').textContent = formatTime(audio.currentTime);
    document.getElementById('time-total').textContent = formatTime(audio.duration);
    drawWaveform(ratio);
    updateMediaPosition();
  };
  audio.ondurationchange = updateMediaPosition;
  audio.onerror = () => {
    document.getElementById('mini-play').innerHTML = playerIcon('play');
    document.getElementById('fp-play').innerHTML = playerIcon('play');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  };

  document.getElementById('waveform-canvas').onclick = (e) => {
    if (!audio.duration) return;
    const rect = e.target.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    audio.currentTime = ratio * audio.duration;
  };

  const toggleFav = () => {
    const song = state.currentQueue[state.currentIndex];
    if (!song) return;
    if (state.favorites.has(song.id)) state.favorites.delete(song.id);
    else state.favorites.add(song.id);
    saveMeta();
    updatePlayerUI(song);
    renderList();
  };
  document.getElementById('mini-fav').onclick = toggleFav;
  document.getElementById('fp-fav').onclick = toggleFav;

  document.getElementById('fp-shuffle').onclick = (e) => {
    state.shuffle = !state.shuffle;
    e.currentTarget.classList.toggle('active', state.shuffle);
    saveMeta();
  };
  document.getElementById('fp-loop').onclick = (e) => {
    const modes = ['all', 'one', 'off'];
    state.loopMode = modes[(modes.indexOf(state.loopMode) + 1) % 3];
    document.getElementById('loop-one-badge').hidden = state.loopMode !== 'one';
    e.currentTarget.classList.toggle('active', state.loopMode !== 'off');
    const loopLabel = state.loopMode === 'one' ? 'Ponavljanje trenutne pjesme' : state.loopMode === 'all' ? 'Ponavljanje svih pjesama' : 'Ponavljanje isključeno';
    e.currentTarget.title = loopLabel;
    e.currentTarget.setAttribute('aria-label', loopLabel);
    saveMeta();
  };

  document.getElementById('open-full-player').onclick = () => showFullPlayer();
  document.getElementById('close-full-player').onclick = () => hideFullPlayer();
  window.addEventListener('popstate', (event) => {
    const player = document.getElementById('full-player');
    if (event.state?.sithWaveView === 'player') {
      showFullPlayer(false);
    } else if (!player.classList.contains('hidden')) {
      hideFullPlayer(true);
      showAllSongs();
    }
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
        document.getElementById('modal-playlist').classList.add('hidden');
      };
    });
    document.getElementById('modal-playlist').classList.remove('hidden');
  };
  document.getElementById('fp-add-to-pl').onclick = openPlModal;
  document.getElementById('close-pl-modal').onclick = () => document.getElementById('modal-playlist').classList.add('hidden');
  document.getElementById('quick-pl-create').onclick = () => {
    const name = document.getElementById('quick-pl-name').value.trim();
    const song = state.currentQueue[state.currentIndex];
    if (!name) return;
    const id = 'pl_' + Date.now();
    state.playlists[id] = { id, name, songIds: song ? [song.id] : [], profileId: 'default' };
    saveMeta();
    document.getElementById('quick-pl-name').value = '';
    document.getElementById('modal-playlist').classList.add('hidden');
    renderList();
  };
  document.getElementById('btn-new-playlist').onclick = () => {
    const name = prompt('Naziv nove playliste:');
    if (!name) return;
    const id = 'pl_' + Date.now();
    state.playlists[id] = { id, name: name.trim(), songIds: [], profileId: 'default' };
    saveMeta();
    renderList();
  };

  document.getElementById('btn-eq').onclick = () => document.getElementById('modal-eq').classList.remove('hidden');
  document.getElementById('close-eq').onclick = () => document.getElementById('modal-eq').classList.add('hidden');
  document.getElementById('speed-slider').oninput = (e) => {
    audio.playbackRate = Number(e.target.value);
    document.getElementById('speed-val').textContent = `${audio.playbackRate.toFixed(2)}x`;
    updateMediaPosition();
  };
  document.querySelectorAll('.eq-slider').forEach((sl) => {
    sl.oninput = (e) => {
      initAudioGraph();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch((error) => console.error('Equalizer nije se mogao uključiti.', error));
      }
      eqFilters[Number(e.target.dataset.band)].gain.value = Number(e.target.value);
    };
  });
  document.getElementById('reset-eq').onclick = () => {
    audio.playbackRate = 1;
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
});