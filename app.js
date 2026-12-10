$(function () {
    'use strict';

    const ZURICH = { latitude: 47.3769, longitude: 8.5417 };
    const WINTERTHUR = { latitude: 47.4988, longitude: 8.7237 };
    const CAT_API_URL = 'https://api.thecatapi.com/v1/images/search';
    // Kraken: öffentliche Marktdaten ohne API-Key, mit eigenem CHF-Paar.
    // CoinGecko blockierte ohne Key schon nach wenigen Abfragen (HTTP 429 ohne CORS-Header).
    const KRAKEN_TICKER_URL = 'https://api.kraken.com/0/public/Ticker';
    const KRAKEN_OHLC_URL = 'https://api.kraken.com/0/public/OHLC';
    const WEATHER_API_URL = 'https://api.open-meteo.com/v1/forecast';
    const STATIONS_API_URL = 'https://data.geo.admin.ch/ch.bfe.ladestellen-elektromobilitaet/data/ch.bfe.ladestellen-elektromobilitaet.json';
    const STATIONS_STATUS_URL = 'https://data.geo.admin.ch/ch.bfe.ladestellen-elektromobilitaet/status/ch.bfe.ladestellen-elektromobilitaet.json';
    const GEOADMIN_SEARCH_URL = 'https://api3.geo.admin.ch/rest/services/ech/SearchServer';
    const SWISSTOPO_WMTS_URL = 'https://wmts.geo.admin.ch/1.0.0';
    // swisstopo bietet keine Höhendaten für MapLibre an; für die 3D-Ansicht dienen die
    // freien Terrain Tiles (AWS Open Data, Format "terrarium", ohne API-Key).
    const TERRAIN_TILES_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
    const PREFERS_REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let stationsRequest;
    let stationStatusCache = null;
    let map = null;
    let mapReady = false;
    let mapFailed = false;
    let stationMarkers = [];
    let originMarker = null;
    let searchMarker = null;
    let currentStations = [];

    function setButtonLoading($button, label) {
        const originalLabel = $button.text();
        $button.prop('disabled', true).text(label);
        return function restoreButton() {
            $button.prop('disabled', false).text(originalLabel);
        };
    }

    function setStatus(selector, message, isError) {
        $(selector).text(message).toggleClass('status-error', Boolean(isError));
    }

    function formatRequestError(error) {
        if (error && error.status === 0) {
            return 'Der Dienst hat nicht geantwortet oder die Anfrage blockiert (zum Beispiel wegen zu vieler Anfragen). Bitte versuche es in einer Minute erneut.';
        }

        const status = error && error.status ? ` (HTTP ${error.status})` : '';
        const detail = error && error.responseJSON && error.responseJSON.message;
        return detail || `Die Anfrage ist fehlgeschlagen${status}. Bitte versuche es später erneut.`;
    }

    function formatDate(dateString) {
        return new Intl.DateTimeFormat('de-CH', {
            timeZone: 'Europe/Zurich',
            weekday: 'short',
            day: 'numeric',
            month: 'numeric'
        }).format(new Date(`${dateString}T12:00:00`));
    }

    async function loadCatImage() {
        const $button = $('#load-cat');
        const restoreButton = setButtonLoading($button, 'Bild wird geladen …');
        setStatus('#cat-status', 'Ein Katzenbild wird geladen …');

        try {
            const images = await $.ajax({
                url: CAT_API_URL,
                dataType: 'json',
                timeout: 20000
            });
            const imageUrl = Array.isArray(images) && images[0] && images[0].url;

            if (!imageUrl) {
                throw new Error('Die Bild-API hat kein Katzenbild zurückgegeben.');
            }

            const $image = $('#cat-image');
            $image
                .off('load.cat error.cat')
                .attr('alt', 'Zufällig geladenes Katzenbild')
                .one('load.cat', function () {
                    $image.removeClass('d-none');
                    $('.cat-placeholder').addClass('has-image');
                    setStatus('#cat-status', 'Zufälliges Katzenbild erfolgreich geladen.');
                })
                .one('error.cat', function () {
                    $image.addClass('d-none');
                    $('.cat-placeholder').removeClass('has-image');
                    setStatus('#cat-status', 'Das Katzenbild konnte nicht angezeigt werden. Bitte lade ein neues Bild.', true);
                })
                .attr('src', imageUrl);
        } catch (error) {
            console.error('Katzenbild konnte nicht geladen werden:', error);
            setStatus('#cat-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
        }
    }

    /* ------------------------------------------------------------------
       Bitcoin: aktueller Kurs + Kursverlauf (Kraken)
       ------------------------------------------------------------------ */
    const BITCOIN_PAIRS = { CHF: 'XBTCHF', USD: 'XBTUSD' };
    const BITCOIN_RANGES = {
        '1d': { interval: 15, seconds: 86400, label: '24 Stunden' },
        '7d': { interval: 60, seconds: 7 * 86400, label: '7 Tage' },
        '30d': { interval: 240, seconds: 30 * 86400, label: '30 Tage' },
        '1y': { interval: 1440, seconds: 365 * 86400, label: '1 Jahr' }
    };
    const BITCOIN_CACHE_MS = 60000;
    const bitcoinCache = new Map();
    const bitcoinView = { currency: 'CHF', range: '7d' };
    let bitcoinChart = null;
    let bitcoinRequestId = 0;

    function formatMoney(value, currency, fractionDigits) {
        const digits = Number.isInteger(fractionDigits) ? fractionDigits : 0;
        return new Intl.NumberFormat('de-CH', {
            style: 'currency',
            currency,
            minimumFractionDigits: digits,
            maximumFractionDigits: digits
        }).format(value);
    }

    async function requestKraken(url, data) {
        const response = await $.ajax({ url, data, dataType: 'json', timeout: 20000 });
        if (!response || !response.result || (Array.isArray(response.error) && response.error.length)) {
            const detail = response && Array.isArray(response.error) ? response.error.join(', ') : 'unbekannte Antwort';
            throw new Error(`Die Kurs-API meldet einen Fehler (${detail}). Bitte versuche es später erneut.`);
        }
        return response.result;
    }

    async function cachedBitcoinRequest(key, loader) {
        const hit = bitcoinCache.get(key);
        if (hit && Date.now() - hit.time < BITCOIN_CACHE_MS) {
            return hit.value;
        }
        const value = await loader();
        bitcoinCache.set(key, { time: Date.now(), value });
        return value;
    }

    function getBitcoinTicker() {
        return cachedBitcoinRequest('ticker', async function () {
            const result = await requestKraken(KRAKEN_TICKER_URL, { pair: 'XBTCHF,XBTUSD' });
            const parse = function (entry) {
                return entry ? {
                    last: Number(entry.c && entry.c[0]),
                    high24: Number(entry.h && entry.h[1]),
                    low24: Number(entry.l && entry.l[1])
                } : null;
            };
            const ticker = { CHF: parse(result.XBTCHF), USD: parse(result.XXBTZUSD || result.XBTUSD) };
            const valid = ['CHF', 'USD'].every(function (currency) {
                const entry = ticker[currency];
                return entry && [entry.last, entry.high24, entry.low24].every(Number.isFinite);
            });
            if (!valid) {
                throw new Error('Die Kurs-API hat keine gültigen CHF- und USD-Preise geliefert.');
            }
            return ticker;
        });
    }

    async function getBitcoinHistory(currency, rangeKey) {
        const range = BITCOIN_RANGES[rangeKey];
        const points = await cachedBitcoinRequest(`ohlc-${currency}-${range.interval}`, async function () {
            const result = await requestKraken(KRAKEN_OHLC_URL, { pair: BITCOIN_PAIRS[currency], interval: range.interval });
            const key = Object.keys(result).find(name => name !== 'last');
            const rows = key ? result[key] : null;
            if (!Array.isArray(rows) || rows.length < 2) {
                throw new Error('Die Kurs-API hat keinen Kursverlauf geliefert.');
            }
            // Zeile: [Zeit (s), Eröffnung, Hoch, Tief, Schluss, ...] → [Zeit (ms), Schlusskurs]
            return rows
                .map(row => [Number(row[0]) * 1000, Number(row[4])])
                .filter(point => Number.isFinite(point[0]) && Number.isFinite(point[1]));
        });
        const since = Date.now() - range.seconds * 1000;
        return points.filter(point => point[0] >= since);
    }

    function renderBitcoinChart(points, currency, rangeKey) {
        if (!window.Highcharts) {
            throw new Error('Das Diagramm konnte nicht geladen werden, weil Highcharts nicht verfügbar ist.');
        }

        const first = points[0][1];
        const last = points[points.length - 1][1];
        const isUp = last >= first;
        const colors = isUp
            ? { line: '#4ade80', top: 'rgba(74, 222, 128, 0.32)', bottom: 'rgba(74, 222, 128, 0)' }
            : { line: '#f87171', top: 'rgba(248, 113, 113, 0.3)', bottom: 'rgba(248, 113, 113, 0)' };
        const tooltipDate = new Intl.DateTimeFormat('de-CH', {
            timeZone: 'Europe/Zurich',
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            year: rangeKey === '1y' ? 'numeric' : undefined,
            hour: rangeKey === '1y' ? undefined : '2-digit',
            minute: rangeKey === '1y' ? undefined : '2-digit'
        });
        const compact = new Intl.NumberFormat('de-CH', { notation: 'compact', maximumFractionDigits: 1 });

        const options = {
            chart: {
                type: 'area',
                backgroundColor: 'transparent',
                height: 270,
                spacing: [12, 4, 6, 4],
                style: { fontFamily: 'inherit' }
            },
            title: { text: null },
            credits: { enabled: false },
            accessibility: { enabled: false },
            legend: { enabled: false },
            time: { timezone: 'Europe/Zurich' },
            xAxis: {
                type: 'datetime',
                lineColor: 'rgba(255, 255, 255, 0.14)',
                tickColor: 'rgba(255, 255, 255, 0.14)',
                crosshair: { color: 'rgba(255, 255, 255, 0.3)', dashStyle: 'ShortDash', width: 1 },
                labels: { style: { color: '#d3cce4', fontSize: '11px' } }
            },
            yAxis: {
                title: { text: null },
                opposite: true,
                gridLineColor: 'rgba(255, 255, 255, 0.07)',
                labels: {
                    style: { color: '#d3cce4', fontSize: '11px' },
                    formatter: function () {
                        return compact.format(this.value);
                    }
                }
            },
            tooltip: {
                backgroundColor: 'rgba(18, 16, 28, 0.94)',
                borderColor: 'rgba(255, 255, 255, 0.16)',
                borderRadius: 10,
                shadow: false,
                style: { color: '#f1effa', fontSize: '12px' },
                formatter: function () {
                    return `<span style="font-size:11px;color:#d3cce4">${tooltipDate.format(this.x)}</span><br><b>${formatMoney(this.y, currency, 0)}</b>`;
                }
            },
            plotOptions: {
                area: {
                    threshold: null,
                    lineWidth: 2.25,
                    color: colors.line,
                    fillColor: {
                        linearGradient: { x1: 0, y1: 0, x2: 0, y2: 1 },
                        stops: [[0, colors.top], [1, colors.bottom]]
                    },
                    marker: {
                        enabled: false,
                        states: { hover: { enabled: true, radius: 4, fillColor: '#ffffff', lineColor: colors.line, lineWidth: 2 } }
                    },
                    states: { hover: { lineWidthPlus: 0 } },
                    animation: PREFERS_REDUCED_MOTION ? false : { duration: 500 }
                }
            },
            series: [{ name: `Bitcoin in ${currency}`, data: points }]
        };

        if (bitcoinChart) {
            bitcoinChart.destroy();
        }
        bitcoinChart = Highcharts.chart('bitcoin-chart', options);

        const change = (last - first) / first * 100;
        $('#bitcoin-chart').attr('aria-label',
            `Kursverlauf Bitcoin in ${currency}, ${BITCOIN_RANGES[rangeKey].label}: von ${formatMoney(first, currency)} auf ${formatMoney(last, currency)} (${change >= 0 ? 'plus' : 'minus'} ${Math.abs(change).toFixed(1)} Prozent).`);
    }

    function updateBitcoinStats(ticker, points, currency, rangeKey) {
        $('#bitcoin-chf').text(formatMoney(ticker.CHF.last, 'CHF'));
        $('#bitcoin-usd').text(formatMoney(ticker.USD.last, 'USD'));

        const first = points[0][1];
        const last = points[points.length - 1][1];
        const change = (last - first) / first * 100;
        $('#bitcoin-change')
            .text(`${change >= 0 ? '▲ +' : '▼ −'}${Math.abs(change).toFixed(2)} %`)
            .toggleClass('is-up', change >= 0)
            .toggleClass('is-down', change < 0);
        $('#bitcoin-change-label').text(`Veränderung · ${BITCOIN_RANGES[rangeKey].label}`);
        $('#bitcoin-high').text(formatMoney(ticker[currency].high24, currency));
        $('#bitcoin-low').text(formatMoney(ticker[currency].low24, currency));
    }

    async function loadBitcoin(options) {
        const forceRefresh = Boolean(options && options.forceRefresh);
        const requestId = ++bitcoinRequestId;
        const $button = $('#load-bitcoin');
        $button.prop('disabled', true);
        $('#bitcoin-chart').attr('aria-busy', 'true');
        setStatus('#bitcoin-status', 'Bitcoin-Kurs wird abgerufen …');

        if (forceRefresh) {
            bitcoinCache.clear();
        }

        try {
            const currency = bitcoinView.currency;
            const rangeKey = bitcoinView.range;
            const [ticker, points] = await Promise.all([
                getBitcoinTicker(),
                getBitcoinHistory(currency, rangeKey)
            ]);
            if (requestId !== bitcoinRequestId) {
                return;
            }
            if (points.length < 2) {
                throw new Error('Für diesen Zeitraum liegen zu wenige Kursdaten vor.');
            }
            renderBitcoinChart(points, currency, rangeKey);
            updateBitcoinStats(ticker, points, currency, rangeKey);
            const updated = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' }).format(new Date());
            setStatus('#bitcoin-status', `Daten von Kraken · Stand ${updated} Uhr · Diagramm zeigt den Schlusskurs je ${rangeKey === '1y' ? 'Tag' : rangeKey === '30d' ? '4 Stunden' : rangeKey === '7d' ? 'Stunde' : '15 Minuten'}.`);
        } catch (error) {
            if (requestId !== bitcoinRequestId) {
                return;
            }
            console.error('Bitcoin-Kurs konnte nicht geladen werden:', error);
            setStatus('#bitcoin-status', error.message || formatRequestError(error), true);
        } finally {
            if (requestId === bitcoinRequestId) {
                $button.prop('disabled', false);
                $('#bitcoin-chart').removeAttr('aria-busy');
            }
        }
    }

    function renderWeatherChart(daily) {
        if (!window.Highcharts) {
            throw new Error('Das Diagramm konnte nicht geladen werden, weil Highcharts nicht verfügbar ist.');
        }

        const dates = daily.time;
        const maximums = daily.temperature_2m_max;
        const minimums = daily.temperature_2m_min;
        const precipitation = daily.precipitation_sum;
        const expectedLength = 5;

        if (
            !Array.isArray(dates) || dates.length !== expectedLength ||
            !Array.isArray(maximums) || maximums.length !== expectedLength ||
            !Array.isArray(minimums) || minimums.length !== expectedLength ||
            !Array.isArray(precipitation) || precipitation.length !== expectedLength
        ) {
            throw new Error('Die Wetter-API hat keine vollständige Fünf-Tage-Vorhersage geliefert.');
        }
        if ([...maximums, ...minimums, ...precipitation].some(value => !Number.isFinite(value))) {
            throw new Error('Die Wetter-API hat ungültige Temperatur- oder Niederschlagswerte geliefert.');
        }

        const categories = dates.map(formatDate);
        const todayMaximum = maximums[0];
        const todayMinimum = minimums[0];
        const todayPrecipitation = precipitation[0];

        Highcharts.chart('weather-chart', {
            chart: {
                backgroundColor: 'transparent',
                height: 245,
                style: { fontFamily: 'inherit' },
                spacing: [12, 8, 8, 8]
            },
            title: { text: null },
            credits: { enabled: false },
            accessibility: { enabled: false },
            xAxis: {
                categories,
                lineColor: '#39334a',
                tickColor: '#39334a',
                labels: { style: { color: '#a39bb8', fontSize: '11px' } }
            },
            yAxis: [{
                title: { text: 'Temperatur (°C)', style: { color: '#c4b5fd', fontSize: '11px' } },
                labels: { format: '{value}°', style: { color: '#a39bb8' } },
                gridLineColor: 'rgba(167, 139, 250, 0.1)'
            }, {
                title: { text: 'Niederschlag (mm)', style: { color: '#67e8f9', fontSize: '11px' } },
                labels: { format: '{value} mm', style: { color: '#a39bb8' } },
                opposite: true,
                min: 0,
                gridLineWidth: 0
            }],
            tooltip: {
                shared: true,
                backgroundColor: '#201c2b',
                borderColor: '#49405f',
                style: { color: '#f1effa' }
            },
            legend: {
                itemStyle: { color: '#d8d1e8', fontWeight: '500' },
                itemHoverStyle: { color: '#ffffff' }
            },
            plotOptions: {
                series: {
                    animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                        ? false
                        : { duration: 450 }
                },
                column: { borderRadius: 4, maxPointWidth: 24 }
            },
            series: [{
                type: 'spline',
                name: 'Max. Temperatur',
                data: maximums,
                color: '#a78bfa',
                lineWidth: 3,
                marker: { enabled: true, radius: 3 }
            }, {
                type: 'spline',
                name: 'Min. Temperatur',
                data: minimums,
                color: '#c4b5fd',
                dashStyle: 'ShortDash',
                lineWidth: 2,
                marker: { enabled: true, radius: 2 }
            }, {
                type: 'column',
                name: 'Niederschlag',
                data: precipitation,
                yAxis: 1,
                color: 'rgba(103, 232, 249, 0.68)'
            }]
        });

        $('#weather-summary').text(
            `Heute: max. ${todayMaximum} °C, min. ${todayMinimum} °C · Niederschlag ${todayPrecipitation} mm`
        );
    }

    async function loadWeather() {
        const $button = $('#load-weather');
        const restoreButton = setButtonLoading($button, 'Wetter wird geladen …');
        setStatus('#weather-status', 'Wettervorhersage für Zürich wird abgerufen …');

        try {
            const response = await $.ajax({
                url: WEATHER_API_URL,
                data: {
                    latitude: ZURICH.latitude,
                    longitude: ZURICH.longitude,
                    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
                    forecast_days: 5,
                    timezone: 'Europe/Zurich'
                },
                dataType: 'json',
                timeout: 20000
            });

            if (!response || !response.daily) {
                throw new Error('Die Wetter-API hat keine Vorhersagedaten geliefert.');
            }
            renderWeatherChart(response.daily);
            setStatus('#weather-status', 'Fünf-Tage-Vorhersage für Zürich erfolgreich geladen.');
        } catch (error) {
            console.error('Wetter konnte nicht geladen werden:', error);
            setStatus('#weather-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
        }
    }

    /* ------------------------------------------------------------------
       Ladestationen: Stammdaten + Live-Status (BFE via data.geo.admin.ch)
       ------------------------------------------------------------------ */
    const PLUG_LABELS = {
        'Type 2 Outlet': 'Typ 2',
        'Type 2 Connector (Cable Attached)': 'Typ 2 (Kabel)',
        'CCS Combo 2 Plug (Cable Attached)': 'CCS',
        'CCS Combo 1 Plug (Cable Attached)': 'CCS 1',
        'CHAdeMO': 'CHAdeMO',
        'Tesla Connector': 'Tesla',
        'Type 1 Connector (Cable Attached)': 'Typ 1',
        'Type J Swiss Standard': 'Haushalt T13'
    };
    const ACCESS_LABELS = {
        'Free publicly accessible': 'öffentlich zugänglich',
        'Paying publicly accessible': 'öffentlich, z. B. mit Parkgebühr',
        'Restricted access': 'eingeschränkter Zugang',
        'Test Station': 'Teststation'
    };
    const STATUS_CACHE_MS = 60000;

    function parseStationCoordinates(record) {
        const coordinates = record.GeoCoordinates || {};
        const googleCoordinates = coordinates.Google;
        let latitude;
        let longitude;

        if (typeof googleCoordinates === 'string') {
            const values = googleCoordinates.trim().split(/[,\s]+/).map(Number);
            [latitude, longitude] = values;
        } else if (Array.isArray(googleCoordinates) && googleCoordinates.length >= 2) {
            [latitude, longitude] = googleCoordinates.map(Number);
        } else {
            latitude = Number(coordinates.Latitude || coordinates.latitude);
            longitude = Number(coordinates.Longitude || coordinates.longitude);
        }

        if (
            !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
            latitude < 45 || latitude > 48.5 || longitude < 5 || longitude > 11.5
        ) {
            return null;
        }
        return { latitude, longitude };
    }

    function pickStationName(record) {
        const names = Array.isArray(record.ChargingStationNames) ? record.ChargingStationNames : [];
        const stationName = names.find(item => item.lang === 'de') ||
            names.find(item => item.lang === 'en') ||
            names[0];
        return stationName && stationName.value ? String(stationName.value).trim() : 'Ladestation';
    }

    // Mehrere Ladepunkte am gleichen Ort (gleicher Betreiber, ca. 10 m) werden zu einer Station zusammengefasst.
    function normalizeChargingStations(dataset) {
        if (!dataset || !Array.isArray(dataset.EVSEData)) {
            throw new Error('Das Stationsverzeichnis hat ein unerwartetes Datenformat zurückgegeben.');
        }

        const locations = new Map();
        dataset.EVSEData.forEach(function (group) {
            const operator = group && group.OperatorName ? String(group.OperatorName) : '';
            const records = group && Array.isArray(group.EVSEDataRecord) ? group.EVSEDataRecord : [];

            records.forEach(function (record) {
                const coordinates = parseStationCoordinates(record);
                if (!coordinates) {
                    return;
                }
                const key = `${operator}|${coordinates.latitude.toFixed(4)},${coordinates.longitude.toFixed(4)}`;
                let station = locations.get(key);
                if (!station) {
                    const address = record.Address || {};
                    station = {
                        name: pickStationName(record),
                        operator,
                        street: address.Street || '',
                        postalCode: address.PostalCode || '',
                        city: address.City || '',
                        accessibility: ACCESS_LABELS[record.Accessibility] || '',
                        open24h: false,
                        maxPower: 0,
                        plugs: new Set(),
                        evseIds: [],
                        ...coordinates
                    };
                    locations.set(key, station);
                }

                if (record.EvseID) {
                    station.evseIds.push(String(record.EvseID));
                }
                if (record.IsOpen24Hours === true) {
                    station.open24h = true;
                }
                (Array.isArray(record.ChargingFacilities) ? record.ChargingFacilities : []).forEach(function (facility) {
                    let power = Number(facility && (facility.power ?? facility.Power));
                    if (power > 1000) {
                        power /= 1000; // manche Betreiber melden Watt statt Kilowatt
                    }
                    if (Number.isFinite(power) && power > station.maxPower && power <= 1000) {
                        station.maxPower = power;
                    }
                });
                (Array.isArray(record.Plugs) ? record.Plugs : []).forEach(function (plug) {
                    station.plugs.add(PLUG_LABELS[plug] || String(plug));
                });
            });
        });

        return Array.from(locations.values()).map(station => ({ ...station, plugs: Array.from(station.plugs) }));
    }

    async function getChargingStations() {
        if (!stationsRequest) {
            stationsRequest = $.ajax({
                url: STATIONS_API_URL,
                dataType: 'json',
                timeout: 60000
            }).then(normalizeChargingStations);
        }

        try {
            return await stationsRequest;
        } catch (error) {
            stationsRequest = null;
            throw error;
        }
    }

    async function getStationStatuses() {
        if (stationStatusCache && Date.now() - stationStatusCache.time < STATUS_CACHE_MS) {
            return stationStatusCache.promise;
        }
        const promise = $.ajax({ url: STATIONS_STATUS_URL, dataType: 'json', timeout: 60000 }).then(function (data) {
            const statusById = new Map();
            const groups = data && Array.isArray(data.EVSEStatuses) ? data.EVSEStatuses : [];
            groups.forEach(function (group) {
                (Array.isArray(group.EVSEStatusRecord) ? group.EVSEStatusRecord : []).forEach(function (record) {
                    if (record && record.EvseID) {
                        statusById.set(String(record.EvseID), String(record.EVSEStatus));
                    }
                });
            });
            return statusById;
        });
        stationStatusCache = { time: Date.now(), promise };
        try {
            return await promise;
        } catch (error) {
            stationStatusCache = null;
            throw error;
        }
    }

    function describeAvailability(station, statusById) {
        const total = station.evseIds.length;
        if (!statusById || total === 0) {
            return { level: 'unknown', text: 'Status nicht verfügbar' };
        }
        const counts = { Available: 0, Occupied: 0, Reserved: 0, OutOfService: 0, Unknown: 0 };
        station.evseIds.forEach(function (id) {
            const status = statusById.get(id);
            if (Object.prototype.hasOwnProperty.call(counts, status)) {
                counts[status] += 1;
            } else {
                counts.Unknown += 1;
            }
        });
        const pointsLabel = total === 1 ? 'Ladepunkt' : 'Ladepunkten';
        if (counts.Available > 0) {
            return { level: 'available', text: `${counts.Available} von ${total} ${pointsLabel} frei` };
        }
        if (counts.Occupied + counts.Reserved > 0) {
            return { level: 'occupied', text: total === 1 ? 'Belegt' : `Alle ${total} Ladepunkte belegt` };
        }
        if (counts.OutOfService > 0 && counts.OutOfService + counts.Unknown === total) {
            return { level: 'offline', text: 'Ausser Betrieb' };
        }
        return { level: 'unknown', text: 'Status unbekannt' };
    }

    function distanceInKilometers(origin, destination) {
        const radians = degrees => degrees * Math.PI / 180;
        const latitudeDelta = radians(destination.latitude - origin.latitude);
        const longitudeDelta = radians(destination.longitude - origin.longitude);
        const a = Math.sin(latitudeDelta / 2) ** 2 +
            Math.cos(radians(origin.latitude)) *
            Math.cos(radians(destination.latitude)) *
            Math.sin(longitudeDelta / 2) ** 2;
        return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function formatDistance(distance) {
        return new Intl.NumberFormat('de-CH', {
            maximumFractionDigits: 1,
            minimumFractionDigits: 1
        }).format(distance);
    }

    function formatAddress(station) {
        return [station.street, [station.postalCode, station.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Adresse nicht verfügbar';
    }

    function formatPower(power) {
        return power > 0 ? `${new Intl.NumberFormat('de-CH', { maximumFractionDigits: 1 }).format(power)} kW` : '';
    }

    // Luftbild-Ausschnitt (swisstopo SWISSIMAGE) rund um die Station aus WMTS-Kacheln zusammensetzen.
    function createAerialThumbnail(latitude, longitude, width, height) {
        const zoom = 17;
        const scale = 256 * 2 ** zoom;
        const sinLatitude = Math.sin(latitude * Math.PI / 180);
        const pixelX = (longitude + 180) / 360 * scale;
        const pixelY = (0.5 - Math.log((1 + sinLatitude) / (1 - sinLatitude)) / (4 * Math.PI)) * scale;
        const left = pixelX - width / 2;
        const top = pixelY - height / 2;

        const container = document.createElement('span');
        container.className = 'station-aerial';
        for (let tileX = Math.floor(left / 256); tileX <= Math.floor((left + width - 1) / 256); tileX += 1) {
            for (let tileY = Math.floor(top / 256); tileY <= Math.floor((top + height - 1) / 256); tileY += 1) {
                const tile = document.createElement('img');
                tile.src = `${SWISSTOPO_WMTS_URL}/ch.swisstopo.swissimage/default/current/3857/${zoom}/${tileX}/${tileY}.jpeg`;
                tile.alt = '';
                tile.loading = 'lazy';
                tile.decoding = 'async';
                tile.style.left = `${Math.round(tileX * 256 - left)}px`;
                tile.style.top = `${Math.round(tileY * 256 - top)}px`;
                container.append(tile);
            }
        }
        const pin = document.createElement('span');
        pin.className = 'station-aerial-pin';
        container.append(pin);
        return container;
    }

    function createChip(text, extraClass) {
        const chip = document.createElement('span');
        chip.className = `station-chip${extraClass ? ` ${extraClass}` : ''}`;
        chip.textContent = text;
        return chip;
    }

    function renderStations(stations, placeLabel, origin, statusLoaded) {
        currentStations = stations;
        const list = document.createElement('ol');
        list.className = 'station-results-list mb-0';

        stations.forEach(function (station, index) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'station-result';
            button.dataset.stationIndex = String(index);
            button.setAttribute('aria-label', `${index + 1}. ${station.name}, ${station.availability.text}, ${formatDistance(station.distance)} Kilometer entfernt. Auf der Karte zeigen.`);

            const media = createAerialThumbnail(station.latitude, station.longitude, 104, 104);
            const number = document.createElement('span');
            number.className = `station-number status-${station.availability.level}`;
            number.textContent = String(index + 1);
            media.append(number);

            const details = document.createElement('span');
            details.className = 'station-details';
            const name = document.createElement('span');
            name.className = 'station-name';
            name.textContent = station.name;
            const meta = document.createElement('span');
            meta.className = 'station-address';
            meta.textContent = `${formatAddress(station)} · ${formatDistance(station.distance)} km`;
            const operator = document.createElement('span');
            operator.className = 'station-operator';
            operator.textContent = [station.operator, station.accessibility].filter(Boolean).join(' · ');

            const chips = document.createElement('span');
            chips.className = 'station-chips';
            chips.append(createChip(station.availability.text, `status-${station.availability.level}`));
            if (station.maxPower > 0) {
                chips.append(createChip(`bis ${formatPower(station.maxPower)}`));
            }
            station.plugs.slice(0, 3).forEach(plug => chips.append(createChip(plug)));
            if (station.open24h) {
                chips.append(createChip('24 h'));
            }

            details.append(name, meta, operator, chips);
            button.append(media, details);
            const item = document.createElement('li');
            item.append(button);
            list.append(item);
        });

        const source = document.createElement('p');
        source.className = 'station-source mb-0';
        source.textContent = 'Luftbilder: © swisstopo (SWISSIMAGE). Status laut BFE, kann einige Minuten verzögert sein.';
        $('#station-results').empty().append(list, source);

        setStatus('#charging-status', statusLoaded
            ? `Die fünf nächsten Stationen bei ${placeLabel} mit Live-Status. Klicke auf eine Station, um sie auf der Karte zu öffnen.`
            : `Die fünf nächsten Stationen bei ${placeLabel}. Der Live-Status konnte nicht geladen werden.`,
        !statusLoaded);

        whenMapReady(function () {
            addStationMarkers(stations, origin);
            fitStations(stations, origin);
        });
    }

    async function searchStations(origin, placeLabel) {
        const $button = $('#load-stations');
        const restoreButton = setButtonLoading($button, 'Wird gesucht …');
        $('#station-search-form button').prop('disabled', true);
        setStatus('#charging-status', `Ladestationen bei ${placeLabel} werden gesucht …`);

        try {
            const [stations, statusById] = await Promise.all([
                getChargingStations(),
                getStationStatuses().catch(function (error) {
                    console.warn('Live-Status der Ladestationen nicht verfügbar:', error);
                    return null;
                })
            ]);
            const nearestStations = stations
                .map(station => ({
                    ...station,
                    distance: distanceInKilometers(origin, station),
                    availability: describeAvailability(station, statusById)
                }))
                .sort((first, second) => first.distance - second.distance)
                .slice(0, 5);

            if (nearestStations.length < 5) {
                throw new Error('Es konnten nicht fünf Ladestationen mit gültigen Schweizer Koordinaten gefunden werden.');
            }
            renderStations(nearestStations, placeLabel, { ...origin, label: placeLabel }, Boolean(statusById));
        } catch (error) {
            console.error('Ladestationen konnten nicht geladen werden:', error);
            setStatus('#charging-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
            $('#station-search-form button').prop('disabled', false);
        }
    }

    /* ------------------------------------------------------------------
       Orts- und Adresssuche (swisstopo SearchServer)
       ------------------------------------------------------------------ */
    function cleanSearchLabel(label) {
        return String(label || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    }

    async function findSwissLocation(searchText, origins) {
        const response = await $.ajax({
            url: GEOADMIN_SEARCH_URL,
            data: {
                searchText,
                type: 'locations',
                origins,
                limit: 1,
                sr: 4326
            },
            dataType: 'json',
            timeout: 20000
        });
        const result = response && response.results && response.results[0];
        const attributes = result && result.attrs;

        if (!attributes || !Number.isFinite(attributes.lat) || !Number.isFinite(attributes.lon)) {
            throw new Error('Der Ort wurde nicht gefunden. Bitte prüfe die Eingabe.');
        }

        return {
            latitude: attributes.lat,
            longitude: attributes.lon,
            origin: attributes.origin || '',
            label: cleanSearchLabel(attributes.label) || searchText
        };
    }

    let suggestionTimer = null;
    let suggestionRequest = null;

    function updateSearchSuggestions(query) {
        window.clearTimeout(suggestionTimer);
        if (suggestionRequest) {
            suggestionRequest.abort();
            suggestionRequest = null;
        }
        if (query.length < 2) {
            return;
        }
        suggestionTimer = window.setTimeout(function () {
            suggestionRequest = $.ajax({
                url: GEOADMIN_SEARCH_URL,
                data: { searchText: query, type: 'locations', origins: 'zipcode,gg25,gazetteer,address', limit: 6, sr: 4326 },
                dataType: 'json',
                timeout: 10000
            });
            suggestionRequest.then(function (response) {
                const datalist = document.getElementById('map-place-suggestions');
                const labels = [...new Set((response && response.results ? response.results : [])
                    .map(result => cleanSearchLabel(result.attrs && result.attrs.label))
                    .filter(Boolean))];
                datalist.replaceChildren(...labels.map(function (label) {
                    const option = document.createElement('option');
                    option.value = label;
                    return option;
                }));
            }, function () {
                /* Vorschläge sind optional */
            });
        }, 250);
    }

    /* ------------------------------------------------------------------
       Karte (MapLibre GL + swisstopo WMTS)
       ------------------------------------------------------------------ */
    const SWISSTOPO_ATTRIBUTION = '<a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener noreferrer">© swisstopo</a>';
    const MAP_BASE_LABELS = { landeskarte: 'Landeskarte', dunkel: 'Landeskarte dunkel', luftbild: 'Luftbild' };
    const MAP_OVERLAYS = ['wanderwege', 'oev'];
    const mapSettings = { view: '2d', base: 'landeskarte', overlays: new Set() };
    const MAP_LOCALE = {
        'AttributionControl.ToggleAttribution': 'Quellen anzeigen',
        'AttributionControl.MapFeedback': 'Feedback zur Karte',
        'FullscreenControl.Enter': 'Vollbild',
        'FullscreenControl.Exit': 'Vollbild beenden',
        'GeolocateControl.FindMyLocation': 'Meinen Standort finden',
        'NavigationControl.ResetBearing': 'Nach Norden ausrichten',
        'NavigationControl.ZoomIn': 'Hineinzoomen',
        'NavigationControl.ZoomOut': 'Herauszoomen',
        'ScaleControl.Feet': 'ft',
        'ScaleControl.Meters': 'm',
        'ScaleControl.Kilometers': 'km',
        'ScaleControl.Miles': 'mi',
        'ScaleControl.NauticalMiles': 'nm',
        'Popup.Close': 'Schliessen',
        'Map.Title': 'Karte',
        'Marker.Title': 'Markierung',
        'CooperativeGesturesHandler.WindowsHelpText': 'Strg + Mausrad zum Zoomen der Karte',
        'CooperativeGesturesHandler.MacHelpText': '⌘ + Mausrad zum Zoomen der Karte',
        'CooperativeGesturesHandler.MobileHelpText': 'Mit zwei Fingern die Karte bewegen'
    };

    // tileSize 128: MapLibre lädt die nächsthöhere Kachelstufe und zeigt sie halb so gross an.
    // So wirkt die Landeskarte scharf und mit normaler Schriftgrösse (wie auf map.geo.admin.ch).
    function wmtsSource(layer, format, maxzoom, attribution) {
        return {
            type: 'raster',
            tiles: [`${SWISSTOPO_WMTS_URL}/${layer}/default/current/3857/{z}/{x}/{y}.${format}`],
            tileSize: 128,
            maxzoom,
            bounds: [5.7, 45.7, 10.7, 47.95],
            attribution
        };
    }

    function createMapStyle() {
        return {
            version: 8,
            sources: {
                landeskarte: wmtsSource('ch.swisstopo.pixelkarte-farbe', 'jpeg', 18, SWISSTOPO_ATTRIBUTION),
                grau: wmtsSource('ch.swisstopo.pixelkarte-grau', 'jpeg', 18, SWISSTOPO_ATTRIBUTION),
                luftbild: wmtsSource('ch.swisstopo.swissimage', 'jpeg', 20, SWISSTOPO_ATTRIBUTION),
                wanderwege: wmtsSource('ch.swisstopo.swisstlm3d-wanderwege', 'png', 18, SWISSTOPO_ATTRIBUTION),
                oev: wmtsSource('ch.bav.haltestellen-oev', 'png', 18, 'ÖV-Haltestellen: BAV'),
                terrain: {
                    type: 'raster-dem',
                    tiles: [TERRAIN_TILES_URL],
                    encoding: 'terrarium',
                    tileSize: 256,
                    maxzoom: 14,
                    attribution: 'Höhendaten: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer">Terrain Tiles (AWS)</a>'
                }
            },
            sky: {
                'sky-color': '#2b2547',
                'horizon-color': '#8c7fc4',
                'fog-color': '#d9d4ee',
                'sky-horizon-blend': 0.6,
                'horizon-fog-blend': 0.6,
                'fog-ground-blend': 0.85,
                'atmosphere-blend': 0
            },
            layers: [
                { id: 'background', type: 'background', paint: { 'background-color': '#16141f' } },
                { id: 'base-landeskarte', type: 'raster', source: 'landeskarte' },
                {
                    id: 'base-dunkel',
                    type: 'raster',
                    source: 'grau',
                    layout: { visibility: 'none' },
                    // Graue Landeskarte invertieren: Weiss wird dunkel, Schrift hell.
                    paint: { 'raster-brightness-min': 0.86, 'raster-brightness-max': 0.1, 'raster-contrast': 0.05 }
                },
                { id: 'base-luftbild', type: 'raster', source: 'luftbild', layout: { visibility: 'none' } },
                { id: 'overlay-wanderwege', type: 'raster', source: 'wanderwege', layout: { visibility: 'none' } },
                { id: 'overlay-oev', type: 'raster', source: 'oev', layout: { visibility: 'none' } }
            ]
        };
    }

    function showMapFallback(message) {
        mapFailed = true;
        $('#map').attr('hidden', true);
        $('#map-empty-text').text(message);
        $('#map-empty').removeAttr('hidden');
        $('.map-toolbar input').prop('disabled', true);
        setStatus('#map-status', message, true);
    }

    function whenMapReady(callback) {
        if (mapReady) {
            callback();
        } else if (map && !mapFailed) {
            map.once('load', callback);
        }
    }

    function initMap() {
        if (!window.maplibregl) {
            showMapFallback('Die Kartenbibliothek MapLibre konnte nicht geladen werden. Bitte lade die Seite neu.');
            return;
        }

        try {
            map = new maplibregl.Map({
                container: 'map',
                style: createMapStyle(),
                center: [WINTERTHUR.longitude, WINTERTHUR.latitude],
                zoom: 13,
                minZoom: 7,
                maxZoom: 19,
                maxPitch: 75,
                maxBounds: [[4.2, 45.0], [12.0, 48.6]],
                cooperativeGestures: true,
                dragRotate: false,
                pitchWithRotate: false,
                attributionControl: { compact: true },
                locale: MAP_LOCALE
            });
        } catch (error) {
            console.error('Karte konnte nicht erstellt werden:', error);
            showMapFallback('Dein Browser kann diese Karte nicht darstellen (WebGL fehlt oder ist deaktiviert).');
            return;
        }

        map.touchZoomRotate.disableRotation();
        map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
        map.addControl(new maplibregl.FullscreenControl(), 'top-right');
        map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

        // Nach jeder Kamerafahrt in 3D die Höhe der Kartenmitte an das Gelände anpassen.
        map.on('moveend', syncCameraWithGround);
        map.on('load', function () {
            mapReady = true;
            applyMapLayers();
            applyMapView(false);
            setStatus('#map-status', 'Karte geladen: Landeskarte von swisstopo, zentriert auf Winterthur.');
        });
        map.on('error', function (event) {
            // Einzelne fehlende Kacheln sind normal (z. B. ausserhalb der Schweiz) und blockieren die Karte nicht.
            console.warn('Kartenhinweis:', event && event.error ? event.error.message : event);
        });
    }

    function describeMapSettings() {
        const overlayNames = { wanderwege: 'Wanderwegen', oev: 'ÖV-Haltestellen' };
        const extras = Array.from(mapSettings.overlays).map(name => overlayNames[name]);
        setStatus('#map-status', `Ansicht ${mapSettings.view === '3d' ? '3D (Gelände)' : '2D'} · ${MAP_BASE_LABELS[mapSettings.base]}${extras.length ? ` · mit ${extras.join(' und ')}` : ''}.`);
    }

    /*
     * Geländehöhe an der Kartenmitte selbst aus den Terrain Tiles lesen.
     * Grund: Springt die Karte in 3D z. B. von Winterthur nach Zermatt, rechnet MapLibre
     * zuerst mit Meereshöhe. Die Kamera landet dann im Berg, und es werden keine
     * Höhenkacheln nachgeladen (schwarzes Bild). Mit der echten Höhe bleibt sie darüber.
     */
    const TERRAIN_EXAGGERATION = 1.5;
    const terrainTileCache = new Map();
    let groundSyncId = 0;

    function loadTerrainTile(zoom, tileX, tileY) {
        const key = `${zoom}/${tileX}/${tileY}`;
        if (!terrainTileCache.has(key)) {
            terrainTileCache.set(key, new Promise(function (resolve, reject) {
                const image = new Image();
                image.crossOrigin = 'anonymous';
                image.onload = function () {
                    const canvas = document.createElement('canvas');
                    canvas.width = 256;
                    canvas.height = 256;
                    const context = canvas.getContext('2d', { willReadFrequently: true });
                    context.drawImage(image, 0, 0);
                    resolve(context.getImageData(0, 0, 256, 256).data);
                };
                image.onerror = function () {
                    terrainTileCache.delete(key);
                    reject(new Error('Höhendaten konnten nicht geladen werden.'));
                };
                image.src = TERRAIN_TILES_URL.replace('{z}', zoom).replace('{x}', tileX).replace('{y}', tileY);
            }));
        }
        return terrainTileCache.get(key);
    }

    async function getGroundElevation(lngLat) {
        const zoom = 12;
        const scale = 2 ** zoom;
        const sinLatitude = Math.sin(lngLat.lat * Math.PI / 180);
        const x = (lngLat.lng + 180) / 360 * scale;
        const y = (0.5 - Math.log((1 + sinLatitude) / (1 - sinLatitude)) / (4 * Math.PI)) * scale;
        const tileX = Math.floor(x);
        const tileY = Math.floor(y);
        const pixelX = Math.min(255, Math.floor((x - tileX) * 256));
        const pixelY = Math.min(255, Math.floor((y - tileY) * 256));
        const data = await loadTerrainTile(zoom, tileX, tileY);
        const index = (pixelY * 256 + pixelX) * 4;
        // Terrarium-Format: Höhe = (R * 256 + G + B / 256) - 32768 Meter
        return (data[index] * 256 + data[index + 1] + data[index + 2] / 256) - 32768;
    }

    async function syncCameraWithGround() {
        if (!mapReady || mapSettings.view !== '3d') {
            return;
        }
        const syncId = ++groundSyncId;
        try {
            const ground = Math.max(0, await getGroundElevation(map.getCenter())) * TERRAIN_EXAGGERATION;
            if (syncId !== groundSyncId || mapSettings.view !== '3d' || map.isMoving()) {
                return;
            }
            if (Math.abs(ground - map.getCenterElevation()) > 60) {
                map.jumpTo({ elevation: ground });
            }
        } catch (error) {
            console.warn('Geländehöhe nicht verfügbar:', error);
        }
    }

    // Kartentyp und Zusatzebenen umschalten, ohne die Kamera zu verändern.
    function applyMapLayers() {
        if (!mapReady) {
            return;
        }
        Object.keys(MAP_BASE_LABELS).forEach(function (name) {
            map.setLayoutProperty(`base-${name}`, 'visibility', name === mapSettings.base ? 'visible' : 'none');
        });
        MAP_OVERLAYS.forEach(function (name) {
            map.setLayoutProperty(`overlay-${name}`, 'visibility', mapSettings.overlays.has(name) ? 'visible' : 'none');
        });
        describeMapSettings();
    }

    // 2D/3D umschalten: Gelände, Neigung, Drehung und Bedienung.
    async function applyMapView(animate) {
        if (!mapReady) {
            return;
        }
        const is3d = mapSettings.view === '3d';
        groundSyncId += 1; // laufende Höhen-Abgleiche verwerfen
        if (is3d) {
            // Zuerst die Kamera auf die echte Geländehöhe setzen, dann neigen.
            try {
                const ground = Math.max(0, await getGroundElevation(map.getCenter())) * TERRAIN_EXAGGERATION;
                if (mapSettings.view !== '3d') {
                    return;
                }
                map.jumpTo({ elevation: ground });
            } catch (error) {
                console.warn('Geländehöhe nicht verfügbar, 3D startet auf Meereshöhe:', error);
            }
            map.setTerrain({ source: 'terrain', exaggeration: TERRAIN_EXAGGERATION });
        } else {
            map.setTerrain(null);
            map.jumpTo({ elevation: 0 });
        }
        if (is3d) {
            map.dragRotate.enable();
            map.touchZoomRotate.enableRotation();
            map.touchPitch.enable();
        } else {
            map.dragRotate.disable();
            map.touchZoomRotate.disableRotation();
            map.touchPitch.disable();
        }

        const duration = animate === false || PREFERS_REDUCED_MOTION ? 0 : 1000;
        const camera = { pitch: is3d ? 62 : 0, bearing: is3d ? -20 : 0, duration };
        if (is3d && animate !== false && map.getZoom() > 13.5) {
            camera.zoom = 13.5; // etwas herauszoomen, damit das Gelände sichtbar wird
        }
        map.easeTo(camera);
        $('.map-frame').toggleClass('is-3d', is3d);
        describeMapSettings();
    }

    // MapLibre positioniert den Marker per CSS-transform auf dem äusseren Element.
    // Darstellung und Hover-Effekte liegen deshalb auf dem inneren <span>.
    function createMarkerElement(className, text, label) {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = className;
        element.setAttribute('aria-label', label);
        const face = document.createElement('span');
        face.className = 'map-marker-face';
        face.textContent = text;
        element.append(face);
        return element;
    }

    function createStationPopup(station) {
        const box = document.createElement('div');
        box.className = 'map-popup';
        const title = document.createElement('strong');
        title.textContent = station.name;
        const address = document.createElement('p');
        address.textContent = formatAddress(station);
        const status = document.createElement('p');
        status.className = `map-popup-status status-${station.availability.level}`;
        status.textContent = station.availability.text;
        const meta = document.createElement('p');
        meta.textContent = [formatPower(station.maxPower), station.plugs.join(', '), station.operator].filter(Boolean).join(' · ');
        box.append(title, address, status, meta);
        return new maplibregl.Popup({ offset: 20, maxWidth: '280px' }).setDOMContent(box);
    }

    function clearStationMarkers() {
        stationMarkers.forEach(marker => marker.remove());
        stationMarkers = [];
        if (originMarker) {
            originMarker.remove();
            originMarker = null;
        }
    }

    function addStationMarkers(stations, origin) {
        clearStationMarkers();
        if (origin) {
            const element = createMarkerElement('map-marker map-marker-origin', '', `Suchort ${origin.label}`);
            element.tabIndex = -1;
            originMarker = new maplibregl.Marker({ element })
                .setLngLat([origin.longitude, origin.latitude])
                .addTo(map);
        }
        stations.forEach(function (station, index) {
            const element = createMarkerElement(
                `map-marker map-marker-station status-${station.availability.level}`,
                String(index + 1),
                `Station ${index + 1}: ${station.name}, ${station.availability.text}`
            );
            element.addEventListener('mouseenter', () => highlightStation(index));
            element.addEventListener('mouseleave', () => highlightStation(null));
            element.addEventListener('click', () => highlightStation(index));
            const marker = new maplibregl.Marker({ element })
                .setLngLat([station.longitude, station.latitude])
                .setPopup(createStationPopup(station))
                .addTo(map);
            stationMarkers.push(marker);
            station.mapMarker = marker;
            station.listIndex = index;
        });
    }

    function fitStations(stations, origin) {
        const bounds = new maplibregl.LngLatBounds();
        stations.forEach(station => bounds.extend([station.longitude, station.latitude]));
        if (origin) {
            bounds.extend([origin.longitude, origin.latitude]);
        }
        map.fitBounds(bounds, {
            padding: { top: 70, bottom: 50, left: 50, right: 70 },
            maxZoom: 16,
            duration: PREFERS_REDUCED_MOTION ? 0 : 1000
        });
    }

    function highlightStation(index) {
        $('#station-results .station-result').each(function () {
            $(this).toggleClass('is-active', Number(this.dataset.stationIndex) === index);
        });
        stationMarkers.forEach(function (marker, markerIndex) {
            marker.getElement().classList.toggle('is-active', markerIndex === index);
        });
    }

    function openStationOnMap(index) {
        const station = currentStations[index];
        if (!station) {
            setStatus('#charging-status', 'Diese Station ist nicht mehr verfügbar. Bitte lade die Liste erneut.', true);
            return;
        }
        highlightStation(index);
        if (mapFailed) {
            return;
        }
        whenMapReady(function () {
            stationMarkers.forEach(function (marker) {
                const popup = marker.getPopup();
                if (popup && popup.isOpen()) {
                    marker.togglePopup();
                }
            });
            map.flyTo({
                center: [station.longitude, station.latitude],
                zoom: 16,
                duration: PREFERS_REDUCED_MOTION ? 0 : 1200
            });
            if (station.mapMarker && !station.mapMarker.getPopup().isOpen()) {
                station.mapMarker.togglePopup();
            }
            setStatus('#map-status', `Karte zeigt ${station.name}.`);
        });
        if (window.matchMedia('(max-width: 1199.98px)').matches) {
            document.getElementById('karte').scrollIntoView({ behavior: PREFERS_REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' });
        }
    }

    function showMap(location, zoom, label) {
        if (mapFailed) {
            return;
        }
        whenMapReady(function () {
            map.flyTo({
                center: [location.longitude, location.latitude],
                zoom,
                duration: PREFERS_REDUCED_MOTION ? 0 : 1200
            });
            if (label) {
                setStatus('#map-status', `Karte zentriert auf ${label}.`);
            }
        });
    }

    function placeSearchMarker(location) {
        if (searchMarker) {
            searchMarker.remove();
        }
        const element = createMarkerElement('map-marker map-marker-search', '', `Suchergebnis ${location.label}`);
        element.tabIndex = -1;
        searchMarker = new maplibregl.Marker({ element, anchor: 'bottom' })
            .setLngLat([location.longitude, location.latitude])
            .addTo(map);
    }

    /* ------------------------------------------------------------------
       Ereignisse
       ------------------------------------------------------------------ */
    $('#load-cat').on('click', loadCatImage);
    $('#load-weather').on('click', loadWeather);

    $('#load-bitcoin').on('click', function () {
        loadBitcoin({ forceRefresh: true });
    });
    $('input[name="bitcoin-range"]').on('change', function () {
        bitcoinView.range = this.value;
        loadBitcoin();
    });
    $('input[name="bitcoin-currency"]').on('change', function () {
        bitcoinView.currency = this.value;
        loadBitcoin();
    });

    $('#load-stations').on('click', function () {
        searchStations(WINTERTHUR, 'Winterthur');
    });

    $('#station-search-form').on('submit', async function (event) {
        event.preventDefault();
        const postalCode = $('#station-postal-code').val().trim();

        if (!/^\d{4}$/.test(postalCode)) {
            setStatus('#charging-status', 'Bitte gib eine vierstellige Schweizer Postleitzahl ein.', true);
            return;
        }

        const $button = $('#station-search-form button');
        const restoreButton = setButtonLoading($button, 'Sucht …');
        setStatus('#charging-status', `Postleitzahl ${postalCode} wird gesucht …`);
        try {
            const location = await findSwissLocation(postalCode, 'zipcode');
            await searchStations(location, postalCode);
        } catch (error) {
            console.error('Postleitzahl konnte nicht gesucht werden:', error);
            setStatus('#charging-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
        }
    });

    $('#station-results')
        .on('click', '.station-result', function () {
            openStationOnMap(Number(this.dataset.stationIndex));
        })
        .on('mouseenter focusin', '.station-result', function () {
            highlightStation(Number(this.dataset.stationIndex));
        })
        .on('mouseleave', '.station-result', function () {
            highlightStation(null);
        });

    $('#show-map').on('click', function () {
        mapSettings.view = '2d';
        $('#map-view-2d').prop('checked', true);
        whenMapReady(function () {
            applyMapView(false);
            showMap(WINTERTHUR, 13, 'Winterthur');
        });
    });

    $('input[name="map-view"]').on('change', function () {
        mapSettings.view = this.value;
        applyMapView();
    });
    $('input[name="map-base"]').on('change', function () {
        mapSettings.base = this.value;
        applyMapLayers();
    });
    $('[data-map-overlay]').on('change', function () {
        if (this.checked) {
            mapSettings.overlays.add(this.value);
        } else {
            mapSettings.overlays.delete(this.value);
        }
        applyMapLayers();
    });

    $('#map-place').on('input', function () {
        updateSearchSuggestions(this.value.trim());
    });

    $('#map-search-form').on('submit', async function (event) {
        event.preventDefault();
        const query = $('#map-place').val().trim();
        if (!query) {
            setStatus('#map-status', 'Bitte gib einen Ort, eine Adresse oder eine Postleitzahl ein.', true);
            return;
        }

        const $button = $('#map-search-form button');
        const restoreButton = setButtonLoading($button, 'Sucht …');
        setStatus('#map-status', `Suche nach „${query}“ …`);
        try {
            const location = await findSwissLocation(query, 'zipcode,gg25,gazetteer,address');
            whenMapReady(function () {
                placeSearchMarker(location);
            });
            showMap(location, location.origin === 'address' ? 17 : 14, location.label);
        } catch (error) {
            console.error('Ort konnte nicht gesucht werden:', error);
            setStatus('#map-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
        }
    });

    initMap();
    loadBitcoin();

    $('#application-form-shell :input').prop('disabled', true);

    const today = new Date();
    const birthdateLimit = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
        .toISOString()
        .split('T')[0];
    $('#application-birthdate').attr('max', birthdateLimit);

    function updateApplicationEmailRequirement() {
        const contactMethod = $('#application-contact-method').val();
        const $emailWrap = $('#application-email-wrap');
        const $email = $('#application-email');
        const emailRequired = contactMethod === 'email';
        $email.prop('required', emailRequired);
        $emailWrap.toggle(emailRequired);
    }

    $('#application-contact-method').on('change', updateApplicationEmailRequirement);
    updateApplicationEmailRequirement();

    $('#toggle-application-form').on('click', function () {
        const $button = $(this);
        const $shell = $('#application-form-shell');
        const isOpen = $button.attr('aria-expanded') === 'true';

        $button.attr('aria-expanded', String(!isOpen));
        $shell.attr('aria-hidden', String(isOpen));
        $shell.toggleClass('is-open', !isOpen);
        $shell.find(':input').prop('disabled', isOpen);
        $button.find('.application-apply-button-label').text(isOpen ? 'Bewerben' : 'Schliessen');

        if (!isOpen) {
            window.setTimeout(function () {
                $('#application-last-name').trigger('focus');
            }, 700);
        }
    });

    if (window.location.hash === '#partner-form') {
        window.setTimeout(function () {
            $('#toggle-application-form').trigger('click');
        }, 250);
    }

    $('#application-form').on('submit', function (event) {
        event.preventDefault();
        if (this.checkValidity()) {
            const photo = document.querySelector('#application-photo').files[0];
            if (photo && !['image/jpeg', 'image/png'].includes(photo.type)) {
                setStatus('#application-status', 'Bitte lade ein JPEG- oder PNG-Bild hoch.', true);
                return;
            }
            setStatus('#application-status', 'Bewerbung ist vollständig und gültig ausgefüllt.');
        } else {
            this.reportValidity();
        }
    });

    const internshipForm = document.querySelector('#internship-application-form');
    const internshipBirthdate = document.querySelector('#internship-birthdate');
    const internshipResume = document.querySelector('#internship-resume');
    const internshipCheckButton = document.querySelector('#internship-application-check');

    if (internshipBirthdate) {
        const localToday = new Date();
        const year = localToday.getFullYear();
        const month = String(localToday.getMonth() + 1).padStart(2, '0');
        const day = String(localToday.getDate()).padStart(2, '0');
        internshipBirthdate.max = `${year}-${month}-${day}`;
    }

    if (internshipResume) {
        internshipResume.addEventListener('change', function () {
            internshipResume.setCustomValidity('');
        });
    }

    if (internshipForm && internshipResume && internshipCheckButton) {
        const MAX_RESUME_BYTES = 5 * 1024 * 1024;
        const REQUEST_TIMEOUT_MS = 15000;
        const formConfig = window.OLIKNOLLI_FORM_CONFIG || {};
        const webhookUrl = getWebhookTestUrl(formConfig.webhookTestUrl);
        const $internshipStatus = $('#internship-application-status');

        // Nur diese Felder werden geprüft und (im Testmodus) übertragen.
        const FIELD_RULES = {
            geschlecht: { allowed: ['weiblich', 'maennlich', 'divers', 'keine-angabe'] },
            name: { min: 1, max: 100 },
            vorname: { min: 1, max: 100 },
            strasse: { min: 3, max: 150 },
            plz: { pattern: /^\d{4}$/ },
            ort: { min: 2, max: 100 },
            geburtsdatum: { pattern: /^\d{4}-\d{2}-\d{2}$/ },
            email: { max: 254, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
            handy: { pattern: /^[+0-9() .-]{7,25}$/ },
            kontaktart: { allowed: ['email', 'telefon', 'sms'] },
            motivationsschreiben: { min: 30, max: 5000 },
            portfolio: { optional: true, max: 500 }
        };

        function getWebhookTestUrl(value) {
            if (typeof value !== 'string' || !value.trim()) {
                return null;
            }
            try {
                const url = new URL(value.trim());
                return url.protocol === 'https:' ? url.href : null;
            } catch (error) {
                return null;
            }
        }

        function setInternshipStatus(message, isError) {
            // .text() setzt reinen Text, Eingaben werden nie als HTML ausgegeben.
            $internshipStatus.text(message).toggleClass('is-error', Boolean(isError));
        }

        if (webhookUrl) {
            $('#internship-endpoint-text').text(
                'Testversand aktiv: Beim Absenden gehen die Textfelder an einen temporären Test-Endpunkt (webhook.site). ' +
                'Die Daten sind dort für alle mit der Webhook-URL einsehbar. Der Lebenslauf wird nicht hochgeladen, nur Dateiname, Typ und Grösse.'
            );
            $('#internship-submit-label').text('Testbewerbung senden');
        } else if (formConfig.webhookTestUrl) {
            console.error('form-config.js: webhookTestUrl ist keine gültige https-URL. Testversand bleibt deaktiviert.');
        }

        function isValidDate(value) {
            const date = new Date(`${value}T00:00:00`);
            return !Number.isNaN(date.getTime()) && value <= internshipBirthdate.max;
        }

        function collectApplication() {
            const formData = new FormData(internshipForm);
            const values = {};
            const errors = [];

            Object.keys(FIELD_RULES).forEach(function (name) {
                const rule = FIELD_RULES[name];
                const raw = formData.get(name);
                const value = typeof raw === 'string' ? raw.trim() : '';

                if (!value) {
                    if (!rule.optional) {
                        errors.push(name);
                    }
                    return;
                }
                if ((rule.min && value.length < rule.min) || (rule.max && value.length > rule.max) ||
                    (rule.pattern && !rule.pattern.test(value)) ||
                    (rule.allowed && !rule.allowed.includes(value))) {
                    errors.push(name);
                    return;
                }
                values[name] = value;
            });

            if (values.geburtsdatum && !isValidDate(values.geburtsdatum)) {
                errors.push('geburtsdatum');
            }
            if (values.portfolio) {
                try {
                    const portfolio = new URL(values.portfolio);
                    if (!['http:', 'https:'].includes(portfolio.protocol)) {
                        errors.push('portfolio');
                    }
                } catch (error) {
                    errors.push('portfolio');
                }
            }

            return { values, errors };
        }

        function validateResume() {
            const resume = internshipResume.files[0];
            const hasPdfExtension = resume && /\.pdf$/i.test(resume.name);
            const hasPdfMimeType = resume && (!resume.type || resume.type === 'application/pdf');

            if (!hasPdfExtension || !hasPdfMimeType) {
                internshipResume.setCustomValidity('Bitte wähle eine PDF-Datei aus.');
                return { error: 'Der Lebenslauf muss eine PDF-Datei sein.' };
            }
            if (resume.size > MAX_RESUME_BYTES) {
                internshipResume.setCustomValidity('Die PDF-Datei darf höchstens 5 MB gross sein.');
                return { error: 'Der Lebenslauf darf höchstens 5 MB gross sein.' };
            }
            internshipResume.setCustomValidity('');
            return { resume };
        }

        async function sendTestApplication(values, resume) {
            const payload = new FormData();
            Object.keys(values).forEach(function (name) {
                payload.append(name, values[name]);
            });
            payload.append('lebenslauf_dateiname', resume.name.slice(0, 200));
            payload.append('lebenslauf_typ', resume.type || 'application/pdf');
            payload.append('lebenslauf_groesse_bytes', String(resume.size));
            payload.append('testmodus', 'ja');
            payload.append('quelle', 'OliKnolli Schulaufgabe Formular-Test');

            const controller = new AbortController();
            const timeout = window.setTimeout(function () {
                controller.abort();
            }, REQUEST_TIMEOUT_MS);

            try {
                // Bewusst kein mode: 'no-cors': Erfolg wird nur bei lesbarer, erfolgreicher Antwort gemeldet.
                return await fetch(webhookUrl, {
                    method: 'POST',
                    body: payload,
                    signal: controller.signal,
                    credentials: 'omit',
                    referrerPolicy: 'no-referrer'
                });
            } finally {
                window.clearTimeout(timeout);
            }
        }

        async function handleInternshipSubmit(event) {
            event.preventDefault();
            internshipForm.classList.add('was-validated');

            const resumeCheck = validateResume();
            if (!internshipForm.checkValidity()) {
                internshipForm.reportValidity();
                setInternshipStatus('Bitte prüfe die markierten Felder.', true);
                return;
            }
            if (resumeCheck.error) {
                internshipResume.reportValidity();
                setInternshipStatus(resumeCheck.error, true);
                return;
            }

            const application = collectApplication();
            if (application.errors.length) {
                const labels = application.errors.map(function (name) {
                    const field = internshipForm.elements.namedItem(name);
                    return field && field.labels && field.labels[0] ? field.labels[0].textContent.trim() : name;
                });
                setInternshipStatus(`Bitte prüfe diese Felder: ${labels.join(', ')}.`, true);
                return;
            }

            if (!webhookUrl) {
                setInternshipStatus('Die Angaben sind gültig. Es wurden keine Daten übertragen, weil kein Test-Endpunkt eingerichtet ist.');
                return;
            }

            const $submitLabel = $('#internship-submit-label');
            const originalSubmitLabel = $submitLabel.text();
            internshipCheckButton.disabled = true;
            $submitLabel.text('Wird gesendet …');
            const restoreButton = function () {
                internshipCheckButton.disabled = false;
                $submitLabel.text(originalSubmitLabel);
            };
            setInternshipStatus('Testbewerbung wird gesendet …');
            try {
                const response = await sendTestApplication(application.values, resumeCheck.resume);
                if (!response.ok) {
                    setInternshipStatus(`Der Test-Endpunkt hat die Anfrage abgelehnt (HTTP ${response.status}). Es wurde nichts bestätigt.`, true);
                    return;
                }
                setInternshipStatus(`Testbewerbung erfolgreich übermittelt (HTTP ${response.status}). Prüfe den Eingang auf webhook.site.`);
            } catch (error) {
                console.error('Testversand fehlgeschlagen:', error);
                if (error && error.name === 'AbortError') {
                    setInternshipStatus('Der Test-Endpunkt hat nicht rechtzeitig geantwortet. Bitte später erneut versuchen.', true);
                } else {
                    setInternshipStatus(
                        'Senden fehlgeschlagen: Netzwerkfehler oder der Dienst erlaubt die Browser-Anfrage nicht (CORS). ' +
                        'Bei webhook.site müssen dafür CORS-Header aktiviert sein. Ob Daten angekommen sind, ist nicht bestätigt.',
                        true
                    );
                }
            } finally {
                restoreButton();
            }
        }

        internshipForm.addEventListener('submit', handleInternshipSubmit);
    }
});
