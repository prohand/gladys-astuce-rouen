# Astuce Rouen

Die nächsten Abfahrten von **Metro**, **TEOR** und **Bussen** des Astuce-Netzes (Métropole Rouen Normandie) an Ihren Haltestellen, in Echtzeit, in Gladys.

Die Daten stammen aus den offiziellen offenen Daten des Netzes, veröffentlicht auf [transport.data.gouv.fr](https://transport.data.gouv.fr/datasets/donnees-statiques-et-temps-reel-du-reseau-astuce-metropole-rouen-normandie) unter der Open Licence 2.0: **kein Konto, kein API-Schlüssel**. Die Integration benötigt eine Internetverbindung (Cloud-Dienst).

## Installation

1. Öffnen Sie in Gladys **Integrationen** und dann den Store der externen Integrationen.
2. Suchen Sie **Astuce Rouen** und klicken Sie auf **Installieren**.
3. Warten Sie, bis der Container gestartet ist: Die Integration erscheint in der Liste.

## Konfiguration

Öffnen Sie den Reiter **Konfiguration** der Integration:

| Feld                         | Beschreibung                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Haltestellen**             | Namen der zu verfolgenden Haltestellen, durch Semikolons getrennt, z. B. `Théâtre des Arts; Boulingrin`. Akzente und Groß-/Kleinschreibung egal. |
| **Linien (optional)**        | Nur diese Linien anbieten, z. B. `Métro; T1; F5`. Leer: alle Linien der Haltestellen.                                                            |
| **Verspätungsalarm**         | Verspätung in Minuten, ab der der Auslöser „Abfahrt verspätet“ ausgelöst wird (standardmäßig 5).                                                 |
| **Aktualisierungsintervall** | Wie oft die Echtzeitdaten abgerufen werden, in Sekunden (standardmäßig 60, mindestens 30).                                                       |

Sie kennen den genauen Namen einer Haltestelle nicht? Nutzen Sie die Schaltfläche **Haltestelle suchen**: Geben Sie einen Teil des Namens ein (`theatre`, `mairie`…), die Integration listet die passenden Haltestellen und ihre Linien auf.

Die Schaltfläche **Fahrplan jetzt aktualisieren** lädt den Fahrplan des Netzes erneut herunter (sonst einmal täglich).

## Geräte

Speichern Sie die Konfiguration und öffnen Sie dann den Reiter **Erkennung**: Die Integration bietet eine **Abfahrtsanzeige** pro Linie und Richtung an Ihren Haltestellen an, z. B. `Théâtre des Arts · Métro → Georges Braque / Technopôle`. Fügen Sie die gewünschten hinzu.

Jede Anzeige hat vier Funktionen:

| Funktion                                   | Inhalt                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| **Next departure** (nächste Abfahrt)       | Minuten bis zur nächsten Abfahrt (abgerundet: 0 = das Fahrzeug steht am Bahnsteig).                |
| **Following departure** (folgende Abfahrt) | Minuten bis zur darauffolgenden Abfahrt.                                                           |
| **Destination** (Ziel)                     | Ziel des nächsten Fahrzeugs (eine Linie kann mehrere Äste haben, wie die Metro).                   |
| **Disruption** (Störung)                   | Aktuelle Verkehrsmeldung zur Linie, zur Haltestelle oder zum ganzen Netz, `—` wenn keine vorliegt. |

In Echtzeit verfolgte Abfahrten nutzen die prognostizierten Zeiten (mit ihrer Verspätung), die anderen den Fahrplan.

## Szenen und Dashboards

### Szenenauslöser

- **Störung gemeldet**: Eine Verkehrsmeldung zu einer verfolgten Anzeige ist erschienen. Filter nach Anzeige; Variablen: Linie, Haltestelle, Richtung, Meldungstext.
- **Störung beendet**: Die Meldung wurde aufgehoben. Gleicher Filter, gleiche Variablen.
- **Abfahrt verspätet**: Ein in Echtzeit verfolgtes Fahrzeug hat mindestens die eingestellte Verspätung (einmal pro Fahrzeug). Variablen: Linie, Haltestelle, Richtung, Ziel, Verspätung (Min.), Abfahrt in (Min.), Abfahrtszeit.

Um rechtzeitig zum Losgehen gewarnt zu werden, verwenden Sie den Gladys-Auslöser **Gerätewert** auf der Funktion **Next departure** (z. B. „weniger als 8 Minuten“).

### Szenenaktionen

- **Nächste Abfahrten abrufen**: Liest eine Anzeige und liefert die Minuten bis zur nächsten Abfahrt, ihre Uhrzeit, ihr Ziel, ob sie in Echtzeit verfolgt wird, die folgende Abfahrt, die aktuelle Störung und einen **zusammenfassenden Satz** (in der gewählten Sprache), bereit für eine Nachricht: `Métro → Georges Braque / Technopôle: in 4 Min. (08:12), danach 9 Min.`
- **Abfahrten aktualisieren**: Ruft die Echtzeitdaten sofort ab und aktualisiert alle Anzeigen.

### Dashboard-Widget

Das Widget **Astuce-Abfahrten** zeigt für jede Anzeige die Linie, das Ziel, die nächste Abfahrt (grün: Echtzeit, grau: Fahrplan, orange: Störung) und per Tippen die nächsten Abfahrten. Wählen Sie in den Widget-Einstellungen eine Anzeige, um sie allein anzuzeigen, mit ihren Live-Countdowns und ihrer Abfahrtsliste. Eine Schaltfläche **Aktualisieren** ruft die Echtzeitdaten sofort ab.

## Gut zu wissen

- Die Echtzeitdaten decken die Fahrten der kommenden Stunde ab; spätere Abfahrten stammen aus dem Fahrplan (als „planmäßig“ markiert).
- Sind die Echtzeitdaten nicht erreichbar, funktionieren die Anzeigen mit dem Fahrplan weiter, und der Konfigurationsbildschirm weist darauf hin.
- Der Fahrplan (etwa 5 MB) wird im Datenvolume der Integration gespeichert und einmal täglich neu heruntergeladen.

## Hilfe

Eine Frage oder ein Problem? Fragen Sie im [Forum der Gladys-Community](https://community.gladysassistant.com) oder eröffnen Sie ein Issue im [GitHub-Repository](https://github.com/prohand/gladys-astuce-rouen/issues).

Diese Integration ist unabhängig: Sie ist weder mit der Métropole Rouen Normandie noch mit den Betreibern des Netzes verbunden. Daten © Métropole Rouen Normandie, Open Licence 2.0.
