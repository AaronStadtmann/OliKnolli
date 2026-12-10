/*
 * TEMPORÄRER SCHUL-/TEST-ENDPUNKT für das Praktikumsformular auf hauptseite.html
 * ---------------------------------------------------------------------------
 * - Nur für den Formular-Test der Schulaufgabe (z. B. eine eigene webhook.site-URL).
 * - Die URL ist NICHT geheim: Sie steht im ausgelieferten Quelltext. Jede Person
 *   mit dieser URL kann Daten dorthin senden und bei webhook.site die Anfragen ansehen.
 *   Der Dienst ist kein sicherer Datenspeicher.
 * - Nur erfundene Testdaten senden.
 * - Leer lassen = kein Versand, das Formular wird nur geprüft.
 *
 * Entfernen oder Ersetzen:
 *   1. webhookTestUrl wieder auf '' setzen (Formular prüft dann nur), oder
 *   2. diese Datei und das <script src="form-config.js"> in hauptseite.html löschen
 *      (und in .github/workflows/pages.yml aus der Dateiliste nehmen).
 *   Für einen echten Betrieb braucht es einen eigenen, datenschutzkonformen Endpunkt.
 */
window.OLIKNOLLI_FORM_CONFIG = Object.freeze({
    webhookTestUrl: 'https://webhook.site/1791f1cd-36ed-4e53-ab60-d94cdd32a9cf'
});
