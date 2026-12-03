// -----------------------------------------------------------------------------
// Texts shown by the code (action messages, widget content, scene outputs),
// in the four languages of the manifest. Gladys picks the user's language in
// a multi-language object `{ en, fr, de, es }`; a scene output is a single
// string, so the scene action takes the language as a field and uses `pick`.
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];
export const DEFAULT_LANGUAGE = 'fr';

/** One language of a multi-language object, English as the fallback. */
export function pick(texts, language) {
  return texts[language] ?? texts.en;
}

// Build a multi-language object from a function of the language.
function each(build) {
  return Object.fromEntries(LANGUAGES.map((language) => [language, build(language)]));
}

const MIN = { en: 'min', fr: 'min', de: 'Min.', es: 'min' };

/** "3 min", "Now" for a departure due within the minute. */
export function minutesLabel(minutes) {
  return each((language) =>
    minutes <= 0
      ? { en: 'Now', fr: 'Imminent', de: 'Jetzt', es: 'Ahora' }[language]
      : `${minutes} ${MIN[language]}`,
  );
}

/** "scheduled" mark of a departure that is not tracked in real time. */
export const SCHEDULED = {
  en: 'scheduled',
  fr: 'théorique',
  de: 'planmäßig',
  es: 'teórico',
};

export const REALTIME = {
  en: 'real time',
  fr: 'temps réel',
  de: 'Echtzeit',
  es: 'tiempo real',
};

/**
 * One-sentence summary of a board, for a notification sent by a scene.
 * @param {string} title "Métro → Georges Braque"
 * @param {{ minutes: number, clock: string, realtime: boolean }[]} departures
 */
export function departuresSummary(title, departures) {
  const [next, following] = departures;
  if (!next) {
    return each(
      (language) =>
        ({
          en: `No upcoming departure for ${title}.`,
          fr: `Aucun départ prévu pour ${title}.`,
          de: `Keine Abfahrt geplant für ${title}.`,
          es: `No hay salidas previstas para ${title}.`,
        })[language],
    );
  }
  return each((language) => {
    const when =
      next.minutes <= 0
        ? { en: 'now', fr: 'maintenant', de: 'jetzt', es: 'ahora' }[language]
        : { en: 'in', fr: 'dans', de: 'in', es: 'en' }[language] +
          ` ${next.minutes} ${MIN[language]}`;
    const scheduled = next.realtime ? '' : `, ${SCHEDULED[language]}`;
    let sentence = `${title}: ${when} (${next.clock}${scheduled})`;
    if (language === 'fr') sentence = `${title} : ${when} (${next.clock}${scheduled})`;
    if (following) {
      const then = { en: 'then', fr: 'puis', de: 'danach', es: 'luego' }[language];
      sentence += `, ${then} ${following.minutes} ${MIN[language]}`;
    }
    return `${sentence}.`;
  });
}
