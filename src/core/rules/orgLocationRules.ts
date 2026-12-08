import type { RawDetection } from '../types';

/**
 * Deterministic rules for Organizations, Streets/Addresses (EN + DE),
 * and salutation-anchored Person names (helpful even before the ML model is loaded).
 */
export function detectOrgsLocationsAndTitledNames(text: string): RawDetection[] {
  const results: RawDetection[] = [];
  let m: RegExpExecArray | null;

  // 1. Companies with legal suffixes (DE + EN, mixed-case or ALL CAPS)
  // Uses Unicode letter classes (\p{Lu}/\p{L}) and explicit non-word lookahead instead of \b
  // so abbreviations ending with a dot (Inc., Ltd., Corp., e.V.) match cleanly!
  const companyRe =
    /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}&.'-]*(?:[ \t]+[\p{Lu}&][\p{L}\p{N}&.'-]*){0,4}[ \t]+(?:(?:GmbH|GMBH)[ \t]*&[ \t]*(?:Co\.|CO\.)[ \t]*KG|GmbH|GMBH|mbH|MBH|AG|KG|OHG|UG(?:[ \t]*\(haftungsbeschränkt\))?|e\.V\.|E\.V\.|SE|Inc\.|INC\.|Ltd\.|LTD\.|LLC|Corp\.|CORP\.|Corporation|CORPORATION|PLC|LLP)(?=$|[\s,;:!?()[\]"']|\.(?:\s|$))/gu;
  while ((m = companyRe.exec(text)) !== null) {
    results.push({
      category: 'ORGANIZATION',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:org-suffix',
      confidence: 0.94,
    });
  }

  // 2. Named institutions (Universities, Hospitals/Clinics, Institutes, Ministries, Banks, Foundations)
  // Uses [ \t] instead of \s so matches never cross line breaks.
  const institutionRe =
    /(?<![\p{L}\p{N}])(?:(?:Universität|Hochschule|Klinikum|Universitätsklinikum|Institut[ \t]+für|Ministerium[ \t]+für|Bundesministerium[ \t]+für|Stiftung)[ \t]+\p{Lu}[\p{L}-]+(?:[ \t]+\p{Lu}[\p{L}-]+){0,3}|(?:University[ \t]+of|Institute[ \t]+of|Ministry[ \t]+of|Department[ \t]+of)[ \t]+\p{Lu}[\p{L}-]+(?:[ \t]+\p{Lu}[\p{L}-]+){0,3}|\p{Lu}[\p{L}-]+(?:[ \t]+\p{Lu}[\p{L}-]+){0,2}[ \t]+(?:University|Hospital|Medical[ \t]+Center|Clinic|Bank|Institute|Foundation|Stiftung|Klinikum))(?![\p{L}\p{N}])/gu;
  while ((m = institutionRe.exec(text)) !== null) {
    results.push({
      category: 'ORGANIZATION',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:org-institution',
      confidence: 0.9,
    });
  }

  // 3. German street addresses (e.g. "Friedrichstraße 124", "Berliner Str. 12a", "Lindenallee 8, Whg. 3")
  const deStreetRe =
    /(?<![\p{L}\p{N}])\p{Lu}[\p{L}-]*(?:straße|strasse|str\.|weg|allee|platz|ring|damm|gasse|ufer|chaussee)[ \t]+\d{1,4}[a-zA-Z]?(?:,?[ \t]+(?:Whg\.?|Wohnung|Apt\.?)[ \t]*[A-Za-z0-9-]+)?(?![\p{L}\p{N}])/giu;
  while ((m = deStreetRe.exec(text)) !== null) {
    if (!/^\p{Lu}/u.test(m[0])) continue;
    results.push({
      category: 'LOCATION',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:address-de',
      confidence: 0.93,
    });
  }

  // 4. German PLZ + City (e.g. "10117 Berlin", "80331 München", "Bad Homburg")
  // Uses [ \t-] instead of [\s-] so it NEVER swallows the first word of the next line.
  const dePlzCityRe =
    /(?<![\p{L}\p{N}])(?:0[1-9]|[1-9]\d)\d{3}[ \t]+\p{Lu}\p{Ll}+(?:[ \t-]\p{Lu}\p{Ll}+)?(?![\p{L}\p{N}])/gu;
  while ((m = dePlzCityRe.exec(text)) !== null) {
    results.push({
      category: 'LOCATION',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:plz-city-de',
      confidence: 0.91,
    });
  }

  // 5. English street addresses (e.g. "221B Baker Street", "742 Evergreen Terrace", "819 Oak Ave, Apt 4B")
  const enStreetRe =
    /(?<![\p{L}\p{N}])\d{1,5}[A-Z]?[ \t]+\p{Lu}[\p{L}'-]+(?:[ \t]+\p{Lu}[\p{L}'-]+){0,2}[ \t]+(?:Street|St\.|Avenue|Ave\.?|Road|Rd\.|Boulevard|Blvd\.?|Drive|Dr\.|Lane|Ln\.|Terrace|Way|Court|Ct\.|Place|Pl\.)(?:,?[ \t]+(?:Apt\.?|Apartment|Suite|Ste\.?|Unit|#)[ \t]*[A-Za-z0-9-]+)?(?=$|[\s,;:!?()[\]"']|\.(?:\s|$))/gu;
  while ((m = enStreetRe.exec(text)) !== null) {
    results.push({
      category: 'LOCATION',
      text: m[0],
      start: m.index,
      end: m.index + m[0].length,
      source: 'rule',
      detector: 'rule:address-en',
      confidence: 0.92,
    });
  }

  // 6. Salutation-anchored Person names (catches "Herr Dr. Lukas Weber", "Ms. Sarah Jenkins", "Prof. Elena Rostova")
  const titledNameRe =
    /(?<![\p{L}\p{N}])(?:Mr\.|Mrs\.|Ms\.|Miss|Mx\.|Herrn|Herr|Frau|Dr\.|Prof\.)[ \t]+(?:(?:Dr\.|Prof\.)[ \t]+)?(\p{Lu}\p{Ll}[\p{L}'-]*(?:[ \t]+(?:von|van|de|der|zu)[ \t]+)?(?:[ \t]+\p{Lu}\p{Ll}[\p{L}'-]*)?)(?![\p{L}\p{N}])/gu;
  while ((m = titledNameRe.exec(text)) !== null) {
    const namePart = m[1].trim();
    if (/^(?:med|rer|nat|phil|jur|ing)$/i.test(namePart)) continue;
    const start = m.index + m[0].lastIndexOf(namePart);
    results.push({
      category: 'PERSON',
      text: namePart,
      start,
      end: start + namePart.length,
      source: 'rule',
      detector: 'rule:name-salutation',
      confidence: 0.88,
    });
  }

  // 7. Bylines, author credits, email headers, and formal letter sign-offs (EN + DE)
  // Catches "Von Daniel Haas", "Von\nDaniel Haas", "By Sarah Jenkins", "From: Elena Rostova",
  // "To: Thomas Richter", "Mit freundlichen Grüßen,\nSabine Hoffmann", "Best regards,\nElena Rostova".
  const NON_PERSON_WORDS = new Set([
    'The', 'Der', 'Die', 'Das', 'Ein', 'Eine', 'Einen', 'Einer', 'Dem', 'Den', 'Des',
    'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
    'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag',
    'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
    'Januar', 'Februar', 'März', 'Mai', 'Juni', 'Juli', 'Oktober', 'Dezember',
    'Default', 'Design', 'Email', 'Phone', 'Address', 'Adresse', 'Subject', 'Betreff',
    'Date', 'Datum', 'Building', 'Access', 'Valid', 'Staff', 'Credential', 'Onboarding',
    'Notes', 'Quarterly', 'Sync', 'Budget', 'Review', 'Anfang', 'Herzen', 'Zeit',
    'Konto', 'Anfrage', 'Hotline', 'Kundenservice', 'Sachbearbeitung', 'Unterlagen',
    'Berlin', 'Munich', 'München', 'Hamburg', 'Frankfurt', 'Köln', 'Germany', 'Deutschland',
    'GmbH', 'Inc', 'Ltd', 'Corp', 'LLC', 'Logistics', 'Systems', 'Medical', 'Center',
  ]);

  const isPlausibleFullName = (candidate: string, trailingText: string): boolean => {
    const tokens = candidate.split(/\s+/).filter(Boolean);
    if (tokens.length < 2 || tokens.length > 3) return false;
    // Do not swallow company names like "Apex Logistics GmbH"
    if (/^[ \t]+(?:GmbH|GMBH|AG|KG|SE|Inc\.?|Ltd\.?|LLC|Corp\.?|University|Hospital|Klinikum)\b/.test(trailingText)) {
      return false;
    }
    for (const tok of tokens) {
      if (tok === 'von' || tok === 'van' || tok === 'de' || tok === 'der' || tok === 'zu') {
        continue;
      }
      if (NON_PERSON_WORDS.has(tok)) return false;
    }
    return true;
  };

  const bylineNameRe =
    /(?<![\p{L}\p{N}])(?:(?:Von|By|Text[ \t]+von|Photo[ \t]+by|Signed[ \t]+by)(?::?[ \t]+|:?[ \t]*\n[ \t]*)|(?:Author|Autor|Autorin|Verfasser|Verfasserin|Foto|From|To|Name|Kontakt|Contact|An):[ \t]*(?:\n[ \t]*)?|(?:Mit[ \t]+freundlichen[ \t]+Grüßen|Viele[ \t]+Grüße|Beste[ \t]+Grüße|Herzliche[ \t]+Grüße|Best[ \t]+regards|Kind[ \t]+regards|Warm[ \t]+regards|Sincerely|Yours[ \t]+sincerely)[, \t]*\n+[ \t]*)(\p{Lu}\p{Ll}[\p{L}'-]{1,22}(?:[ \t]+(?:von|van|de|der|zu))?[ \t]+\p{Lu}\p{Ll}[\p{L}'-]{1,22})(?![\p{L}\p{N}])/gu;

  while ((m = bylineNameRe.exec(text)) !== null) {
    const namePart = m[1].trim();
    const start = m.index + m[0].lastIndexOf(namePart);
    const end = start + namePart.length;
    if (!isPlausibleFullName(namePart, text.slice(end, end + 24))) continue;
    results.push({
      category: 'PERSON',
      text: namePart,
      start,
      end,
      source: 'rule',
      detector: 'rule:name-byline',
      confidence: 0.87,
    });
  }

  // 8. Chat sender lines with adjacent timestamp ("Marcus Weber 10:14AM", "Priya Nair 14:32")
  const chatSenderRe =
    /(?:^|\n)[ \t]*(\p{Lu}\p{Ll}[\p{L}'-]{1,22}[ \t]+\p{Lu}\p{Ll}[\p{L}'-]{1,22})[ \t]+(?:\d{1,2}:\d{2}(?:[ \t]?[AP]M)?|Yesterday|Heute|Gestern)\b/gmu;
  while ((m = chatSenderRe.exec(text)) !== null) {
    const namePart = m[1].trim();
    const start = m.index + m[0].indexOf(namePart);
    const end = start + namePart.length;
    if (!isPlausibleFullName(namePart, text.slice(end, end + 24))) continue;
    results.push({
      category: 'PERSON',
      text: namePart,
      start,
      end,
      source: 'rule',
      detector: 'rule:name-byline',
      confidence: 0.86,
    });
  }

  // 9. Standalone/short-context EN+DE unambiguous First Name + Title-Case Surname
  // Catches untitled names on video-call badges, chat headers, and article bylines
  // (e.g. "Lukas Becker", "Marcus Weber", "Daniel Haas", "Hannah Vogel") where a neural
  // model lacks surrounding sentence context. Strictly excludes ambiguous words/months.
  const COMMON_GIVEN_NAMES = new Set([
    // German & English male
    'Daniel', 'Lukas', 'Lucas', 'Marcus', 'Markus', 'Thomas', 'Michael', 'Stefan', 'Stephan',
    'Christian', 'Tobias', 'Andreas', 'Martin', 'Sebastian', 'Matthias', 'Philipp', 'Philip',
    'Patrick', 'Kevin', 'Dennis', 'Simon', 'Fabian', 'Moritz', 'Julian', 'Niklas', 'Benjamin',
    'Alexander', 'Oliver', 'Dominik', 'Marco', 'Marcel', 'Sven', 'Björn', 'Dirk', 'Jörg',
    'Ralf', 'Uwe', 'Bernd', 'Holger', 'Thorsten', 'Heiko', 'Jens', 'Karsten', 'Peter', 'Hans',
    'Klaus', 'Wolfgang', 'Jürgen', 'Dieter', 'Werner', 'Manfred', 'Günter', 'Helmut', 'Rainer',
    'Florian', 'Jonas', 'Felix', 'Paul', 'Leon', 'Maximilian', 'Noah', 'Elias', 'David',
    'James', 'Robert', 'John', 'William', 'Richard', 'Joseph', 'Charles', 'Christopher',
    'Matthew', 'Anthony', 'Donald', 'Steven', 'Andrew', 'Kenneth', 'Joshua', 'Brian', 'George',
    'Edward', 'Ronald', 'Timothy', 'Jason', 'Jeffrey', 'Ryan', 'Jacob', 'Gary', 'Nicholas',
    'Eric', 'Jonathan', 'Stephen', 'Justin', 'Scott', 'Brandon', 'Samuel', 'Gregory', 'Raymond',
    'Tyler', 'Aaron', 'Adam', 'Nathan', 'Henry', 'Douglas', 'Zachary', 'Kyle', 'Walter',
    'Ethan', 'Jeremy', 'Keith', 'Sean', 'Carl', 'Arthur', 'Dylan', 'Kenji', 'Alex', 'Henrik',
    // German & English female
    'Hannah', 'Hanna', 'Clara', 'Klara', 'Elena', 'Sabine', 'Katrin', 'Kathrin', 'Katharina',
    'Anna', 'Julia', 'Laura', 'Lisa', 'Sophie', 'Sophia', 'Emma', 'Mia', 'Lena', 'Johanna',
    'Marie', 'Maria', 'Franziska', 'Anja', 'Tanja', 'Silke', 'Heike', 'Monika', 'Ursula',
    'Gabriele', 'Karin', 'Renate', 'Ingrid', 'Brigitte', 'Barbara', 'Eva', 'Martina', 'Bettina',
    'Simone', 'Britta', 'Anke', 'Ulrike', 'Kirsten', 'Sonja', 'Manuela', 'Daniela', 'Verena',
    'Carolin', 'Miriam', 'Alina', 'Jana', 'Kerstin', 'Petra', 'Andrea', 'Claudia', 'Susanne',
    'Birgit', 'Stefanie', 'Nicole', 'Sandra', 'Melanie', 'Nadine', 'Kristina', 'Christina',
    'Vanessa', 'Jessica', 'Jennifer', 'Michelle', 'Nina', 'Sarah', 'Emily', 'Olivia', 'Chloe',
    'Rachel', 'Rebecca', 'Megan', 'Lauren', 'Ashley', 'Amanda', 'Stephanie', 'Heather', 'Amy',
    'Melissa', 'Elizabeth', 'Catherine', 'Margaret', 'Patricia', 'Linda', 'Susan', 'Karen',
    'Nancy', 'Helen', 'Donna', 'Carol', 'Ruth', 'Sharon', 'Kimberly', 'Deborah', 'Dorothy',
    'Priya', 'Sofia', 'Maren', 'Lina', 'Nora', 'Paula', 'Amelie', 'Charlotte', 'Lea',
  ]);

  const givenSurnameRe =
    /(?<![\p{L}\p{N}])(\p{Lu}\p{Ll}[\p{L}'-]{1,18})[ \t]+((?:(?:von|van|de|der|zu)[ \t]+)?\p{Lu}\p{Ll}[\p{L}'-]{1,22})(?![\p{L}\p{N}])/gu;
  while ((m = givenSurnameRe.exec(text)) !== null) {
    const first = m[1];
    if (!COMMON_GIVEN_NAMES.has(first)) continue;
    const fullName = `${first} ${m[2]}`;
    const start = m.index;
    const end = start + m[0].length;
    if (!isPlausibleFullName(fullName, text.slice(end, end + 24))) continue;
    results.push({
      category: 'PERSON',
      text: m[0],
      start,
      end,
      source: 'rule',
      detector: 'rule:name-known-first',
      confidence: 0.85,
    });
  }

  return results;
}
