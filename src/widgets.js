// -----------------------------------------------------------------------------
// Dashboard widget (manifest `widgets`): the departure board.
//
// Two layouts, chosen by the optional `device` setting of the widget:
//   - one board chosen: the station name, two LIVE tiles (next and following
//     departure, bound to the device features), the list of the next
//     departures with their real-time/scheduled mark, and the disruption;
//   - no board chosen: one row per followed board (line, destination,
//     station, next departure), the disruptions in a status list.
// A "Refresh" button fetches the real-time data now.
//
// Texts are multi-language objects; the core picks the viewer's language.
// -----------------------------------------------------------------------------

import { createLogger, WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { FEATURE, boardIds } from './devices/departureBoard.js';
import { REALTIME, SCHEDULED, minutesLabel } from './i18n.js';
import { alertText } from './departures.js';

const logger = createLogger({ name: 'widgets' });

export const DEPARTURES_WIDGET = 'departures';
const ACTIONS = { REFRESH: 'refresh' };
const MAX_ROWS = 8;

const TEXTS = {
  heading: {
    en: 'Next departures',
    fr: 'Prochains départs',
    de: 'Nächste Abfahrten',
    es: 'Próximas salidas',
  },
  empty: {
    en: 'No departure board yet: add one from the Discovery tab of the Astuce Rouen integration.',
    fr: "Aucun tableau de départs : ajoutez-en depuis l'onglet Découverte de l'intégration Astuce Rouen.",
    de: 'Noch keine Abfahrtsanzeige: Fügen Sie eine über den Reiter „Erkennung“ der Integration Astuce Rouen hinzu.',
    es: 'Aún no hay paneles de salidas: añada uno desde la pestaña Descubrimiento de la integración Astuce Rouen.',
  },
  unknownBoard: {
    en: 'This departure board no longer exists: pick another one in the widget settings.',
    fr: "Ce tableau de départs n'existe plus : choisissez-en un autre dans les réglages du widget.",
    de: 'Diese Abfahrtsanzeige existiert nicht mehr: Wählen Sie in den Widget-Einstellungen eine andere.',
    es: 'Este panel de salidas ya no existe: elija otro en los ajustes del widget.',
  },
  noDeparture: {
    en: 'No upcoming departure',
    fr: 'Aucun départ prévu',
    de: 'Keine Abfahrt geplant',
    es: 'No hay salidas previstas',
  },
  next: { en: 'Next', fr: 'Prochain', de: 'Nächste', es: 'Próxima' },
  following: { en: 'Following', fr: 'Suivant', de: 'Danach', es: 'Siguiente' },
  disruption: { en: 'Disruption', fr: 'Perturbation', de: 'Störung', es: 'Incidencia' },
  noDisruption: {
    en: 'No disruption',
    fr: 'Aucune perturbation',
    de: 'Keine Störung',
    es: 'Sin incidencias',
  },
  refresh: { en: 'Refresh', fr: 'Actualiser', de: 'Aktualisieren', es: 'Actualizar' },
  refreshed: {
    en: 'Departures updated',
    fr: 'Départs mis à jour',
    de: 'Abfahrten aktualisiert',
    es: 'Salidas actualizadas',
  },
};

const truncate = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

// Apply a function to every language of a multi-language object.
const mapTexts = (texts, build) =>
  Object.fromEntries(
    Object.entries(texts).map(([language, text]) => [language, build(text, language)]),
  );

function badge(departure, disrupted) {
  if (!departure) return undefined;
  return {
    text: minutesLabel(departure.minutes),
    color: disrupted
      ? WIDGET_COLORS.WARNING
      : departure.realtime
        ? WIDGET_COLORS.SUCCESS
        : WIDGET_COLORS.NEUTRAL,
  };
}

// "19:05 · real time (+3 min)" / "19:05 · scheduled"
function departureSubtitle(departure) {
  return mapTexts(departure.realtime ? REALTIME : SCHEDULED, (mark) => {
    const delay =
      departure.realtime && departure.delay >= 60
        ? ` (+${Math.floor(departure.delay / 60)} min)`
        : '';
    return `${departure.clock} · ${mark}${delay}`;
  });
}

function refreshButton() {
  return {
    type: 'button',
    label: TEXTS.refresh,
    icon: 'refresh-cw',
    style: 'secondary',
    action: { key: ACTIONS.REFRESH },
  };
}

function singleBoardContent(ctx, deviceId, board) {
  const ids = boardIds(ctx.gladys, board);
  const { station, title, departures, alerts } = ctx.describe(board, { limit: MAX_ROWS });
  const components = [
    { type: 'text', variant: 'heading', text: truncate(station, 40) },
    { type: 'text', variant: 'caption', text: truncate(title, 80) },
    {
      type: 'value',
      label: TEXTS.next,
      icon: 'clock',
      device_feature: ids.feature(FEATURE.NEXT_DEPARTURE),
    },
    {
      type: 'value',
      label: TEXTS.following,
      icon: 'clock',
      device_feature: ids.feature(FEATURE.FOLLOWING_DEPARTURE),
    },
  ];
  if (departures.length > 0) {
    components.push({
      type: 'card-list',
      display: 'list',
      items: departures.map((departure) => ({
        title: truncate(`→ ${departure.headsign || title}`, 60),
        subtitle: departureSubtitle(departure),
        badge: badge(departure, false),
      })),
    });
  }
  components.push({
    type: 'status',
    items:
      alerts.length > 0
        ? alerts.slice(0, 10).map((alert) => ({
            label: TEXTS.disruption,
            icon: 'alert-triangle',
            value: truncate(alertText(alert), 40),
            color: WIDGET_COLORS.WARNING,
          }))
        : [
            {
              label: departures.length > 0 ? TEXTS.disruption : TEXTS.noDeparture,
              icon: 'check-circle',
              value: TEXTS.noDisruption,
              color: WIDGET_COLORS.SUCCESS,
            },
          ],
  });
  components.push(refreshButton());
  logger.debug(`Widget content for ${deviceId}: ${departures.length} departures`);
  return components;
}

function allBoardsContent(ctx) {
  const boards = ctx.boardDevices();
  if (boards.length === 0) {
    return [
      { type: 'text', variant: 'heading', text: TEXTS.heading },
      { type: 'text', variant: 'body', text: TEXTS.empty },
    ];
  }
  const rows = boards.slice(0, MAX_ROWS).map(({ device, board }) => ({
    device,
    ...ctx.describe(board, { limit: 3 }),
  }));
  const components = [
    { type: 'text', variant: 'heading', text: TEXTS.heading },
    {
      type: 'card-list',
      display: 'list',
      items: rows.map(({ station, title, departures, alerts }) => {
        const [next] = departures;
        const item = {
          title: truncate(title, 60),
          subtitle: truncate(station, 60),
        };
        if (next) item.badge = badge(next, alerts.length > 0);
        // The detail panel lists the next departures and the disruption.
        const lines = departures.map(
          (departure) =>
            `${departure.clock} → ${departure.headsign || title}` +
            (departure.realtime ? '' : ' *'),
        );
        const description = [...lines, ...alerts.map((alert) => `⚠ ${alertText(alert, 500)}`)].join(
          '\n',
        );
        if (description) item.description = truncate(description, 2000);
        return item;
      }),
    },
  ];
  const disrupted = rows.filter(({ alerts }) => alerts.length > 0);
  if (disrupted.length > 0) {
    components.push({
      type: 'status',
      items: disrupted.slice(0, 10).map(({ title, alerts }) => ({
        label: truncate(title, 40),
        icon: 'alert-triangle',
        value: truncate(alertText(alerts[0]), 40),
        color: WIDGET_COLORS.WARNING,
      })),
    });
  }
  components.push(refreshButton());
  return components;
}

export const WIDGETS = {
  [DEPARTURES_WIDGET]: {
    async get(ctx, { settings = {} } = {}) {
      // The very first content may come before the timetable is loaded.
      await ctx.service.ensureNetwork().catch(() => {});
      let components;
      if (settings.device) {
        const board = ctx.boardOf(settings.device);
        components = board
          ? singleBoardContent(ctx, settings.device, board)
          : [{ type: 'text', variant: 'body', text: TEXTS.unknownBoard }];
      } else {
        components = allBoardsContent(ctx);
      }
      // Countdowns move every minute: the computed rows follow at this pace
      // (the tiles bound to device features are live anyway).
      return { ttl_seconds: 60, components };
    },

    async action(ctx, { actionKey }) {
      if (actionKey === ACTIONS.REFRESH) {
        await ctx.refresh({ force: true });
        return TEXTS.refreshed;
      }
      throw new Error(`Unknown widget action: ${actionKey}`);
    },
  },
};

/**
 * Freshness nudge: ask the core to re-pull every widget now (after a
 * configuration change, a reconnection, a device added or removed).
 */
export function refreshWidgets(gladys) {
  for (const key of Object.keys(WIDGETS)) {
    gladys.requestWidgetRefresh(key);
  }
}
