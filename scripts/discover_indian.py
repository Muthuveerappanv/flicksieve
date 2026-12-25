"""Discover Indian films from the reviewers the user trusts.

Ranking is driven by REVIEWER CONSENSUS -- how many trusted critics chose to
review a film -- not by crowd rating aggregates. IMDb and Letterboxd scores
are fetched for display only and never filter or rank results, because a
measured 38% of films covered by trusted reviewers have no Letterboxd entry
at all.

Usage:
    discover_indian.py [window_days] [languages] [min_rating] [min_critics] [include_youtube]

    window_days      only reviews newer than this or preset 3m/6m (default: 90)
    languages        comma-separated languages to include (default: all)
    min_rating       minimum average critic star rating 0-5 (default: none)
    min_critics      minimum distinct critics per film (default: 1)
    include_youtube  "true" to also scrape trusted YouTube channels (default: false)

Prints a single JSON object on stdout.
"""
import html as html_lib
import json
import math
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from urllib.parse import urlparse

from _http import get_thread_session, get_with_retry

# Plain urllib FAILS to resolve YouTube handles; browser TLS impersonation is required.
IMPERSONATE = "chrome"
REQUEST_HEADERS = {"Accept-Language": "en-US,en;q=0.9"}

MONTH_MAP = {
    m: i
    for i, m in enumerate(
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
         "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        start=1,
    )
}

CRITIC_FEEDS = {
    "The Hindu": "https://www.thehindu.com/entertainment/movies/feeder/default.rss",
    "Indian Express": "https://indianexpress.com/section/entertainment/feed/",
    "Hindustan Times": "https://www.hindustantimes.com/feeds/rss/entertainment/rssfeed.xml",
    "NDTV": "https://feeds.feedburner.com/ndtvmovies-latest",
}

# Handpicked for CREDIBILITY: bylined critics, editorial standards, regional depth.
# Every template, pattern and rating strategy below was verified live 2026-09-05.
#   tier "A" = machine-readable star rating verified
#   tier "B" = credible coverage, rating often absent
CRITIC_SITES = {
    "The Indian Express": {
        "template": "https://indianexpress.com/section/entertainment/movie-review/page/{page}/",
        "link_pattern": r'href="(https://indianexpress\.com/article/entertainment/[^"#?]*review[^"#?]*?)"',
        "max_pages": 12,
        "tier": "A",
        "default_language": None,
        "rating": "jsonld",
    },
    "123Telugu": {
        "template": "https://www.123telugu.com/mnews/category/reviews/page/{page}",
        "link_pattern": r'href="(https://www\.123telugu\.com/reviews/[^"#?]+\.html)"',
        "max_pages": 12,
        "tier": "A",
        "default_language": "Telugu",
        "rating": "text",
    },
    "Bollywood Hungama": {
        "template": "https://www.bollywoodhungama.com/movie-reviews/page/{page}/",
        "link_pattern": r'href="(https://www\.bollywoodhungama\.com/movie/[^"#?]*critic-review[^"#?]*)"',
        "max_pages": 8,
        "tier": "A",
        "default_language": "Hindi",
        "rating": "jsonld",
    },
    "NDTV": {
        # No working pagination -- page 1 only, still worth 21 rated reviews.
        "template": "https://www.ndtv.com/entertainment/movie-reviews",
        "link_pattern": r'href="(https://www\.ndtv\.com/entertainment/[^"#?]*review[^"#?]*)"',
        "max_pages": 1,
        "tier": "A",
        "default_language": None,
        "rating": "jsonld",
    },
    "News18": {
        "template": "https://www.news18.com/movies/movie-reviews/page-{page}/",
        "link_pattern": r'href="(https://www\.news18\.com/movies/[^"#?]*review[^"#?]*)"',
        "max_pages": 6,
        "tier": "B",
        "default_language": None,
        "rating": "jsonld",
    },
    "MovieCrow": {
        "template": "https://www.moviecrow.com/Reviews",
        "link_pattern": r'href="(/News/\d+/[^"#?]*review[^"#?]*)"',
        "base_url": "https://www.moviecrow.com",
        "max_pages": 1,
        "tier": "A",
        "default_language": None,
        "rating": "text",
    },
    "OnManorama": {
        "template": "https://www.onmanorama.com/entertainment/movie-reviews.html",
        "link_pattern": r'href="(/entertainment/movie-reviews/\d{4}/\d{2}/\d{2}/[^"#?]+\.html)"',
        "base_url": "https://www.onmanorama.com",
        "max_pages": 1,
        "tier": "B",
        "default_language": "Malayalam",
        "rating": "none",
    },
    "Times of India (Tamil)": {
        "template": "https://timesofindia.indiatimes.com/entertainment/tamil/movie-reviews",
        "link_pattern": r'href="(/entertainment/tamil/movie-reviews/[^"#?]+/movie-review/\d+\.cms)"',
        "base_url": "https://timesofindia.indiatimes.com",
        "max_pages": 1,
        "tier": "A",
        "default_language": "Tamil",
        "rating": "jsonld",
    },
    "Times of India (Telugu)": {
        "template": "https://timesofindia.indiatimes.com/entertainment/telugu/movie-reviews",
        "link_pattern": r'href="(/entertainment/telugu/movie-reviews/[^"#?]+/movie-review/\d+\.cms)"',
        "base_url": "https://timesofindia.indiatimes.com",
        "max_pages": 1,
        "tier": "A",
        "default_language": "Telugu",
        "rating": "jsonld",
    },
    "Times of India (Malayalam)": {
        "template": "https://timesofindia.indiatimes.com/entertainment/malayalam/movie-reviews",
        "link_pattern": r'href="(/entertainment/malayalam/movie-reviews/[^"#?]+/movie-review/\d+\.cms)"',
        "base_url": "https://timesofindia.indiatimes.com",
        "max_pages": 1,
        "tier": "A",
        "default_language": "Malayalam",
        "rating": "jsonld",
    },
    "Times of India (Hindi)": {
        "template": "https://timesofindia.indiatimes.com/entertainment/hindi/movie-reviews",
        "link_pattern": r'href="(/entertainment/hindi/movie-reviews/[^"#?]+/movie-review/\d+\.cms)"',
        "base_url": "https://timesofindia.indiatimes.com",
        "max_pages": 1,
        "tier": "A",
        "default_language": "Hindi",
        "rating": "jsonld",
    },
}

