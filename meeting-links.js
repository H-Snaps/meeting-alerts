// Finds a meeting's join link (Teams, Google Meet, Zoom or Webex) in the
// event's own data. Pure, with no browser APIs, so it can be tested in Node.

const MEETING_SERVICES = [
  {
    name: "Teams",
    joinLabel: "Join Teams meeting",
    pattern: /^https:\/\/teams\.(microsoft|live)\.com\/(l\/meetup-join|meet)\//i,
  },
  {
    name: "Google Meet",
    joinLabel: "Join Google Meet",
    pattern: /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/i,
  },
  {
    name: "Zoom",
    joinLabel: "Join Zoom meeting",
    pattern: /^https:\/\/([a-z0-9-]+\.)*(zoom\.us|zoomgov\.com)\/(j|my)\//i,
  },
  {
    name: "Webex",
    joinLabel: "Join Webex meeting",
    pattern: /^https:\/\/([a-z0-9-]+\.)*webex\.com\/(meet\/|.*\/j\.php\?MTID=|wbxmjs\/joinservice\/)/i,
  },
];

// Stops at characters that can't be part of a bare link in text or HTML.
const LINK_PATTERN = /https?:\/\/[^\s"'<>()[\]{}]+/gi;
// Sentence punctuation that often follows a link in text.
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?]+$/;
const SAFE_LINKS_HOST_SUFFIX = ".safelinks.protection.outlook.com";
const SAFE_LINKS_TARGET_PARAMETER = "url";
const HTML_ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
const HTML_ENTITY_PATTERN = /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi;
const HEXADECIMAL = 16;
const DECIMAL = 10;

function decodeHtmlEntities(html) {
  return html.replace(HTML_ENTITY_PATTERN, (entity, name) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      return String.fromCodePoint(parseInt(name.slice(2), HEXADECIMAL));
    }
    if (name.startsWith("#")) {
      return String.fromCodePoint(parseInt(name.slice(1), DECIMAL));
    }
    return HTML_ENTITIES[name.toLowerCase()] ?? entity;
  });
}

// Microsoft Safe Links wrap the real address in their "url" parameter.
function unwrapSafeLink(link) {
  try {
    const parsed = new URL(link);
    if (parsed.hostname.endsWith(SAFE_LINKS_HOST_SUFFIX)) {
      return parsed.searchParams.get(SAFE_LINKS_TARGET_PARAMETER) ?? link;
    }
  } catch {
    // Not a valid URL; it just won't match any service.
  }
  return link;
}

function findLinksInText(text) {
  return (text.match(LINK_PATTERN) ?? []).map((link) =>
    link.replace(TRAILING_PUNCTUATION_PATTERN, "")
  );
}

function matchMeetingService(link) {
  const url = unwrapSafeLink(link);
  const service = MEETING_SERVICES.find((candidate) => candidate.pattern.test(url));
  return service ? { service: service.name, joinLabel: service.joinLabel, url } : null;
}

// Looks in order of reliability: Owl's Teams URL, conference properties,
// location, then the description. Returns { service, joinLabel, url } or null.
export function findMeetingLink({
  teamsMeetingUrl = "",
  conferenceUrls = [],
  location = "",
  descriptionHtml = "",
  descriptionText = "",
}) {
  const candidateLinks = [
    teamsMeetingUrl,
    ...conferenceUrls,
    ...findLinksInText(location),
    ...findLinksInText(decodeHtmlEntities(descriptionHtml)),
    ...findLinksInText(descriptionText),
  ].filter((link) => link);

  for (const link of candidateLinks) {
    const meetingLink = matchMeetingService(link);
    if (meetingLink) {
      return meetingLink;
    }
  }
  return null;
}
