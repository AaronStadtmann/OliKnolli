/*
 * Wechselbarer Hintergrund für index.html und hauptseite.html.
 *
 * - Standard: assets/hintergrund-wald-hunde.jpg
 * - Eigene Bilder werden NICHT hochgeladen. Sie werden im Browser verkleinert und
 *   nur lokal gespeichert (IndexedDB für die Bilder, localStorage für die Auswahl).
 * - "Zuletzt benutzt" merkt sich bis zu drei frühere Hintergründe.
 * - Ohne JavaScript oder ohne Speicher bleibt einfach das Standardbild sichtbar.
 */
(function () {
    'use strict';

    const DEFAULT_ID = 'default';
    const DEFAULT_SRC = 'assets/hintergrund-wald-hunde.jpg';
    const STATE_KEY = 'oliknolli.background.v1';
    const DB_NAME = 'oliknolli-background';
    const STORE = 'images';
    const MAX_RECENT = 3;
    const MAX_INPUT_BYTES = 15 * 1024 * 1024;
    const MAX_EDGE = 2560;
    const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    const DEFAULT_BLUR = 6;

    const backdrop = document.querySelector('[data-app-backdrop]');
    if (!backdrop) {
        return;
    }

    const objectUrls = new Map();
    let dbPromise = null;
    let state = readState();

    /* ---------- Zustand (localStorage) ---------- */

    function readState() {
        const fallback = { current: DEFAULT_ID, recent: [], blur: DEFAULT_BLUR };
        try {
            const parsed = JSON.parse(window.localStorage.getItem(STATE_KEY) || 'null');
            if (!parsed || typeof parsed.current !== 'string' || !Array.isArray(parsed.recent)) {
                return fallback;
            }
            const blur = Number(parsed.blur);
            return {
                current: parsed.current,
                recent: parsed.recent.filter(id => typeof id === 'string').slice(0, MAX_RECENT),
                blur: Number.isFinite(blur) ? Math.min(24, Math.max(0, blur)) : DEFAULT_BLUR
            };
        } catch (error) {
            return fallback;
        }
    }

    function saveState() {
        try {
            window.localStorage.setItem(STATE_KEY, JSON.stringify(state));
            return true;
        } catch (error) {
            return false;
        }
    }

    /* ---------- Bilder (IndexedDB) ---------- */

    function openDb() {
        if (!('indexedDB' in window)) {
            return Promise.reject(new Error('IndexedDB ist nicht verfügbar.'));
        }
        if (!dbPromise) {
            dbPromise = new Promise(function (resolve, reject) {
                const request = window.indexedDB.open(DB_NAME, 1);
                request.onupgradeneeded = function () {
                    request.result.createObjectStore(STORE);
                };
                request.onsuccess = function () {
                    resolve(request.result);
                };
                request.onerror = function () {
                    reject(request.error);
                };
            }).catch(function (error) {
                dbPromise = null;
                throw error;
            });
        }
        return dbPromise;
    }

    function runStore(mode, action) {
        return openDb().then(function (db) {
            return new Promise(function (resolve, reject) {
                const transaction = db.transaction(STORE, mode);
                const request = action(transaction.objectStore(STORE));
                transaction.oncomplete = function () {
                    resolve(request ? request.result : undefined);
                };
                transaction.onerror = function () {
                    reject(transaction.error);
                };
                transaction.onabort = function () {
                    reject(transaction.error);
                };
            });
        });
    }

    function getImage(id) {
        return runStore('readonly', store => store.get(id));
    }

    function putImage(id, record) {
        return runStore('readwrite', store => store.put(record, id));
    }

    function deleteUnusedImages() {
        const keep = new Set([state.current, ...state.recent]);
        return runStore('readwrite', function (store) {
            const request = store.getAllKeys();
            request.onsuccess = function () {
                request.result.forEach(function (key) {
                    if (!keep.has(key)) {
                        store.delete(key);
                    }
                });
            };
            return request;
        }).catch(function () {
            /* Aufräumen ist optional */
        });
    }

    /* ---------- Anzeige ---------- */

    async function getImageInfo(id) {
        if (id === DEFAULT_ID) {
            return { id, src: DEFAULT_SRC, name: 'Standardbild (Wald mit Hunden)' };
        }
        if (objectUrls.has(id)) {
            return objectUrls.get(id);
        }
        const record = await getImage(id);
        if (!record || !(record.blob instanceof Blob)) {
            return null;
        }
        const info = {
            id,
            src: URL.createObjectURL(record.blob),
            name: `Eigenes Bild vom ${formatDate(record.createdAt)}`
        };
        objectUrls.set(id, info);
        return info;
    }

    function formatDate(timestamp) {
        const date = new Date(Number(timestamp) || Date.now());
        return new Intl.DateTimeFormat('de-CH', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }).format(date);
    }

    function applyBlur() {
        document.documentElement.style.setProperty('--app-backdrop-blur', `${state.blur}px`);
    }

    async function applyCurrent() {
        let info = null;
        try {
            info = await getImageInfo(state.current);
        } catch (error) {
            info = null;
        }
        if (!info) {
            state.current = DEFAULT_ID;
            info = await getImageInfo(DEFAULT_ID);
        }
        const preload = new Image();
        preload.onload = function () {
            backdrop.style.backgroundImage = `url("${info.src}")`;
            backdrop.classList.add('is-ready');
        };
        preload.onerror = function () {
            backdrop.classList.add('is-ready');
        };
        preload.src = info.src;
        return info;
    }

    applyBlur();
    applyCurrent();

    /* ---------- Dialog (nur auf hauptseite.html) ---------- */

    const dialog = document.getElementById('background-dialog');
    if (!dialog || typeof dialog.showModal !== 'function') {
        document.querySelectorAll('[data-bg-open]').forEach(function (button) {
            button.hidden = true;
        });
        return;
    }

    const fileInput = dialog.querySelector('#bg-file');
    const uploadButton = dialog.querySelector('[data-bg-upload]');
    const defaultButton = dialog.querySelector('[data-bg-default]');
    const clearButton = dialog.querySelector('[data-bg-clear]');
    const closeButton = dialog.querySelector('[data-bg-close]');
    const recentList = dialog.querySelector('[data-bg-recent]');
    const recentEmpty = dialog.querySelector('[data-bg-recent-empty]');
    const currentPreview = dialog.querySelector('[data-bg-current-preview]');
    const currentName = dialog.querySelector('[data-bg-current-name]');
    const statusText = dialog.querySelector('[data-bg-status]');
    const blurRange = dialog.querySelector('#bg-blur-range');
    const blurValue = dialog.querySelector('#bg-blur-value');
    let lastTrigger = null;

    function setStatus(message, isError) {
        statusText.textContent = message;
        statusText.classList.toggle('is-error', Boolean(isError));
    }

    async function renderDialog() {
        const current = await applyCurrent();
        currentPreview.src = current.src;
        currentName.textContent = current.name;
        defaultButton.disabled = state.current === DEFAULT_ID;
        blurRange.value = String(state.blur);
        blurValue.textContent = `${state.blur} px`;

        const items = [];
        for (const id of state.recent) {
            try {
                const info = await getImageInfo(id);
                if (info) {
                    items.push(info);
                }
            } catch (error) {
                /* fehlendes Bild überspringen */
            }
        }

        recentList.replaceChildren();
        items.forEach(function (info, index) {
            const item = document.createElement('li');
            const button = document.createElement('button');
            const image = document.createElement('img');
            const label = document.createElement('span');

            button.type = 'button';
            button.className = 'bg-recent-item';
            button.dataset.bgId = info.id;
            button.setAttribute('aria-label', `Hintergrund wiederherstellen: ${info.name}`);
            image.src = info.src;
            image.alt = '';
            image.loading = 'lazy';
            label.textContent = index === 0 ? `Zuletzt: ${info.name}` : info.name;
            button.append(image, label);
            item.append(button);
            recentList.append(item);
        });
        recentEmpty.hidden = items.length > 0;
        clearButton.hidden = items.length === 0;
    }

    async function useBackground(id, message) {
        if (id === state.current) {
            return;
        }
        state.recent = [state.current, ...state.recent.filter(entry => entry !== id && entry !== state.current)]
            .slice(0, MAX_RECENT);
        state.current = id;
        const saved = saveState();
        await deleteUnusedImages();
        await renderDialog();
        setStatus(saved ? message : `${message} Die Auswahl kann in diesem Browser nicht dauerhaft gespeichert werden.`, !saved);
    }

    function loadImage(file) {
        if (window.createImageBitmap) {
            return window.createImageBitmap(file);
        }
        return new Promise(function (resolve, reject) {
            const url = URL.createObjectURL(file);
            const image = new Image();
            image.onload = function () {
                URL.revokeObjectURL(url);
                resolve(image);
            };
            image.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('Bild konnte nicht gelesen werden.'));
            };
            image.src = url;
        });
    }

    async function shrinkImage(file) {
        const source = await loadImage(file);
        const scale = Math.min(1, MAX_EDGE / Math.max(source.width, source.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
        if (typeof source.close === 'function') {
            source.close();
        }
        return new Promise(function (resolve, reject) {
            canvas.toBlob(function (blob) {
                if (blob) {
                    resolve(blob);
                } else {
                    reject(new Error('Bild konnte nicht umgewandelt werden.'));
                }
            }, 'image/jpeg', 0.86);
        });
    }

    async function handleFile(file) {
        if (!file) {
            return;
        }
        if (!ALLOWED_TYPES.includes(file.type)) {
            setStatus('Bitte wähle ein JPG-, PNG- oder WebP-Bild.', true);
            return;
        }
        if (file.size > MAX_INPUT_BYTES) {
            setStatus('Das Bild ist grösser als 15 MB. Bitte wähle ein kleineres Bild.', true);
            return;
        }

        uploadButton.disabled = true;
        setStatus('Bild wird vorbereitet …');
        try {
            // Neu zeichnen entfernt auch Metadaten wie GPS-Angaben aus Fotos.
            const blob = await shrinkImage(file);
            const id = `img-${Date.now()}`;
            try {
                await putImage(id, { blob, createdAt: Date.now() });
            } catch (storageError) {
                objectUrls.set(id, { id, src: URL.createObjectURL(blob), name: 'Eigenes Bild (nur bis zum Neuladen)' });
                await useBackground(id, 'Hintergrund geändert.');
                setStatus('Hintergrund geändert, aber nicht gespeichert: Dieser Browser erlaubt keinen lokalen Bildspeicher. Nach dem Neuladen erscheint wieder das vorherige Bild.', true);
                return;
            }
            await useBackground(id, 'Eigenes Bild als Hintergrund gesetzt.');
        } catch (error) {
            console.error('Hintergrundbild konnte nicht verarbeitet werden:', error);
            setStatus('Das Bild konnte nicht gelesen werden. Bitte versuche ein anderes Bild.', true);
        } finally {
            uploadButton.disabled = false;
            fileInput.value = '';
        }
    }

    document.querySelectorAll('[data-bg-open]').forEach(function (button) {
        button.addEventListener('click', async function () {
            lastTrigger = button;
            setStatus('');
            await renderDialog();
            dialog.showModal();
        });
    });

    closeButton.addEventListener('click', function () {
        dialog.close();
    });
    dialog.addEventListener('click', function (event) {
        if (event.target === dialog) {
            dialog.close();
        }
    });
    dialog.addEventListener('close', function () {
        if (lastTrigger && document.contains(lastTrigger)) {
            lastTrigger.focus();
        }
    });

    uploadButton.addEventListener('click', function () {
        fileInput.click();
    });
    fileInput.addEventListener('change', function () {
        handleFile(fileInput.files[0]);
    });
    defaultButton.addEventListener('click', function () {
        useBackground(DEFAULT_ID, 'Standardbild als Hintergrund gesetzt.');
    });
    recentList.addEventListener('click', function (event) {
        const button = event.target.closest('[data-bg-id]');
        if (button) {
            useBackground(button.dataset.bgId, 'Früheren Hintergrund wiederhergestellt.');
        }
    });
    clearButton.addEventListener('click', async function () {
        state.recent = [];
        saveState();
        await deleteUnusedImages();
        objectUrls.forEach(function (info, id) {
            if (id !== state.current) {
                URL.revokeObjectURL(info.src);
                objectUrls.delete(id);
            }
        });
        await renderDialog();
        setStatus('Verlauf gelöscht. Nur der aktuelle Hintergrund bleibt gespeichert.');
    });
    blurRange.addEventListener('input', function () {
        state.blur = Number(blurRange.value);
        blurValue.textContent = `${state.blur} px`;
        applyBlur();
    });
    blurRange.addEventListener('change', saveState);
})();
