$(function () {
    'use strict';

    const WINTERTHUR = { latitude: 47.4988, longitude: 8.7237 };
    const CAT_API_URL = 'https://api.thecatapi.com/v1/images/search';
    // Kraken: öffentliche Marktdaten ohne API-Key, mit eigenem CHF-Paar.
    // CoinGecko blockierte ohne Key schon nach wenigen Abfragen (HTTP 429 ohne CORS-Header).
    const KRAKEN_TICKER_URL = 'https://api.kraken.com/0/public/Ticker';
    const KRAKEN_OHLC_URL = 'https://api.kraken.com/0/public/OHLC';
    const WEATHER_API_URL = 'https://api.open-meteo.com/v1/forecast';
    const AIR_QUALITY_API_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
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

    /* ------------------------------------------------------------------
       Wetter (Open-Meteo: Vorhersage + Luftqualität, Mondphase berechnet)
       ------------------------------------------------------------------ */
    const WEATHER_CACHE_MS = 10 * 60 * 1000;
    const WEATHER_TIMEZONE = 'Europe/Zurich';
    const weatherCities = [
        { name: 'Zürich', latitude: 47.3769, longitude: 8.5417 },
        { name: 'Winterthur', latitude: 47.4988, longitude: 8.7237 },
        { name: 'Bern', latitude: 46.948, longitude: 7.4474 },
        { name: 'Basel', latitude: 47.5596, longitude: 7.5886 },
        { name: 'Genf', latitude: 46.2044, longitude: 6.1432 },
        { name: 'Lugano', latitude: 46.0037, longitude: 8.9511 },
        { name: 'St. Moritz', latitude: 46.4983, longitude: 9.8389 }
    ];
    const MAX_SEARCHED_CITIES = 3;
    const weatherDetailCache = new Map();
    let weatherOverview = new Map();
    let selectedWeatherCity = weatherCities[0];
    let weatherRequestId = 0;
    let selectedWeatherDay = 0;
    let currentWeatherForecast = null;
    const WEATHER_FORECAST_DAYS = 14;

    // WMO-Wettercodes → deutscher Text, Symbol und Himmelsfarbe
    function describeWeather(code, isDay) {
        const day = isDay !== 0;
        const table = [
            [[0], day ? 'Sonnig' : 'Klar', day ? 'sun' : 'moon', 'clear'],
            [[1], day ? 'Überwiegend sonnig' : 'Überwiegend klar', day ? 'partly-day' : 'partly-night', 'clear'],
            [[2], 'Teilweise bewölkt', day ? 'partly-day' : 'partly-night', 'cloudy'],
            [[3], 'Bedeckt', 'cloud', 'cloudy'],
            [[45, 48], 'Nebel', 'fog', 'cloudy'],
            [[51, 53, 55], 'Nieselregen', 'drizzle', 'rain'],
            [[56, 57], 'Gefrierender Nieselregen', 'drizzle', 'rain'],
            [[61], 'Leichter Regen', 'rain', 'rain'],
            [[63], 'Regen', 'rain', 'rain'],
            [[65], 'Starker Regen', 'rain', 'rain'],
            [[66, 67], 'Gefrierender Regen', 'rain', 'rain'],
            [[71], 'Leichter Schneefall', 'snow', 'snow'],
            [[73], 'Schneefall', 'snow', 'snow'],
            [[75], 'Starker Schneefall', 'snow', 'snow'],
            [[77], 'Schneegriesel', 'snow', 'snow'],
            [[80, 81], 'Regenschauer', 'rain', 'rain'],
            [[82], 'Heftige Regenschauer', 'rain', 'rain'],
            [[85, 86], 'Schneeschauer', 'snow', 'snow'],
            [[95], 'Gewitter', 'storm', 'storm'],
            [[96, 99], 'Gewitter mit Hagel', 'storm', 'storm']
        ];
        const match = table.find(entry => entry[0].includes(Number(code)));
        const [, text, icon, sky] = match || [[], 'Unbekannt', 'cloud', 'cloudy'];
        const skyName = !day && (sky === 'clear' || sky === 'cloudy') ? 'night' : `${sky}${sky === 'clear' || sky === 'cloudy' ? '-day' : ''}`;
        return { text, icon, sky: skyName };
    }

    function formatTemperature(value) {
        const rounded = Math.round(Number(value));
        if (!Number.isFinite(rounded)) {
            return '–';
        }
        return `${rounded === 0 ? 0 : rounded}°`.replace('-', '−');
    }

    function timeFromIso(isoString) {
        return typeof isoString === 'string' ? isoString.slice(11, 16) : '–';
    }

    // Kleine SVG-Symbole ohne innerHTML aufbauen
    const SVG_NS = 'http://www.w3.org/2000/svg';
    function svgElement(tag, attributes) {
        const element = document.createElementNS(SVG_NS, tag);
        Object.entries(attributes || {}).forEach(([name, value]) => element.setAttribute(name, String(value)));
        return element;
    }

    function createWeatherIcon(kind, size) {
        const svg = svgElement('svg', { viewBox: '0 0 32 32', width: size || 28, height: size || 28, class: 'weather-symbol', 'aria-hidden': 'true', focusable: 'false' });
        const sun = (cx, cy, r) => {
            const group = svgElement('g', { stroke: '#ffd34d', 'stroke-width': 2, 'stroke-linecap': 'round' });
            for (let i = 0; i < 8; i += 1) {
                const angle = i * Math.PI / 4;
                group.append(svgElement('line', {
                    x1: cx + Math.cos(angle) * (r + 2.5), y1: cy + Math.sin(angle) * (r + 2.5),
                    x2: cx + Math.cos(angle) * (r + 5), y2: cy + Math.sin(angle) * (r + 5)
                }));
            }
            group.append(svgElement('circle', { cx, cy, r, fill: '#ffd34d', stroke: 'none' }));
            return group;
        };
        const moon = (transform) => svgElement('path', { d: 'M19 5.5a10.5 10.5 0 1 0 7.5 17.7A8.6 8.6 0 0 1 19 5.5Z', fill: '#e8ecf7', transform: transform || '' });
        const cloud = (fill, transform) => svgElement('path', { d: 'M10 25h13.5a5.5 5.5 0 0 0 .6-10.97A7.5 7.5 0 0 0 9.6 15.2 5 5 0 0 0 10 25Z', fill, transform: transform || '' });
        const drops = (color, length) => {
            const group = svgElement('g', { stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round' });
            [11, 16, 21].forEach(x => group.append(svgElement('line', { x1: x, y1: 24, x2: x - 1.5, y2: 24 + length })));
            return group;
        };

        switch (kind) {
        case 'sun':
            svg.append(sun(16, 16, 6));
            break;
        case 'moon':
            svg.append(moon());
            break;
        case 'partly-day':
            svg.append(sun(12, 11, 4.5), cloud('#f4f7fb', 'translate(2 2)'));
            break;
        case 'partly-night':
            svg.append(moon('translate(-4 -3) scale(0.8)'), cloud('#e3e8f0', 'translate(2 2)'));
            break;
        case 'fog': {
            const group = svgElement('g', { stroke: '#e6ebf2', 'stroke-width': 2.4, 'stroke-linecap': 'round' });
            [[6, 12, 26], [4, 17, 24], [8, 22, 28]].forEach(([x1, y, x2]) => group.append(svgElement('line', { x1, y1: y, x2, y2: y })));
            svg.append(group);
            break;
        }
        case 'drizzle':
            svg.append(cloud('#f4f7fb', 'translate(0 -5)'), drops('#7cc4ff', 3));
            break;
        case 'rain':
            svg.append(cloud('#e3e8f0', 'translate(0 -5)'), drops('#4fa8ff', 5.5));
            break;
        case 'snow': {
            svg.append(cloud('#f4f7fb', 'translate(0 -5)'));
            [[11, 26], [16, 29], [21, 26]].forEach(([cx, cy]) => svg.append(svgElement('circle', { cx, cy, r: 1.6, fill: '#ffffff' })));
            break;
        }
        case 'storm':
            svg.append(cloud('#c9d2de', 'translate(0 -5)'), svgElement('path', { d: 'M17 20l-4 6h3.5l-1.5 5 5-7h-3.5l1.5-4Z', fill: '#ffd34d' }));
            break;
        default:
            svg.append(cloud('#f4f7fb'));
        }
        return svg;
    }

    async function requestOpenMeteo(url, data) {
        const response = await $.ajax({ url, data, dataType: 'json', timeout: 20000 });
        if (!response || response.error) {
            throw new Error(`Die Wetter-API meldet einen Fehler${response && response.reason ? `: ${response.reason}` : ''}.`);
        }
        return response;
    }

    function cityKey(city) {
        return `${city.latitude.toFixed(3)},${city.longitude.toFixed(3)}`;
    }

    // Ein Aufruf für alle Orte der Liste: aktuelle Temperatur, Wetterlage, Hoch/Tief heute
    async function loadWeatherOverview() {
        const response = await requestOpenMeteo(WEATHER_API_URL, {
            latitude: weatherCities.map(city => city.latitude).join(','),
            longitude: weatherCities.map(city => city.longitude).join(','),
            current: 'temperature_2m,weather_code,is_day',
            daily: 'temperature_2m_max,temperature_2m_min',
            forecast_days: 1,
            timezone: WEATHER_TIMEZONE
        });
        const list = Array.isArray(response) ? response : [response];
        const overview = new Map();
        weatherCities.forEach(function (city, index) {
            const entry = list[index];
            if (entry && entry.current && entry.daily) {
                overview.set(cityKey(city), {
                    temperature: entry.current.temperature_2m,
                    code: entry.current.weather_code,
                    isDay: entry.current.is_day,
                    max: entry.daily.temperature_2m_max[0],
                    min: entry.daily.temperature_2m_min[0]
                });
            }
        });
        weatherOverview = overview;
    }

    async function loadWeatherDetail(city) {
        const key = cityKey(city);
        const cached = weatherDetailCache.get(key);
        if (cached && Date.now() - cached.time < WEATHER_CACHE_MS) {
            return cached.value;
        }
        const location = { latitude: city.latitude, longitude: city.longitude, timezone: WEATHER_TIMEZONE };
        const [forecast, air] = await Promise.all([
            requestOpenMeteo(WEATHER_API_URL, {
                ...location,
                current: 'temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index',
                hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
                daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max',
                forecast_days: WEATHER_FORECAST_DAYS,
                wind_speed_unit: 'kmh'
            }),
            requestOpenMeteo(AIR_QUALITY_API_URL, { ...location, current: 'european_aqi,pm2_5,pm10' }).catch(function (error) {
                console.warn('Luftqualität nicht verfügbar:', error);
                return null;
            })
        ]);
        if (!forecast.current || !forecast.hourly || !forecast.daily) {
            throw new Error('Die Wetter-API hat keine vollständige Vorhersage geliefert.');
        }
        const value = { forecast, air };
        weatherDetailCache.set(key, { time: Date.now(), value });
        return value;
    }

    function renderWeatherCities() {
        const list = document.getElementById('weather-cities');
        list.replaceChildren(...weatherCities.map(function (city, index) {
            const data = weatherOverview.get(cityKey(city));
            const info = data ? describeWeather(data.code, data.isDay) : { text: 'Keine Daten', sky: 'cloudy-day' };
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'weather-city';
            button.dataset.cityIndex = String(index);
            button.dataset.sky = info.sky;
            button.setAttribute('aria-pressed', String(city === selectedWeatherCity));

            const top = document.createElement('span');
            top.className = 'weather-city-top';
            const name = document.createElement('span');
            name.className = 'weather-city-name';
            name.textContent = city.name;
            const temperature = document.createElement('span');
            temperature.className = 'weather-city-temp';
            temperature.textContent = data ? formatTemperature(data.temperature) : '–';
            top.append(name, temperature);

            const bottom = document.createElement('span');
            bottom.className = 'weather-city-bottom';
            const condition = document.createElement('span');
            condition.textContent = city.searched ? `${info.text} · gesucht` : info.text;
            const range = document.createElement('span');
            range.textContent = data ? `H: ${formatTemperature(data.max)} T: ${formatTemperature(data.min)}` : '';
            bottom.append(condition, range);

            button.append(top, bottom);
            const item = document.createElement('li');
            item.append(button);
            return item;
        }));
    }

    function placeScaleDot(dotId, ratio) {
        const clamped = Math.min(1, Math.max(0, ratio));
        document.getElementById(dotId).style.left = `${(clamped * 100).toFixed(1)}%`;
    }

    function renderAirQuality(air) {
        const current = air && air.current;
        const value = current ? Number(current.european_aqi) : NaN;
        if (!Number.isFinite(value)) {
            $('#weather-aqi').text('–');
            $('#weather-aqi-label').text('nicht verfügbar');
            $('#weather-aqi-note').text('Die Luftqualität konnte nicht geladen werden.');
            placeScaleDot('weather-aqi-dot', 0);
            return;
        }
        const levels = [[20, 'Gut'], [40, 'Ordentlich'], [60, 'Mässig'], [80, 'Schlecht'], [100, 'Sehr schlecht'], [Infinity, 'Extrem schlecht']];
        const label = levels.find(level => value <= level[0])[1];
        $('#weather-aqi').text(Math.round(value));
        $('#weather-aqi-label').text(label);
        placeScaleDot('weather-aqi-dot', value / 100);
        const pm25 = Number(current.pm2_5);
        const pm10 = Number(current.pm10);
        $('#weather-aqi-note').text(`Europäischer Index (EAQI). Feinstaub PM2.5: ${Number.isFinite(pm25) ? Math.round(pm25) : '–'} µg/m³, PM10: ${Number.isFinite(pm10) ? Math.round(pm10) : '–'} µg/m³.`);
    }

    const longDayFormat = new Intl.DateTimeFormat('de-CH', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    const shortDayFormat = new Intl.DateTimeFormat('de-CH', { weekday: 'short', timeZone: 'UTC' });

    function dayLabel(date, index, long) {
        if (index === 0) {
            return 'Heute';
        }
        if (index === 1) {
            return 'Morgen';
        }
        const value = new Date(`${date}T12:00:00Z`);
        return long ? longDayFormat.format(value) : shortDayFormat.format(value).replace('.', '');
    }

    // Stunden für den gewählten Tag: heute ab der aktuellen Stunde (24 h), sonst 0–23 Uhr.
    function renderHourly(forecast, dayIndex) {
        const hourly = forecast.hourly;
        const date = forecast.daily.time[dayIndex];
        let indices;
        if (dayIndex === 0) {
            const nowHour = `${forecast.current.time.slice(0, 13)}:00`;
            const start = Math.max(0, hourly.time.indexOf(nowHour));
            indices = hourly.time.slice(start, start + 24).map((value, offset) => start + offset);
        } else {
            indices = hourly.time.map((value, index) => (value.startsWith(date) ? index : -1)).filter(index => index >= 0);
        }
        $('#weather-hourly-title').text(dayIndex === 0 ? 'Nächste 24 Stunden' : `Stündlich · ${dayLabel(date, dayIndex, true)}`);

        const list = document.getElementById('weather-hourly');
        list.scrollLeft = 0;
        list.replaceChildren(...indices.map(function (index, position) {
            const time = hourly.time[index];
            const info = describeWeather(hourly.weather_code[index], hourly.is_day[index]);
            const item = document.createElement('li');
            const label = document.createElement('span');
            label.className = 'weather-hour-time';
            label.textContent = dayIndex === 0 && position === 0 ? 'Jetzt' : `${time.slice(11, 13)} Uhr`;
            const rain = document.createElement('span');
            rain.className = 'weather-hour-rain';
            const probability = Number(hourly.precipitation_probability[index]);
            rain.textContent = probability >= 20 ? `${probability} %` : '';
            const temperature = document.createElement('span');
            temperature.className = 'weather-hour-temp';
            temperature.textContent = formatTemperature(hourly.temperature_2m[index]);
            const hidden = document.createElement('span');
            hidden.className = 'visually-hidden';
            hidden.textContent = info.text;
            item.append(label, createWeatherIcon(info.icon, 26), hidden, rain, temperature);
            return item;
        }));
    }

    function temperatureColor(value) {
        const stops = [[-10, [138, 180, 255]], [0, [111, 211, 255]], [10, [126, 224, 138]], [20, [255, 211, 77]], [30, [255, 138, 61]]];
        if (value <= stops[0][0]) {
            return `rgb(${stops[0][1].join(',')})`;
        }
        for (let i = 1; i < stops.length; i += 1) {
            if (value <= stops[i][0]) {
                const [t0, c0] = stops[i - 1];
                const [t1, c1] = stops[i];
                const ratio = (value - t0) / (t1 - t0);
                return `rgb(${c0.map((channel, k) => Math.round(channel + (c1[k] - channel) * ratio)).join(',')})`;
            }
        }
        return `rgb(${stops[stops.length - 1][1].join(',')})`;
    }

    function renderDaily(daily, currentTemperature, selectedDay) {
        const weekMin = Math.min(...daily.temperature_2m_min);
        const weekMax = Math.max(...daily.temperature_2m_max);
        const span = Math.max(1, weekMax - weekMin);
        $('#weather-daily-title').text(`${daily.time.length}-Tage-Vorhersage`);

        const list = document.getElementById('weather-daily');
        list.replaceChildren(...daily.time.map(function (date, index) {
            const info = describeWeather(daily.weather_code[index], 1);
            const min = daily.temperature_2m_min[index];
            const max = daily.temperature_2m_max[index];
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'weather-day';
            button.dataset.dayIndex = String(index);
            button.setAttribute('aria-pressed', String(index === selectedDay));

            const day = document.createElement('span');
            day.className = 'weather-day-name';
            day.textContent = dayLabel(date, index, false);
            if (index > 1) {
                const dateText = document.createElement('small');
                dateText.textContent = `${Number(date.slice(8, 10))}.${Number(date.slice(5, 7))}.`;
                day.append(' ', dateText);
            }

            const symbol = document.createElement('span');
            symbol.className = 'weather-day-symbol';
            symbol.append(createWeatherIcon(info.icon, 24));
            const probability = Number(daily.precipitation_probability_max[index]);
            if (probability >= 20) {
                const rain = document.createElement('span');
                rain.className = 'weather-hour-rain';
                rain.textContent = `${probability} %`;
                symbol.append(rain);
            }

            const low = document.createElement('span');
            low.className = 'weather-day-min';
            low.textContent = formatTemperature(min);

            const bar = document.createElement('span');
            bar.className = 'weather-range';
            const fill = document.createElement('span');
            fill.className = 'weather-range-fill';
            fill.style.left = `${((min - weekMin) / span * 100).toFixed(1)}%`;
            fill.style.width = `${Math.max(4, (max - min) / span * 100).toFixed(1)}%`;
            fill.style.background = `linear-gradient(90deg, ${temperatureColor(min)}, ${temperatureColor(max)})`;
            bar.append(fill);
            if (index === 0 && Number.isFinite(currentTemperature)) {
                const now = document.createElement('span');
                now.className = 'weather-range-now';
                now.style.left = `${(Math.min(Math.max((currentTemperature - weekMin) / span, 0), 1) * 100).toFixed(1)}%`;
                bar.append(now);
            }

            const high = document.createElement('span');
            high.className = 'weather-day-max';
            high.textContent = formatTemperature(max);

            const hidden = document.createElement('span');
            hidden.className = 'visually-hidden';
            hidden.textContent = `${dayLabel(date, index, true)}: ${info.text}, tief ${formatTemperature(min)}, hoch ${formatTemperature(max)}. Stunden anzeigen.`;

            button.append(day, symbol, low, bar, high, hidden);
            item.append(button);
            return item;
        }));
    }

    function windDirectionName(degrees) {
        const names = ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
        return names[Math.round(((Number(degrees) % 360) + 360) % 360 / 45) % 8];
    }

    function renderWind(current) {
        const speed = Math.round(current.wind_speed_10m);
        const direction = Number(current.wind_direction_10m);
        const gusts = Math.round(current.wind_gusts_10m);
        const svg = svgElement('svg', { viewBox: '0 0 120 120', class: 'weather-compass-svg', 'aria-hidden': 'true', focusable: 'false' });
        svg.append(svgElement('circle', { cx: 60, cy: 60, r: 50, fill: 'none', stroke: 'rgba(255,255,255,0.18)', 'stroke-width': 10 }));
        for (let i = 0; i < 72; i += 1) {
            const angle = i * 5 * Math.PI / 180;
            const long = i % 18 === 0;
            svg.append(svgElement('line', {
                x1: 60 + Math.sin(angle) * 45, y1: 60 - Math.cos(angle) * 45,
                x2: 60 + Math.sin(angle) * (long ? 55 : 52), y2: 60 - Math.cos(angle) * (long ? 55 : 52),
                stroke: long ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.35)', 'stroke-width': long ? 1.6 : 1
            }));
        }
        [['N', 60, 25], ['O', 96, 64], ['S', 60, 101], ['W', 24, 64]].forEach(function ([letter, x, y]) {
            const text = svgElement('text', { x, y, 'text-anchor': 'middle', class: 'weather-compass-letter' });
            text.textContent = letter;
            svg.append(text);
        });
        // Pfeil zeigt, wohin der Wind weht (Richtung + 180°)
        const arrow = svgElement('g', { transform: `rotate(${(direction + 180) % 360} 60 60)` });
        arrow.append(
            svgElement('line', { x1: 60, y1: 98, x2: 60, y2: 24, stroke: '#ffffff', 'stroke-width': 2.4, 'stroke-linecap': 'round' }),
            svgElement('path', { d: 'M60 16l6 11h-12Z', fill: '#ffffff' }),
            svgElement('circle', { cx: 60, cy: 98, r: 3.5, fill: 'none', stroke: '#ffffff', 'stroke-width': 2 })
        );
        svg.append(arrow);
        svg.append(svgElement('circle', { cx: 60, cy: 60, r: 17, fill: 'rgba(15,25,45,0.55)' }));
        const value = svgElement('text', { x: 60, y: 61, 'text-anchor': 'middle', class: 'weather-compass-value' });
        value.textContent = String(speed);
        const unit = svgElement('text', { x: 60, y: 72, 'text-anchor': 'middle', class: 'weather-compass-unit' });
        unit.textContent = 'km/h';
        svg.append(value, unit);

        $('#weather-compass').empty().append(svg)
            .attr('aria-label', `Wind aus ${windDirectionName(direction)} mit ${speed} km/h, Böen bis ${gusts} km/h`);
        $('#weather-gusts').text(`Aus ${windDirectionName(direction)} · Böen ${gusts} km/h`);
    }

    // Mondphase lokal berechnen (Bezug: Neumond am 6. Januar 2000, 18:14 UTC)
    function renderMoon() {
        const synodicMonth = 29.530588853;
        const reference = Date.UTC(2000, 0, 6, 18, 14);
        const phase = (((Date.now() - reference) / 86400000 / synodicMonth) % 1 + 1) % 1;
        const illumination = (1 - Math.cos(2 * Math.PI * phase)) / 2;
        const names = [[0.03, 'Neumond'], [0.22, 'Zunehmende Sichel'], [0.28, 'Erstes Viertel'], [0.47, 'Zunehmender Mond'], [0.53, 'Vollmond'], [0.72, 'Abnehmender Mond'], [0.78, 'Letztes Viertel'], [0.97, 'Abnehmende Sichel'], [1.01, 'Neumond']];
        const name = names.find(entry => phase < entry[0])[1];
        const daysToFull = (phase < 0.5 ? 0.5 - phase : 1.5 - phase) * synodicMonth;

        const r = 38;
        const cosine = Math.cos(2 * Math.PI * phase);
        const waxing = phase < 0.5;
        const innerSweep = waxing ? (cosine > 0 ? 0 : 1) : (cosine > 0 ? 1 : 0);
        const svg = svgElement('svg', { viewBox: '0 0 100 100', class: 'weather-moon-svg', 'aria-hidden': 'true', focusable: 'false' });
        svg.append(svgElement('circle', { cx: 50, cy: 50, r, fill: 'rgba(15, 22, 40, 0.75)', stroke: 'rgba(255,255,255,0.25)', 'stroke-width': 1 }));
        svg.append(svgElement('path', {
            d: `M50 ${50 - r} A${r} ${r} 0 0 ${waxing ? 1 : 0} 50 ${50 + r} A${Math.abs(cosine * r).toFixed(2)} ${r} 0 0 ${innerSweep} 50 ${50 - r}Z`,
            fill: '#e9ecf4'
        }));

        $('#weather-moon').empty().append(svg)
            .attr('aria-label', `${name}, ${Math.round(illumination * 100)} Prozent beleuchtet`);
        $('#weather-moon-title').text(name);
        $('#weather-moon-note').text(`${Math.round(illumination * 100)} % beleuchtet · Vollmond in ${Math.round(daysToFull)} ${Math.round(daysToFull) === 1 ? 'Tag' : 'Tagen'}`);
    }

    function renderSun(daily, dayIndex) {
        const sunrise = daily.sunrise[dayIndex];
        const sunset = daily.sunset[dayIndex];
        $('#weather-sun-title').text(dayIndex === 0 ? 'Sonnenuntergang' : `Sonnenuntergang · ${dayLabel(daily.time[dayIndex], dayIndex, false)}`);
        $('#weather-sunset').text(timeFromIso(sunset));
        $('#weather-sunrise').text(`Sonnenaufgang: ${timeFromIso(sunrise)}`);

        // Position der Sonne zwischen Auf- und Untergang (lokale Zeit Europe/Zurich)
        const nowLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: WEATHER_TIMEZONE, hour: '2-digit', minute: '2-digit' }).format(new Date());
        const toMinutes = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
        // Sonnenpunkt nur für heute zeigen
        const progress = dayIndex !== 0 ? -1 : (toMinutes(nowLocal) - toMinutes(timeFromIso(sunrise))) / (toMinutes(timeFromIso(sunset)) - toMinutes(timeFromIso(sunrise)));
        const svg = svgElement('svg', { viewBox: '0 0 120 44', class: 'weather-sun-svg', 'aria-hidden': 'true', focusable: 'false' });
        svg.append(svgElement('line', { x1: 4, y1: 36, x2: 116, y2: 36, stroke: 'rgba(255,255,255,0.35)', 'stroke-width': 1 }));
        svg.append(svgElement('path', { d: 'M10 36 Q60 -12 110 36', fill: 'none', stroke: 'rgba(255,255,255,0.55)', 'stroke-width': 1.6, 'stroke-dasharray': '3 3' }));
        if (progress >= 0 && progress <= 1) {
            const t = progress;
            const x = (1 - t) * (1 - t) * 10 + 2 * (1 - t) * t * 60 + t * t * 110;
            const y = (1 - t) * (1 - t) * 36 + 2 * (1 - t) * t * -12 + t * t * 36;
            svg.append(svgElement('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 4.5, fill: '#ffd34d' }));
        }
        $('#weather-sun-arc').empty().append(svg);
    }

    // Heute: aktueller UV-Wert. Andere Tage: Tageshöchstwert aus der Vorhersage.
    function renderUv(current, daily, dayIndex) {
        const maximum = Number(daily.uv_index_max[dayIndex]);
        const uv = dayIndex === 0 ? Number(current.uv_index) : maximum;
        const value = Number.isFinite(uv) ? Math.round(uv) : NaN;
        const levels = [[2, 'Niedrig'], [5, 'Mässig'], [7, 'Hoch'], [10, 'Sehr hoch'], [Infinity, 'Extrem']];
        const label = Number.isFinite(value) ? levels.find(level => value <= level[0])[1] : 'nicht verfügbar';
        $('#weather-uv-title').text(dayIndex === 0 ? 'UV-Index' : `UV-Höchstwert · ${dayLabel(daily.time[dayIndex], dayIndex, false)}`);
        $('#weather-uv').text(Number.isFinite(value) ? value : '–');
        $('#weather-uv-label').text(label);
        placeScaleDot('weather-uv-dot', (Number.isFinite(uv) ? uv : 0) / 11);
        $('#weather-uv-note').text(dayIndex === 0 && Number.isFinite(maximum) ? `Höchstwert heute: ${Math.round(maximum)}` : 'Höchster erwarteter Wert des Tages.');
    }

    // Alles, was vom gewählten Tag abhängt
    function renderWeatherDay(forecast, dayIndex) {
        selectedWeatherDay = dayIndex;
        renderHourly(forecast, dayIndex);
        renderDaily(forecast.daily, forecast.current.temperature_2m, dayIndex);
        renderSun(forecast.daily, dayIndex);
        renderUv(forecast.current, forecast.daily, dayIndex);
    }

    function renderWeatherDetail(city, detail) {
        const { forecast, air } = detail;
        const current = forecast.current;
        const info = describeWeather(current.weather_code, current.is_day);
        currentWeatherForecast = forecast;

        $('.weather-app').attr('data-sky', info.sky);
        $('#weather-title').text(city.name);
        $('#weather-temp').text(formatTemperature(current.temperature_2m));
        $('#weather-condition').text(info.text);
        $('#weather-summary').text(`H: ${formatTemperature(forecast.daily.temperature_2m_max[0])}  T: ${formatTemperature(forecast.daily.temperature_2m_min[0])}`);

        renderAirQuality(air);
        renderWind(current);
        renderMoon();
        renderWeatherDay(forecast, Math.min(selectedWeatherDay, forecast.daily.time.length - 1));
    }

    async function showWeatherFor(city, options) {
        const forceRefresh = Boolean(options && options.forceRefresh);
        const requestId = ++weatherRequestId;
        if (city !== selectedWeatherCity) {
            selectedWeatherDay = 0;
        }
        selectedWeatherCity = city;
        renderWeatherCities();
        $('#load-weather').prop('disabled', true);
        $('.weather-main').attr('aria-busy', 'true');
        setStatus('#weather-status', `Wetter für ${city.name} wird geladen …`);
        if (forceRefresh) {
            weatherDetailCache.delete(cityKey(city));
        }

        try {
            const detail = await loadWeatherDetail(city);
            if (requestId !== weatherRequestId) {
                return;
            }
            renderWeatherDetail(city, detail);
            const updated = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' }).format(new Date());
            setStatus('#weather-status', `Wetterdaten und Luftqualität: Open-Meteo.com · Stand ${updated} Uhr · Mondphase berechnet.`);
        } catch (error) {
            if (requestId !== weatherRequestId) {
                return;
            }
            console.error('Wetter konnte nicht geladen werden:', error);
            setStatus('#weather-status', error.message || formatRequestError(error), true);
        } finally {
            if (requestId === weatherRequestId) {
                $('#load-weather').prop('disabled', false);
                $('.weather-main').removeAttr('aria-busy');
            }
        }
    }

    async function loadWeather(options) {
        try {
            await loadWeatherOverview();
        } catch (error) {
            console.warn('Übersicht der Orte nicht verfügbar:', error);
        }
        await showWeatherFor(selectedWeatherCity, options);
    }

    async function addSearchedWeatherCity(query) {
        const location = await findSwissLocation(query, 'gg25,zipcode,gazetteer');
        // Beschriftungen: "Luzern (LU)", "6003 - Luzern" (PLZ) oder "Matterhorn (VS) - Zermatt"
        const parts = location.label.split(' - ');
        const rawName = /^\d{4}$/.test(parts[0].trim()) && parts[1] ? `${parts[1]} ${parts[0].trim()}` : parts[0];
        const city = {
            name: rawName.replace(/\s*\([A-Z]{2}\)\s*$/, '').trim() || location.label,
            latitude: location.latitude,
            longitude: location.longitude,
            searched: true
        };
        const existing = weatherCities.find(entry => cityKey(entry) === cityKey(city));
        if (existing) {
            return existing;
        }
        weatherCities.unshift(city);
        const searched = weatherCities.filter(entry => entry.searched);
        if (searched.length > MAX_SEARCHED_CITIES) {
            weatherCities.splice(weatherCities.lastIndexOf(searched[searched.length - 1]), 1);
        }
        return city;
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

    // Vorschläge für ein Suchfeld (<datalist>) vom swisstopo SearchServer holen.
    function updateSearchSuggestions(query, datalistId, origins) {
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
                data: { searchText: query, type: 'locations', origins, limit: 6, sr: 4326 },
                dataType: 'json',
                timeout: 10000
            });
            suggestionRequest.then(function (response) {
                const datalist = document.getElementById(datalistId);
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
    $('#load-weather').on('click', function () {
        loadWeather({ forceRefresh: true });
    });
    $('#weather-cities').on('click', '.weather-city', function () {
        const city = weatherCities[Number(this.dataset.cityIndex)];
        if (city) {
            showWeatherFor(city);
        }
    });
    $('#weather-daily').on('click', '.weather-day', function () {
        if (currentWeatherForecast) {
            renderWeatherDay(currentWeatherForecast, Number(this.dataset.dayIndex));
        }
    });
    $('#weather-search').on('input', function (event) {
        const value = this.value.trim();
        // Vorschlag aus der Liste gewählt → sofort suchen (Chrome/Edge: insertReplacementText, sonst exakter Treffer)
        const pickedSuggestion = (event.originalEvent && event.originalEvent.inputType === 'insertReplacementText') ||
            [...document.querySelectorAll('#weather-search-suggestions option')].some(option => option.value === value);
        if (pickedSuggestion && value) {
            this.form.requestSubmit();
            return;
        }
        // Nur Gemeinden und Postleitzahlen vorschlagen (keine Autobahnausfahrten o. Ä.)
        updateSearchSuggestions(value, 'weather-search-suggestions', 'gg25,zipcode');
    });
    $('#weather-search-form').on('submit', async function (event) {
        event.preventDefault();
        const query = $('#weather-search').val().trim();
        if (!query) {
            setStatus('#weather-status', 'Bitte gib einen Ort oder eine Postleitzahl ein.', true);
            $('#weather-search').trigger('focus');
            return;
        }
        const $button = $('#weather-search-submit').prop('disabled', true);
        setStatus('#weather-status', `Suche nach „${query}“ …`);
        try {
            const city = await addSearchedWeatherCity(query);
            selectedWeatherCity = city;
            selectedWeatherDay = 0;
            $('#weather-search-suggestions').empty();
            $('#weather-search').val('');
            await loadWeather();
            // Der SearchServer sucht unscharf (Tippfehler-tolerant): gefundenen Ort klar nennen.
            if (!$('#weather-status').hasClass('status-error')) {
                setStatus('#weather-status', `Suchergebnis für „${query}“: ${city.name}. ${$('#weather-status').text()}`);
            }
        } catch (error) {
            console.error('Ort für das Wetter nicht gefunden:', error);
            setStatus('#weather-status', error.message || formatRequestError(error), true);
        } finally {
            $button.prop('disabled', false);
        }
    });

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
        updateSearchSuggestions(this.value.trim(), 'map-place-suggestions', 'zipcode,gg25,gazetteer,address');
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
    loadWeather();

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
