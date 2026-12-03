// -----------------------------------------------------------------------------
// Manifest actions: the buttons of the integration's Configuration screen.
//
//   - search_stop: find the exact name of a station, and the lines serving
//     it, before typing it in the "Stations" field;
//   - update_timetable: download the Astuce timetable now (it is otherwise
//     refreshed once a day), then offer the boards again in Discovery.
//
// The resolved multi-language message is shown under the button.
// -----------------------------------------------------------------------------

const MAX_STATIONS_LISTED = 8;

function linesAt(network, stationId) {
  const names = network
    .boardsAtStation(stationId)
    .map((board) => network.routes.get(board.routeId)?.shortName)
    .filter(Boolean);
  return [...new Set(names)].join(', ');
}

export const MANIFEST_ACTIONS = {
  async search_stop(ctx, fields) {
    const query = String(fields.query ?? '').trim();
    if (!query) {
      return {
        en: 'Type part of a station name.',
        fr: "Saisissez une partie du nom d'un arrêt.",
        de: 'Geben Sie einen Teil eines Haltestellennamens ein.',
        es: 'Escriba parte del nombre de una parada.',
      };
    }
    const network = await ctx.service.ensureNetwork();
    const stations = network.findStations(query, MAX_STATIONS_LISTED);
    if (stations.length === 0) {
      return {
        en: `No station matches "${query}".`,
        fr: `Aucun arrêt ne correspond à « ${query} ».`,
        de: `Keine Haltestelle entspricht „${query}“.`,
        es: `Ninguna parada coincide con «${query}».`,
      };
    }
    const list = stations
      .map((station) => `${station.name} (${linesAt(network, station.id) || '—'})`)
      .join(' · ');
    return {
      en: `Stations found: ${list}`,
      fr: `Arrêts trouvés : ${list}`,
      de: `Gefundene Haltestellen: ${list}`,
      es: `Paradas encontradas: ${list}`,
    };
  },

  async update_timetable(ctx) {
    const network = await ctx.service.ensureNetwork({ force: true });
    const boards = await ctx.publishDiscovered();
    await ctx.refresh({ force: true });
    const { feedVersion: version, routeCount: lines, stationCount: stations } = network;
    return {
      en: `Timetable ${version}: ${lines} lines, ${stations} stations, ${boards} boards to discover.`,
      fr: `Horaires ${version} : ${lines} lignes, ${stations} arrêts, ${boards} tableaux à découvrir.`,
      de: `Fahrplan ${version}: ${lines} Linien, ${stations} Haltestellen, ${boards} Anzeigen zu entdecken.`,
      es: `Horarios ${version}: ${lines} líneas, ${stations} paradas, ${boards} paneles por descubrir.`,
    };
  },
};
