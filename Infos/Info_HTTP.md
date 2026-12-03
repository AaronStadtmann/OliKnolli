Die Basis aller Kommunikation über das Web

Wie läuft eigentlich die Kommunikation zwischen dem Browser und dem Web-Server?

Der Anfang beginnt beim Client (Browser), der einen Request an den Web-Server schickt. Hier unterscheidet man verschiedene Request-Arten wie bspw. GET, POST, etc.

Der Server verarbeitet den Request und schickt eine Response mit den Daten an den Client zurück. 

Diese Antwort kann in unterschiedlicher Form sein und unterschiedliche Daten beinhalten:
	• HTML-Dokumente
	• CSS-Dateien
	• JavaScript-Dateien
	• JSON-Datenstruktur
	• Weiterleitung auf eine andere Seite
	• Medien (Bilder, Video, Audio)

Lesen Sie unter folgendem Link den Text zur Funktionsweise von HTTP, bis und mit Abschnitt HTTP/2:
https://www.elektronik-kompendium.de/sites/net/0902231.htm

(Trotz der Vorteile, hat HTTP/3 bzw. QUIC bis heute einen weltweiten Marktanteil, der erst im einstelligen Prozentbereich liegt.)


Anfragemethoden

Lesen Sie den Abschnitt zu den Anfragemethoden:
https://wiki.selfhtml.org/wiki/HTTP/Anfragemethoden

-> GET und POST sind weitaus die meist verwendeten Methoden, da mit diesen Daten- und Argumente übertragen werden können.


Übung: Anfragemethode herausfinden

	• Öffnen Sie https://google.ch und dann die Web-Entwicklungstools Ihres Browsers. 
	• Versuchen Sie herauszufinden, welche Anfragemethode beim Eingeben eines Suchbegriffs verwendet wird. 
	• Finden Sie hierzu den entsprechenden HTTP-Request. Finden Sie weiter heraus, wie die Query-Variable heisst, mit welcher Ihr Suchbegriff an google.ch übermittelt wird.


Argument- und Datenübertragung

Lesen Sie den Abschnitt zur Argumentübertragung mithilfe GET und POST:
https://de.wikipedia.org/wiki/Hypertext_Transfer_Protocol#Argument%C3%BCbertragung


GET vs. POST

Studieren Sie auf der folgenden Seite die Tabelle, die GET und POST miteinander vergleicht:
https://www.w3schools.com/tags/ref_httpmethods.asp


Übung: GET-Request auslösen

Erweitern Sie Ihre Bootstrap-Site mit einem Button. Beim Klick darauf soll in einem neuen Fenster die Google-Bildersuche geöffnet werden, mit einer übermittelten Suchanfrage, welche direkt Bilder Ihres Lieblingstiers darstellt.


Statuscodes

Unter diesem Link finden Sie eine Übersicht der Statuscodes von HTTP: 
https://wiki.selfhtml.org/wiki/HTTP/Statuscodes

Zusammengefasst gibt es folgende Gruppierungen der dreistelligen Nummern:
	• 1xx – Informationen
	• 2xx – Erfolgreiche Operation
	• 3xx – Umleitung
	• 4xx – Client-Fehler
	• 5xx – Server-Fehler
	• 9xx – Proprietäre Fehler

Unter diesem Link sind die wichtigsten Statuscodes aufgelistet:
https://www.ionos.de/digitalguide/hosting/hosting-technik/die-wichtigsten-http-status-codes-im-ueberblick/#c1708


HTTP Header-Felder

Header sind Key-Value-Paare, die von einem Client bei der Anfrage oder von einem Server bei der Antwort mitgesendet werden. Sie enthalten Parameter für die Verbindung oder Metadaten über die Ressource, auch Entity oder Body genannt, die darauf dann nach den Antwort-Headern folgt.
Auf der folgenden Seite erhalten Sie einen Überblick über die Headerfelder:
https://wiki.selfhtml.org/wiki/HTTP/Header



Repetitionsfragen

Repetieren Sie zu zweit die gelernten Inhalte zum HTTP-Protokoll. Besprechen/Erklären Sie sich gegenseitig:

	•     Wie das Zusammenspiel zwischen Client und Server abläuft
	•     Ein Beispiel für eine Angabe aus einem Headerfeld
	•     Was die Status-Meldung 404 bedeutet
	•     Wie Daten bei GET und wie Daten bei POST übermittelt werden (machen Sie Beispiele)
	•     Drei Unterschiede zwischen GET und POST
	•     Was ein Key-Value Pair ist und wo diese vorkommen
	•     Den groben Aufbau einer HTTP-Response
	•     Vier mögliche Request-Methoden und deren Anwendung


