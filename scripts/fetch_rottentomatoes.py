import sys
import json
import re
import unicodedata
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

try:
    from curl_cffi import requests as creq
    HAS_CURL_CFFI = True
except ImportError:
    creq = None
    HAS_CURL_CFFI = False

import requests
from bs4 import BeautifulSoup

DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
}


def _create_session():
    if HAS_CURL_CFFI:
        return creq.Session(impersonate="chrome")
    return requests.Session()


def _normalize_title(title):
    """Normalize title for matching across diacritics, punctuation, and '&'/'and'."""
    if not title:
        return ''
    decomposed = unicodedata.normalize('NFKD', title)
    ascii_text = ''.join(ch for ch in decomposed if not unicodedata.combining(ch))
    ascii_text = ascii_text.lower().replace('&', ' and ')
    return re.sub(r'[^a-z0-9]+', ' ', ascii_text).strip()


def _parse_int_score(raw):
    if raw is None:
        return None
    text = str(raw).strip().rstrip('%').strip()
    if not text or not text.isdigit():
        return None
    return int(text)


def _extract_score(score_obj):
    """Extract integer percentage from RT scorecard dicts across schema variants.

    Supports both modern (`scorePercent: "91%"`) and legacy (`score: "91"`) keys.
    """
    if not isinstance(score_obj, dict):
        return None
    for key in ('scorePercent', 'score'):
        val = _parse_int_score(score_obj.get(key))
        if val is not None:
            return val
    return None


def _parse_year(raw):
    if not raw:
        return None
    m = re.search(r'\d{4}', str(raw))
    return int(m.group(0)) if m else None


def _score_search_row(row, query, target_year=None, is_tv=False):
    """Score a <search-page-media-row> candidate. Higher is better."""
    a_tag = row.find('a', slot='title')
    if not a_tag:
        return -1000
    row_title_raw = a_tag.get_text(strip=True)
    norm_row = _normalize_title(row_title_raw)
    norm_query = _normalize_title(query)
    if not norm_row or not norm_query:
        return -1000

    score = 0
    if norm_row == norm_query:
        score += 100
    elif norm_query in norm_row or norm_row in norm_query:
        score += 35
    else:
        q_tokens = set(norm_query.split())
        r_tokens = set(norm_row.split())
        overlap = len(q_tokens & r_tokens)
        if overlap == 0:
            score -= 50
        else:
            score += int(25 * overlap / max(len(q_tokens), len(r_tokens)))

    if is_tv:
        raw_year = row.get('startyear') or row.get('start-year')
        end_year = _parse_year(row.get('endyear') or row.get('end-year'))
    else:
        raw_year = row.get('release-year') or row.get('releaseyear')
        end_year = None
    row_year = _parse_year(raw_year)

    want_year = _parse_year(target_year)
    if want_year is not None and row_year is not None:
        if end_year is not None and row_year <= want_year <= end_year:
            score += 45
        else:
            diff = abs(row_year - want_year)
            if diff == 0:
                score += 50
            elif diff == 1:
                score += 25
            elif diff == 2:
                score += 5
            else:
                score -= 40
    elif want_year is not None and row_year is None:
        score -= 5

    # Slight tie-breaker preference for rows that already have a score
    if row.get('tomatometer-score') or row.get('tomatometerscore'):
        score += 3

    return score


def parse_scorecard_from_html(html):
    """Extract (critic_score, audience_score, soup) from an RT movie/TV/season page."""
    soup = BeautifulSoup(html, 'html.parser')
    critic_score = None
    audience_score = None

    script_tag = soup.find('script', id='media-scorecard-json')
    if script_tag and script_tag.string:
        try:
            data = json.loads(script_tag.string)
            critic_score = _extract_score(data.get('criticsScore'))
            audience_score = _extract_score(data.get('audienceScore'))
            overlay = data.get('overlay') or {}
            if critic_score is None:
                critic_score = _extract_score(overlay.get('criticsAll'))
            if audience_score is None:
                audience_score = _extract_score(overlay.get('audienceAll'))
        except Exception:
            pass

    # DOM fallback for scorecard rt-text slots if JSON was absent or incomplete
    if critic_score is None:
        el = soup.find(attrs={'slot': 'critics-score'})
        if el:
            critic_score = _parse_int_score(el.get_text(strip=True))
    if audience_score is None:
        el = soup.find(attrs={'slot': 'audience-score'})
        if el:
            audience_score = _parse_int_score(el.get_text(strip=True))

    return critic_score, audience_score, soup