# Cinema Express has NO star ratings (verified) but excellent language-tagged
# archive coverage via daily sitemaps. Used for corroboration only.
CINEMA_EXPRESS_SITEMAP = "https://www.cinemaexpress.com/sitemap/sitemap-daily-{date}.xml"

LANGUAGE_KEYWORDS = {
    "Tamil": r"\btamil\b|\bkollywood\b",
    "Telugu": r"\btelugu\b|\btollywood\b",
    "Malayalam": r"\bmalayalam\b|\bmollywood\b",
    "Hindi": r"\bhindi\b|\bbollywood\b",
    "Kannada": r"\bkannada\b|\bsandalwood\b",
    "English": r"\benglish\b|\bhollywood\b",
}

WINDOW_PRESETS = {"3m": 90, "6m": 180}

REVIEW_WORD = re.compile(r"\breview\b", re.I)

# Weights: reviewer count dominates by design.
W_REVIEWER = 3.0
W_REACH = 1.0
W_CRITIC = 0.5
W_RECENCY = 0.5


# Qualifiers that sit between the film name and the word "review".
_QUALIFIER = r"(?:Malayalam\s+|Tamil\s+|Telugu\s+|Hindi\s+|Kannada\s+)?(?:Version\s+)?(?:First\s+Half\s+|Quick\s+)?(?:\b(?:The|A|An)\s+)?(?:Movie\s+|Film\s+|Web\s+Series\s+|Series\s+)?"


def strip_possessive(title):
    """Strip a leading possessive person-name prefix from a title.

    E.g. "Suriya's Vishwanath And Sons" -> "Vishwanath And Sons".
    Preserves mid-title apostrophes like "I'm Game".
    """
    if not title:
        return title
    m = re.match(r"^(.{3,30}?)\s*['\u2019]s\s+(.+)$", title)
    if m:
        return m.group(2).strip()
    return title


def film_title_from_review(video_title):
    """'IMMORTAL Review - GV Prakash' -> 'IMMORTAL'. None if not a review."""
    if not video_title or not REVIEW_WORD.search(video_title):
        return None
    m_quoted = re.match(r"^['\"]([^'\"]+)['\"]\s*:\s+", video_title)
    if m_quoted:
        head = m_quoted.group(1)
    else:
        head = re.split(rf"\s*{_QUALIFIER}Review\b", video_title, maxsplit=1, flags=re.I)[0]
    head = head.strip(" -|:\u2013\u2014")
    head = re.sub(r"(?<=\S)\s+\b(?:the|a|an)\b$", "", head, flags=re.I).strip(" -|:\u2013\u2014")
    head = strip_possessive(head)
    if head.startswith(("'", '"')) and head.endswith(("'", '"')) and len(head) > 2:
        head = head[1:-1].strip()
    return head or None


