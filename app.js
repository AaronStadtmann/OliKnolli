$(function () {
    'use strict';

    const ZURICH = { latitude: 47.3769, longitude: 8.5417 };
    const WINTERTHUR = { latitude: 47.4988, longitude: 8.7237 };
    const CAT_API_URL = 'https://api.thecatapi.com/v1/images/search';
    const BITCOIN_API_URL = 'https://api.coingecko.com/api/v3/simple/price';
    const WEATHER_API_URL = 'https://api.open-meteo.com/v1/forecast';
    const STATIONS_API_URL = 'https://data.geo.admin.ch/ch.bfe.ladestellen-elektromobilitaet/data/ch.bfe.ladestellen-elektromobilitaet.json';
    const GEOADMIN_SEARCH_URL = 'https://api3.geo.admin.ch/rest/services/ech/SearchServer';

    let stationsRequest;
    let map;
    let stationMarkerLayer;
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
            return 'Der Dienst ist nicht erreichbar. Bitte prüfe deine Internetverbindung und versuche es erneut.';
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

    async function loadBitcoinPrice() {
        const $button = $('#load-bitcoin');
        const restoreButton = setButtonLoading($button, 'Kurs wird geladen …');
        setStatus('#bitcoin-status', 'Bitcoin-Kurs wird abgerufen …');

        try {
            const response = await $.ajax({
                url: BITCOIN_API_URL,
                data: { ids: 'bitcoin', vs_currencies: 'usd,chf' },
                dataType: 'json',
                timeout: 20000
            });
            const prices = response && response.bitcoin;

            if (!prices || !Number.isFinite(prices.usd) || !Number.isFinite(prices.chf)) {
                throw new Error('Die Kurs-API hat keine gültigen USD- und CHF-Preise geliefert.');
            }

            $('#bitcoin-usd').text(`${new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: 'USD',
                maximumFractionDigits: 2
            }).format(prices.usd)}`);
            $('#bitcoin-chf').text(new Intl.NumberFormat('de-CH', {
                style: 'currency',
                currency: 'CHF',
                maximumFractionDigits: 2
            }).format(prices.chf));
            const updated = new Intl.DateTimeFormat('de-CH', {
                hour: '2-digit',
                minute: '2-digit'
            }).format(new Date());
            setStatus('#bitcoin-status', `Aktuelle Kurse von CoinGecko · abgerufen um ${updated} Uhr.`);
        } catch (error) {
            console.error('Bitcoin-Kurs konnte nicht geladen werden:', error);
            setStatus('#bitcoin-status', formatRequestError(error), true);
        } finally {
            restoreButton();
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
                series: { animation: { duration: 450 } },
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

    function normalizeChargingStations(dataset) {
        if (!dataset || !Array.isArray(dataset.EVSEData)) {
            throw new Error('Das Stationsverzeichnis hat ein unerwartetes Datenformat zurückgegeben.');
        }

        const stations = dataset.EVSEData.flatMap(function (group) {
            return Array.isArray(group.EVSEDataRecord) ? group.EVSEDataRecord : [];
        }).map(function (record) {
            const coordinates = parseStationCoordinates(record);
            if (!coordinates) {
                return null;
            }

            const address = record.Address || {};
            const names = Array.isArray(record.ChargingStationNames) ? record.ChargingStationNames : [];
            const stationName = names.find(item => item.lang === 'de') ||
                names.find(item => item.lang === 'en') ||
                names[0];

            return {
                name: stationName && stationName.value ? stationName.value : 'Ladestation',
                street: address.Street || '',
                postalCode: address.PostalCode || '',
                city: address.City || '',
                ...coordinates
            };
        }).filter(Boolean);

        const seenCoordinates = new Set();
        return stations.filter(function (station) {
            const key = `${station.latitude.toFixed(5)},${station.longitude.toFixed(5)}`;
            if (seenCoordinates.has(key)) {
                return false;
            }
            seenCoordinates.add(key);
            return true;
        });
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

    function clearStationMarkers() {
        if (stationMarkerLayer) {
            stationMarkerLayer.clearLayers();
        }
    }

    function addStationMarkers(stations) {
        if (!map || !stationMarkerLayer) {
            return;
        }

        clearStationMarkers();
        stations.forEach(function (station, index) {
            const marker = L.circleMarker([station.latitude, station.longitude], {
                radius: 8,
                color: '#e9ddff',
                weight: 2,
                fillColor: '#a78bfa',
                fillOpacity: 0.95
            });
            const popup = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = station.name;
            const address = document.createElement('p');
            address.textContent = [station.street, station.postalCode, station.city].filter(Boolean).join(', ');
            popup.append(title, address);
            marker.bindPopup(popup);
            marker.on('click', function () {
                map.setView([station.latitude, station.longitude], 16);
                setStatus('#map-status', `Karte zeigt ${station.name}.`);
            });
            marker.addTo(stationMarkerLayer);
            station.mapMarker = marker;
            station.listIndex = index;
        });
    }

    function renderStations(stations, placeLabel) {
        currentStations = stations;
        const $results = $('#station-results').empty();
        const $list = $('<ol class="station-results-list mb-0"></ol>');

        stations.forEach(function (station, index) {
            const $button = $('<button class="station-result" type="button"></button>')
                .attr('data-station-index', index)
                .append($('<span class="station-number" aria-hidden="true"></span>').text(index + 1));
            const $details = $('<span class="station-details"></span>')
                .append($('<span class="station-name"></span>').text(station.name))
                .append($('<span class="station-address"></span>').text(
                    [station.street, station.postalCode, station.city].filter(Boolean).join(', ') || 'Adresse nicht verfügbar'
                ));
            $button.append($details)
                .append($('<span class="station-distance"></span>').text(`${formatDistance(station.distance)} km`));
            $list.append($('<li></li>').append($button));
        });

        $results.append($list);
        setStatus('#charging-status', `Die fünf nächstgelegenen Stationen bei ${placeLabel} werden angezeigt. Klicke auf eine Station, um sie auf der Karte zu öffnen.`);
        addStationMarkers(stations);
    }

    async function searchStations(origin, placeLabel) {
        const $button = $('#load-stations');
        const restoreButton = setButtonLoading($button, 'Stationen werden gesucht …');
        $('#station-search-form button').prop('disabled', true);
        setStatus('#charging-status', `Ladestationen bei ${placeLabel} werden gesucht …`);

        try {
            const stations = await getChargingStations();
            const nearestStations = stations
                .map(station => ({
                    ...station,
                    distance: distanceInKilometers(origin, station)
                }))
                .sort((first, second) => first.distance - second.distance)
                .slice(0, 5);

            if (nearestStations.length < 5) {
                throw new Error('Es konnten nicht fünf Ladestationen mit gültigen Schweizer Koordinaten gefunden werden.');
            }
            renderStations(nearestStations, placeLabel);
        } catch (error) {
            console.error('Ladestationen konnten nicht geladen werden:', error);
            setStatus('#charging-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
            $('#station-search-form button').prop('disabled', false);
        }
    }

    async function findSwissLocation(searchText, origins) {
        const response = await $.ajax({
            url: GEOADMIN_SEARCH_URL,
            data: {
                searchText,
                type: 'locations',
                origins,
                limit: 1
            },
            dataType: 'json',
            timeout: 20000
        });
        const attributes = response && response.results && response.results[0] && response.results[0].attrs;

        if (!attributes || !Number.isFinite(attributes.lat) || !Number.isFinite(attributes.lon)) {
            throw new Error('Der Ort wurde nicht gefunden. Bitte prüfe die Eingabe.');
        }

        return {
            latitude: attributes.lat,
            longitude: attributes.lon,
            label: (attributes.label || searchText).replace(/<[^>]*>/g, '')
        };
    }

    function ensureMap() {
        if (!window.L) {
            throw new Error('Die Kartenbibliothek Leaflet wurde nicht geladen. Bitte lade die Seite erneut.');
        }

        if (!map) {
            map = L.map('map', { scrollWheelZoom: false }).setView(
                [WINTERTHUR.latitude, WINTERTHUR.longitude],
                13
            );
            L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
                attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
                subdomains: 'abcd',
                maxZoom: 20
            }).addTo(map);
            stationMarkerLayer = L.layerGroup().addTo(map);
            addStationMarkers(currentStations);
        }

        return map;
    }

    function showMap(location, zoom, label) {
        $('#map-empty').hide();
        $('#map').addClass('is-visible');
        const activeMap = ensureMap();
        activeMap.setView([location.latitude, location.longitude], zoom);
        window.setTimeout(function () {
            activeMap.invalidateSize();
        }, 100);
        if (label) {
            setStatus('#map-status', `Karte zentriert auf ${label}.`);
        }
        return activeMap;
    }

    $('#load-cat').on('click', loadCatImage);
    $('#load-bitcoin').on('click', loadBitcoinPrice);
    $('#load-weather').on('click', loadWeather);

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
        const restoreButton = setButtonLoading($button, 'PLZ wird gesucht …');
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

    $('#station-results').on('click', '.station-result', function () {
        const station = currentStations[Number($(this).attr('data-station-index'))];
        if (!station) {
            setStatus('#charging-status', 'Diese Station ist nicht mehr verfügbar. Bitte lade die Liste erneut.', true);
            return;
        }

        const activeMap = showMap(station, 16, station.name);
        addStationMarkers(currentStations);
        const marker = currentStations[station.listIndex].mapMarker;
        if (marker) {
            marker.openPopup();
        }
        activeMap.panTo([station.latitude, station.longitude]);
    });

    $('#show-map').on('click', function () {
        try {
            showMap(WINTERTHUR, 13, 'Winterthur');
        } catch (error) {
            console.error('Karte konnte nicht angezeigt werden:', error);
            setStatus('#map-status', error.message, true);
        }
    });

    $('#map-search-form').on('submit', async function (event) {
        event.preventDefault();
        const query = $('#map-place').val().trim();
        if (!query) {
            setStatus('#map-status', 'Bitte gib einen Ort für die Kartensuche ein.', true);
            return;
        }

        const $button = $('#map-search-form button');
        const restoreButton = setButtonLoading($button, 'Ort wird gesucht …');
        setStatus('#map-status', `Suche nach „${query}“ …`);
        try {
            const location = await findSwissLocation(query, 'zipcode,gg25,gazetteer');
            clearStationMarkers();
            showMap(location, 14, location.label);
        } catch (error) {
            console.error('Ort konnte nicht gesucht werden:', error);
            setStatus('#map-status', error.message || formatRequestError(error), true);
        } finally {
            restoreButton();
        }
    });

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
        function validateInternshipApplication() {
            internshipForm.classList.add('was-validated');

            if (!internshipForm.reportValidity()) {
                $('#internship-application-status')
                    .text('Bitte prüfe die markierten Felder.')
                    .addClass('is-error');
                return;
            }

            const resume = internshipResume.files[0];
            const hasPdfExtension = resume && /\.pdf$/i.test(resume.name);
            const hasPdfMimeType = resume && (!resume.type || resume.type === 'application/pdf');

            if (!hasPdfExtension || !hasPdfMimeType) {
                internshipResume.setCustomValidity('Bitte wähle eine PDF-Datei aus.');
                internshipResume.reportValidity();
                $('#internship-application-status')
                    .text('Der Lebenslauf muss eine PDF-Datei sein.')
                    .addClass('is-error');
                return;
            }

            $('#internship-application-status')
                .text('Die Angaben sind gültig. Es wurden keine Daten übertragen, da der Speicher-Endpoint noch fehlt.')
                .removeClass('is-error');
        }

        internshipCheckButton.addEventListener('click', validateInternshipApplication);
        internshipForm.addEventListener('submit', function (event) {
            event.preventDefault();
            validateInternshipApplication();
        });
    }
});