def fetch_rottentomatoes_score(query, year=None, is_tv=False):
    session = _create_session()
    try:
        # 1. Search Rotten Tomatoes
        url = f"https://www.rottentomatoes.com/search?search={urllib.parse.quote(query)}"
        res = session.get(url, headers=DEFAULT_HEADERS, timeout=10)
        if res.status_code != 200:
            return {"error": f"Failed to search Rotten Tomatoes (status {res.status_code})"}

        soup = BeautifulSoup(res.text, 'html.parser')
        group_type = "tvSeries" if is_tv else "movie"
        group = soup.find('search-page-result', type=group_type)
        if not group:
            return {"error": f"No {group_type} group found in search results"}

        rows = group.find_all('search-page-media-row')
        if not rows:
            return {"error": "No matching row found"}

        best_row = max(rows, key=lambda r: _score_search_row(r, query, year, is_tv))

        score_attr = best_row.get('tomatometer-score') or best_row.get('tomatometerscore')
        critic_score = _parse_int_score(score_attr)
        audience_score = None

        a_tag = best_row.find('a', slot='title')
        title = a_tag.get_text(strip=True) if a_tag else query
        href = a_tag.get('href', '') if a_tag else ''
        if href.startswith('/'):
            href = "https://www.rottentomatoes.com" + href

        if is_tv:
            row_year = best_row.get('startyear') or best_row.get('start-year')
        else:
            row_year = best_row.get('release-year') or best_row.get('releaseyear')

        seasons_list = []
        # 2. Fetch detail page for both Tomatometer and Popcornmeter (audience) scores
        if href:
            try:
                detail_res = session.get(href, headers=DEFAULT_HEADERS, timeout=8)
                if detail_res.status_code == 200:
                    detail_critic, detail_audience, detail_soup = parse_scorecard_from_html(detail_res.text)
                    if detail_critic is not None:
                        critic_score = detail_critic
                    if detail_audience is not None:
                        audience_score = detail_audience

                    if is_tv:
                        tiles = detail_soup.find_all('tile-season')
                        raw_seasons = []
                        for t in tiles:
                            title_el = t.find(attrs={'slot': 'title'})
                            critics_el = t.find(attrs={'slot': 'critics-score'})
                            air_el = t.find(attrs={'slot': 'air-date'})
                            s_href = t.get('href', '')
                            s_title = title_el.get_text(strip=True) if title_el else ''
                            s_critic = _parse_int_score(critics_el.get_text(strip=True)) if critics_el else None
                            s_air = air_el.get_text(strip=True) if air_el else None

                            raw_seasons.append({
                                "season": s_title,
                                "href": s_href,
                                "criticScore": s_critic,
                                "audienceScore": None,
                                "airDate": s_air,
                            })

                        if raw_seasons:
                            def _fetch_season_aud(s):
                                if not s.get('href'):
                                    return s
                                try:
                                    s_url = s['href']
                                    if s_url.startswith('/'):
                                        s_url = "https://www.rottentomatoes.com" + s_url
                                    r = session.get(s_url, headers=DEFAULT_HEADERS, timeout=6)
                                    if r.status_code == 200:
                                        s_crit, s_aud, _ = parse_scorecard_from_html(r.text)
                                        if s_aud is not None:
                                            s['audienceScore'] = s_aud
                                        if s_crit is not None:
                                            s['criticScore'] = s_crit
                                except Exception:
                                    pass
                                return s

                            with ThreadPoolExecutor(max_workers=min(len(raw_seasons), 6)) as pool:
                                seasons_list = list(pool.map(_fetch_season_aud, raw_seasons))

                            def _season_sort_key(item):
                                m = re.search(r'\d+', item.get('season', ''))
                                return int(m.group(0)) if m else 999

                            seasons_list.sort(key=_season_sort_key)
            except Exception:
                pass  # Fall back to search row values if detail fetch fails

        result = {
            "title": title,
            "year": row_year,
            "criticScore": critic_score,
            "audienceScore": audience_score,
            "url": href,
        }
        if is_tv and seasons_list:
            result["seasons"] = seasons_list
        return result

    except Exception as e:
        return {"error": str(e)}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: fetch_rottentomatoes.py <query> [year] [is_tv]"}))
        sys.exit(1)

    q = sys.argv[1]
    y = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] not in ('', 'None') else None
    tv_flag = sys.argv[3].lower() in ('true', '1', 'tv') if len(sys.argv) > 3 else False

    output = fetch_rottentomatoes_score(q, y, tv_flag)
    print(json.dumps(output))