def normalize_title(title):
    """Join key: casing, punctuation and '&'/'and' differences collapse."""
    if not title:
        return ""
    text = title.lower().replace("&", " and ")
    return re.sub(r"[^a-z0-9]", "", text)


_UNIT_DAYS = {"day": 1, "week": 7, "month": 30, "year": 365, "hour": 0, "minute": 0, "second": 0}


def parse_view_count(text):
    """'416K views' -> 416000."""
    if not text:
        return None
    m = re.search(r"([\d.]+)\s*([KMB])?\s*views", text, re.I)
    if not m:
        return None
    value = float(m.group(1))
    suffix = (m.group(2) or "").upper()
    return int(value * {"K": 1_000, "M": 1_000_000, "B": 1_000_000_000}.get(suffix, 1))


def parse_relative_date(text):
    """'2 weeks ago' -> 14 (days)."""
    if not text:
        return None
    m = re.search(r"(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago", text, re.I)
    if not m:
        return None
    return int(m.group(1)) * _UNIT_DAYS[m.group(2).lower()]


def _fetch(url, timeout=30, retries=3):
    try:
        session = get_thread_session(impersonate=IMPERSONATE, use_curl_cffi=True)
        r = get_with_retry(
            url,
            session=session,
            headers=REQUEST_HEADERS,
            timeout=timeout,
            retries=retries,
            backoff=0.8,
        )
        if r.status_code == 200:
            return r.text
    except Exception:
        return None
    return None


def extract_initial_data(html):
    """Pull ytInitialData out of the page.

    It is NOT in <script id="yt-initial-data"> and NOT in `var ytInitialData =`.
    YouTube assigns it inside an anonymous nonce script, so locate the
    assignment and brace-match to the closing bracket. Regex-to-`;</script>`
    returns nothing.
    """
    if not html:
        return None
    for m in re.finditer(r"ytInitialData['\"]?\]?\s*=\s*(\{)", html):
        start = m.start(1)
        depth, i, in_str, esc = 0, start, False, False
        while i < len(html):
            c = html[i]
            if in_str:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    in_str = False
            else:
                if c == '"':
                    in_str = True
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        try:
                            return json.loads(html[start:i + 1])
                        except Exception:
                            break
            i += 1
    return None


def harvest_videos(node, out=None):
    """Collect videos from BOTH renderer formats.

    Channel pages now use `lockupViewModel`; `videoRenderer` is the legacy
    shape still seen elsewhere. Handle both or you get zero results.
    """
    if out is None:
        out = []
    if isinstance(node, dict):
        lockup = node.get("lockupViewModel")
        if isinstance(lockup, dict):
            video_id = lockup.get("contentId")
            meta = (lockup.get("metadata") or {}).get("lockupMetadataViewModel") or {}
            title = (meta.get("title") or {}).get("content")
            rows = []
            content_meta = (meta.get("metadata") or {}).get("contentMetadataViewModel") or {}
            for row in content_meta.get("metadataRows", []):
                for part in row.get("metadataParts", []):
                    text = (part.get("text") or {}).get("content")
                    if text:
                        rows.append(text)
            if video_id and title:
                out.append({"videoId": video_id, "title": title, "meta": rows})

        legacy = node.get("videoRenderer")
        if isinstance(legacy, dict):
            video_id = legacy.get("videoId")
            title_obj = legacy.get("title") or {}
            title = "".join(r.get("text", "") for r in title_obj.get("runs", [])) or title_obj.get("simpleText")
            if video_id and title:
                rows = [
                    (legacy.get("viewCountText") or {}).get("simpleText"),
                    (legacy.get("publishedTimeText") or {}).get("simpleText"),
                ]
                out.append({"videoId": video_id, "title": title, "meta": [r for r in rows if r]})

        for value in node.values():
            harvest_videos(value, out)
    elif isinstance(node, list):
        for value in node:
            harvest_videos(value, out)
    return out


def scrape_channel(handle, max_age_days=60):
    """Return review videos for one channel. Never raises."""
    html = _fetch(f"https://www.youtube.com/{handle}/videos")
    data = extract_initial_data(html)
    if not data:
        return []

    reviews, seen = [], set()
    for video in harvest_videos(data):
        if video["videoId"] in seen:
            continue
        seen.add(video["videoId"])

        film = film_title_from_review(video["title"])
        if not film:
            continue

        meta_text = " | ".join(video["meta"])
        age_days = parse_relative_date(meta_text)
        if age_days is not None and age_days > max_age_days:
            continue

        reviews.append({
            "reviewer": handle,
            "film": film,
            "filmKey": normalize_title(film),
            "videoId": video["videoId"],
            "videoTitle": video["title"],
            "url": f"https://www.youtube.com/watch?v={video['videoId']}",
            "views": parse_view_count(meta_text),
            "ageDays": age_days,
        })
    return reviews


def _feed_items(xml):
    items = []
    for block in re.findall(r"<item>(.*?)</item>", xml or "", re.S):
        title = re.search(r"<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</title>", block, re.S)
        link = re.search(r"<link>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</link>", block, re.S)
        if title and link:
            items.append((title.group(1).strip(), link.group(1).strip()))
    return items


def extract_star_rating(html):
    """Pull a 0-5 critic rating from an article. JSON-LD first, text second.

    Values above 5 are rejected: a live text-pattern false positive returned
    7 from unrelated copy.
    """
    if not html:
        return None
    for m in re.finditer(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S):
        for candidate in re.findall(r'"ratingValue"\s*:\s*"?([\d.]+)"?', m.group(1)):
            try:
                value = float(candidate)
            except ValueError:
                continue
            if 0 < value <= 5:
                return value
    m = re.search(r"(\d(?:\.\d)?)\s*(?:out of\s*5|/\s*5)", html, re.I)
    if m:
        value = float(m.group(1))
        if 0 < value <= 5:
            return value
    return None


_JSONLD_RE = re.compile(
    r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', re.S | re.I
)


def _valid_star(value):
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if 0 < num <= 5 else None


def extract_review_rating(html):
    r"""Pull a 0-5 critic star rating. Four strategies, strictest first.

    NEVER use a bare r'(\d)/5' regex: it matches minified CSS such as
    `grid-column:1/5` and silently reports 1.0 for every article.
    """
    if not html:
        return None

    # 1. JSON-LD, only inside a genuine review block.
    for match in _JSONLD_RE.finditer(html):
        blob = match.group(1)
        if '"Review"' in blob or "reviewRating" in blob or "aggregateRating" in blob:
            for candidate in re.findall(r'"ratingValue"\s*:\s*"?([\d.]+)"?', blob):
                star = _valid_star(candidate)
                if star is not None:
                    return star

    # 2. Bare "rating": N JSON key (Hindustan Times).
    match = re.search(r'"rating"\s*:\s*"?([\d.]+)"?\s*[,}]', html)
    if match:
        star = _valid_star(match.group(1))
        if star is not None:
            return star

    # 3. Microdata.
    match = re.search(r'itemprop="ratingValue"[^>]*content="([\d.]+)"', html)
    if match:
        star = _valid_star(match.group(1))
        if star is not None:
            return star

    # 4. Visible text, anchored to the word "Rating" (123Telugu).
    match = re.search(r"Rating[^0-9]{0,24}([\d](?:\.\d+)?)\s*/\s*5", html, re.I)
    if match:
        return _valid_star(match.group(1))

    return None


def detect_language(url, headline, outlet_default, html=None):
    """URL path wins, then headline keywords, then outlet default, then page content."""
    path = urlparse(url or "").path.lower() if "://" in (url or "") else (url or "").lower()
    for language, pattern in LANGUAGE_KEYWORDS.items():
        if re.search(pattern, path):
            return language

    headline_lower = (headline or "").lower()
    for language, pattern in LANGUAGE_KEYWORDS.items():
        if re.search(pattern, headline_lower):
            return language

    m = re.search(r"\(([A-Za-z]+)\)", headline or "")
    if m:
        cand = m.group(1).title()
        if cand in LANGUAGE_KEYWORDS and cand != outlet_default:
            return cand

    if outlet_default:
        return outlet_default

    if html:
        title_m = re.search(r"<title>([^<]+)</title>", html, re.I)
        if title_m:
            title_text = title_m.group(1).lower()
            for language, pattern in LANGUAGE_KEYWORDS.items():
                if re.search(pattern, title_text):
                    return language
        sel_m = re.search(r"""value=['"](tamil|telugu|malayalam|hindi|kannada)['"][^>]*selected""", html, re.I)
        if sel_m:
            return sel_m.group(1).title()
        mov_m = re.search(r"""/movie/\d+/[^"'#?]+-(tamil|malayalam|telugu|hindi|kannada)-movie""", html, re.I)
        if mov_m:
            return mov_m.group(1).title()
        cat_m = re.search(r"""(?:category/reviews/|"name"\s*:\s*")([A-Za-z]+)\s+Movie\s+Reviews?""", html, re.I)
        if cat_m:
            cand = cat_m.group(1).title()
            if cand in LANGUAGE_KEYWORDS:
                return cand

    return None


def _article_date(html, url):
    """Best-effort publish date as YYYY-MM-DD."""
    for pattern in (
        r'"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})',
        r'property="article:published_time"\s+content="(\d{4}-\d{2}-\d{2})',
    ):
        match = re.search(pattern, html or "")
        if match:
            return match.group(1)
    match = re.search(r"PUBLISHED DATE\s*:\s*(\d{1,2})/(\w{3})/(\d{4})", html or "", re.I)
    if match:
        month = MONTH_MAP.get(match.group(2).title())
        if month:
            return f"{match.group(3)}-{month:02d}-{int(match.group(1)):02d}"
    match = re.search(r"/(\d{4})/(\w{3})/(\d{2})/", url or "")
    if match:
        month = MONTH_MAP.get(match.group(2).title())
        if month:
            return f"{match.group(1)}-{month:02d}-{int(match.group(3)):02d}"
    return None


def clean_headline(headline):
    """Unescape entities, strip HTML tags and pseudo-tags, collapse whitespace.

    Apostrophes survive ("Dulquer's" stays "Dulquer's").
    """
    if not headline:
        return ""
    text = html_lib.unescape(headline)
    text = text.replace("\u2018", "'").replace("\u2019", "'")
    text = text.replace("\u201c", '"').replace("\u201d", '"')
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"['\"]/?i['\"]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def resolve_link(link, base_url=""):
    """Join relative link starting with '/' to base_url; leave absolute links untouched."""
    if link and link.startswith("/"):
        return f"{base_url}{link}"
    return link


def _fetch_article(args):
    outlet, config, url = args
    html = _fetch(url, timeout=20, retries=1)
    if not html:
        return None

    headline = ""
    match = re.search(r'<meta property="og:title" content="([^"]+)"', html)
    if match:
        headline = clean_headline(match.group(1))

    film = film_title_from_review(headline) or film_title_from_review(
        url.rstrip("/").rsplit("/", 1)[-1].replace("-", " ")
    )
    if not film:
        return None

    stars = None if config.get("rating") == "none" else extract_review_rating(html)

    return {
        "reviewer": outlet,
        "tier": config["tier"],
        "source": "web",
        "film": film,
        "filmKey": normalize_title(film),
        "url": url,
        "headline": headline,
        "stars": stars,
        "language": detect_language(url, headline, config.get("default_language"), html=html),
        "date": _article_date(html, url),
    }


def scrape_critic_site(outlet, config, window_days=90, workers=4, _raise_on_fetch_error=False):
    """Collect reviews from one outlet's paginated section."""
    urls = []
    seen_urls = set()
    base_url = config.get("base_url", "")
    for page in range(1, config["max_pages"] + 1):
        target = config["template"].format(page=page)
        html = _fetch(target, timeout=25, retries=2)
        if not html:
            if page == 1 and _raise_on_fetch_error:
                raise RuntimeError(f"Failed to fetch listing page for {outlet}: {target}")
            break
        found = re.findall(config["link_pattern"], html)
        new = []
        for raw_u in found:
            u = resolve_link(raw_u, base_url)
            if u not in seen_urls:
                seen_urls.add(u)
                new.append(u)
        if not new:
            break          # pagination exhausted or repeating
        urls.extend(new)
        time.sleep(0.25)

    cutoff = (date.today() - timedelta(days=window_days)).isoformat()
    reviews = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for entry in pool.map(_fetch_article, [(outlet, config, u) for u in urls]):
            if entry and (entry["date"] is None or entry["date"] >= cutoff):
                reviews.append(entry)
    return reviews


def scrape_all_critic_sites(window_days=90, languages=None, outlets=None):
    """Scrape every configured outlet. Returns (reviews, failed_outlets).

    Only actual HTTP/parse failures are added to failed_outlets; an outlet that
    returns a valid listing page with zero matching reviews is NOT treated as failed.
    """
    selected = outlets or list(CRITIC_SITES)
    reviews, failed = [], []

    def one(name):
        try:
            return name, scrape_critic_site(
                name, CRITIC_SITES[name], window_days, workers=4, _raise_on_fetch_error=True
            )
        except Exception:
            return name, None

    with ThreadPoolExecutor(max_workers=3) as pool:
        for name, result in pool.map(one, selected):
            if result is None:
                failed.append(name)
            else:
                reviews.extend(result)

    if languages:
        wanted = {l.title() for l in languages}
        reviews = [r for r in reviews if r.get("language") in wanted]
    return reviews, failed


def scrape_critics(max_articles=12):
    """Return critic reviews across all feeds. Never raises."""
    found = []
    for outlet, url in CRITIC_FEEDS.items():
        xml = _fetch(url)
        if not xml:
            continue
        for headline, link in _feed_items(xml):
            film = film_title_from_review(headline)
            if not film:
                continue
            found.append({"reviewer": outlet, "film": film, "filmKey": normalize_title(film),
                          "url": link, "headline": headline, "stars": None})

    def add_stars(entry):
        entry["stars"] = extract_star_rating(_fetch(entry["url"], timeout=20, retries=1))
        return entry

    subset = found[:max_articles]
    with ThreadPoolExecutor(max_workers=5) as pool:
        subset = list(pool.map(add_stars, subset))
    return subset + found[max_articles:]


def reviewer_score(reviewer_count, total_views, critic_stars, age_days):
    """Rank by trusted-reviewer consensus. Crowd ratings deliberately absent."""
    reach = math.log10(total_views + 1) if total_views else 0.0
    score = W_REVIEWER * reviewer_count + W_REACH * reach
    if critic_stars:
        score += W_CRITIC * (sum(critic_stars) / len(critic_stars)) * 2
    if age_days:
        score -= W_RECENCY * (age_days / 30.0)
    return round(score, 3)


# Critic consensus dominates; critic stars reward quality; YouTube is a bonus.
W_STARS = 1.6          # per star, 0-5 -> 0-8
W_CRITIC_COUNT = 2.5
W_YOUTUBE_BONUS = 0.4
W_UNRATED_COVERAGE = 0.5
W_AGE = 0.4


def critic_score(avg_stars, critic_count, youtube_count, age_days):
    """Rank by professional critic verdict, corroborated by coverage.

    avg_stars may be None (outlets like Cinema Express publish no rating);
    such films still score on coverage rather than being discarded.
    """
    score = W_CRITIC_COUNT * (critic_count or 0)
    if avg_stars is not None:
        score += W_STARS * float(avg_stars)
    else:
        score += W_UNRATED_COVERAGE * (critic_count or 0)
    score += W_YOUTUBE_BONUS * (youtube_count or 0)
    if age_days:
        score -= W_AGE * (age_days / 30.0)
    return round(score, 3)


def aggregate(youtube_reviews, critic_reviews, min_reviewers=1):
    """Group reviews by film and rank by reviewer consensus."""
    films = {}
    for review in youtube_reviews:
        key = review["filmKey"]
        if not key:
            continue
        entry = films.setdefault(key, {
            "film": review["film"], "filmKey": key,
            "reviewers": {}, "criticReviews": [], "totalViews": 0, "ages": [],
        })
        entry["reviewers"].setdefault(review["reviewer"], []).append({
            "url": review["url"], "views": review.get("views"),
            "videoTitle": review.get("videoTitle"),
        })
        entry["totalViews"] += review.get("views") or 0
        if review.get("ageDays") is not None:
            entry["ages"].append(review["ageDays"])

    for review in critic_reviews:
        key = review["filmKey"]
        if key in films:
            films[key]["criticReviews"].append(review)

    results = []
    for entry in films.values():
        if len(entry["reviewers"]) < min_reviewers:
            continue
        stars = [c["stars"] for c in entry["criticReviews"] if c.get("stars")]
        age = min(entry["ages"]) if entry["ages"] else None
        results.append({
            "film": entry["film"],
            "filmKey": entry["filmKey"],
            "reviewerCount": len(entry["reviewers"]),
            "reviewers": [
                {"handle": handle, "reviews": items}
                for handle, items in entry["reviewers"].items()
            ],
            "criticReviews": entry["criticReviews"],
            "criticStars": round(sum(stars) / len(stars), 2) if stars else None,
            "totalViews": entry["totalViews"],
            "ageDays": age,
            "score": reviewer_score(len(entry["reviewers"]), entry["totalViews"], stars, age),
        })

    results.sort(key=lambda r: -r["score"])
    return results


def aggregate_critics(critic_reviews, youtube_reviews=None, min_critics=1,
                      min_rating=None, languages=None):
    """Group critic reviews by film and rank by critic verdict."""
    youtube_reviews = youtube_reviews or []
    films = {}

    for review in critic_reviews:
        key = review["filmKey"]
        if not key:
            continue
        entry = films.setdefault(key, {
            "film": review["film"], "filmKey": key,
            "criticReviews": [], "youtubeReviews": [],
            "languages": set(), "dates": [],
        })
        entry["criticReviews"].append(review)
        if review.get("language"):
            entry["languages"].add(review["language"])
        if review.get("date"):
            entry["dates"].append(review["date"])

    for review in youtube_reviews:
        entry = films.get(review["filmKey"])
        if entry:
            entry["youtubeReviews"].append(review)

    today = date.today()
    results = []
    for entry in films.values():
        critics = entry["criticReviews"]
        if len(critics) < min_critics:
            continue

        stars = [c["stars"] for c in critics if c.get("stars") is not None]
        avg = round(sum(stars) / len(stars), 2) if stars else None
        if min_rating is not None and (avg is None or avg < min_rating):
            continue

        langs = sorted(entry["languages"])
        if languages:
            wanted = {l.title() for l in languages}
            if not (set(langs) & wanted):
                continue

        age_days = None
        if entry["dates"]:
            try:
                newest = max(entry["dates"])
                age_days = (today - date.fromisoformat(newest)).days
            except ValueError:
                age_days = None

        results.append({
            "film": entry["film"],
            "filmKey": entry["filmKey"],
            "language": langs[0] if langs else None,
            "languages": langs,
            "avgStars": avg,
            "criticCount": len(critics),
            "ratedCount": len(stars),
            "criticReviews": [
                {"outlet": c["reviewer"], "stars": c.get("stars"), "url": c["url"],
                 "headline": c.get("headline"), "tier": c.get("tier"), "date": c.get("date")}
                for c in critics
            ],
            "youtubeReviews": [
                {"reviewer": y["reviewer"], "url": y["url"], "views": y.get("views")}
                for y in entry["youtubeReviews"]
            ],
            "youtubeCount": len({y["reviewer"] for y in entry["youtubeReviews"]}),
            "ageDays": age_days,
            "score": critic_score(avg, len(critics),
                                  len({y["reviewer"] for y in entry["youtubeReviews"]}),
                                  age_days),
        })

    results.sort(key=lambda r: -r["score"])
    return results


IMDB_GQL_URL = "https://caching.graphql.imdb.com/"
IMDB_HEADERS = {
    "content-type": "application/json",
    "x-imdb-client-name": "imdb-web-next-localized",
}

IMDB_SEARCH = """
query Find($q:String!){
  mainSearch(first:3, options:{searchTerm:$q, type:TITLE}){
    edges{ node{ entity{ ... on Title {
      id titleText{text} releaseYear{year}
      titleType{id}
      primaryImage{url}
      plot{plotText{plainText}}
      ratingsSummary{aggregateRating voteCount}
      titleGenres{genres{genre{text}}}
      spokenLanguages{spokenLanguages{id text}}
    } } } }
  }
}
"""


def _imdb_post(payload):
    try:
        session = get_thread_session(impersonate=IMPERSONATE, use_curl_cffi=True)
        r = session.post(IMDB_GQL_URL, json=payload, headers=IMDB_HEADERS, timeout=25)
        data = r.json()
        return None if "errors" in data else data.get("data")
    except Exception:
        return None


_TV_TITLE_TYPES = {"tvSeries", "tvMiniSeries", "tvEpisode", "tvSeason", "tvSpecial", "videoGame", "podcastSeries"}


def enrich_film(film):
    """Attach IMDb/Letterboxd/JustWatch metadata. Always returns the film."""
    film.setdefault("imdbId", None)
    film.setdefault("year", None)
    film.setdefault("posterUrl", None)
    film.setdefault("genres", [])
    film.setdefault("language", None)
    film.setdefault("overview", "")
    film.setdefault("imdbRating", None)
    film.setdefault("letterboxdRating", None)
    film.setdefault("platform", "Other")
    film.setdefault("providers", [])

    data = _imdb_post({"query": IMDB_SEARCH, "variables": {"q": film["film"]}})
    if data:
        candidates = []
        for edge in (data.get("mainSearch") or {}).get("edges", []):
            entity = (edge.get("node") or {}).get("entity") or {}
            if not entity.get("id"):
                continue
            if normalize_title((entity.get("titleText") or {}).get("text")) != film["filmKey"]:
                continue
            title_type_id = (entity.get("titleType") or {}).get("id") or ""
            if title_type_id in _TV_TITLE_TYPES:
                continue
            priority = 0 if title_type_id == "movie" else 1
            candidates.append((priority, entity))
        if candidates:
            candidates.sort(key=lambda item: item[0])
            entity = candidates[0][1]
            film["imdbId"] = entity["id"]
            film["year"] = (entity.get("releaseYear") or {}).get("year")
            film["posterUrl"] = (entity.get("primaryImage") or {}).get("url")
            film["overview"] = ((entity.get("plot") or {}).get("plotText") or {}).get("plainText") or ""
            film["imdbRating"] = (entity.get("ratingsSummary") or {}).get("aggregateRating")
            film["genres"] = [g["genre"]["text"] for g in (entity.get("titleGenres") or {}).get("genres", [])]
            langs = (entity.get("spokenLanguages") or {}).get("spokenLanguages") or []
            film["language"] = langs[0]["text"] if langs else None

    try:
        from fetch_letterboxd import fetch_letterboxd
        lb = fetch_letterboxd(
            film["film"],
            year=film.get("year"),
            imdb_id=film.get("imdbId"),
            is_tv=False,
        )
        if isinstance(lb, dict) and not lb.get("error") and lb.get("rating") is not None:
            film["letterboxdRating"] = lb["rating"]
    except Exception:
        pass

    return film


def enrich_all(films, workers=5):
    with ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(enrich_film, films))


def _reviewers_json_candidates():
    """Ordered locations to look for reviewers.json.

    A packaged app has no ``../src/data`` tree, so try: an explicit override env
    var, next to this script (Tauri bundles it into the resource dir alongside
    the scripts), the resource dir itself, and finally the dev-tree location.
    """
    import os
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = []
    env = os.environ.get("FLICKSIEVE_REVIEWERS")
    if env:
        candidates.append(env)
    candidates.extend([
        os.path.join(here, "reviewers.json"),
        os.path.join(here, "..", "reviewers.json"),
        os.path.join(here, "..", "src", "data", "reviewers.json"),
    ])
    res_dir = os.environ.get("FLICKSIEVE_RESOURCE_DIR") or os.environ.get("RESOURCE_DIR")
    if res_dir:
        candidates.append(os.path.join(res_dir, "reviewers.json"))
    return candidates


def load_handles():
    """Read trusted YouTube handles from the user's reviewers.json."""
    for path in _reviewers_json_candidates():
        try:
            with open(path, encoding="utf-8") as fh:
                handles = [r["youtubeHandle"] for r in json.load(fh)
                           if r.get("youtubeHandle") and r.get("trusted", True)]
            if handles:
                return handles
        except Exception:
            continue
    return ["@TamilTalkies", "@Filmicraft", "@unnivlogs"]


def discover(window_days=90, languages=None, min_critics=1, min_rating=None,
             include_youtube=False, handles=None, outlets=None, enrich=True):
    """Critic websites are primary; YouTube is opt-in.

    Language filtering is applied once inside aggregate_critics so unlabelled
    reviews belonging to a matching film are preserved for consensus/stars.
    """
    critic_reviews, failed_outlets = scrape_all_critic_sites(
        window_days=window_days, languages=None, outlets=outlets)

    youtube_reviews, failed_handles = [], []
    if include_youtube:
        handles = handles or load_handles()
        with ThreadPoolExecutor(max_workers=4) as pool:
            for handle, found in zip(handles, pool.map(
                    lambda h: scrape_channel(h, window_days), handles)):
                if found:
                    youtube_reviews.extend(found)
                else:
                    failed_handles.append(handle)

    films = aggregate_critics(
        critic_reviews, youtube_reviews,
        min_critics=min_critics, min_rating=min_rating, languages=languages)

    if enrich:
        films = enrich_all(films)

    return {
        "count": len(films),
        "windowDays": window_days,
        "languages": languages or ["Tamil", "Telugu", "Malayalam", "Hindi"],
        "minRating": min_rating,
        "criticReviewCount": len(critic_reviews),
        "youtubeReviewCount": len(youtube_reviews),
        "includedYoutube": include_youtube,
        "outletsUsed": outlets or list(CRITIC_SITES),
        "failedOutlets": failed_outlets,
        "failedReviewers": failed_handles,
        "films": films,
    }


def _arg(index, default):
    if len(sys.argv) > index and sys.argv[index] not in ("", "None"):
        return sys.argv[index]
    return default


if __name__ == "__main__":
    try:
        window = _arg(1, "90")
        window_days = WINDOW_PRESETS.get(window, None) or int(window)
        raw_langs = _arg(2, "")
        raw_rating = _arg(3, "")
        payload = discover(
            window_days=window_days,
            languages=[l.strip() for l in raw_langs.split(",") if l.strip()] or None,
            min_critics=int(_arg(4, "1")),
            min_rating=float(raw_rating) if raw_rating else None,
            include_youtube=_arg(5, "false").lower() == "true",
        )
        print(json.dumps(payload))
    except Exception as exc:  # noqa: BLE001 - always emit JSON
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
