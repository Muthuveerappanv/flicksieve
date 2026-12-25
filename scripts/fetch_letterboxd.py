import sys
import json
import re
import urllib.parse

from bs4 import BeautifulSoup

from _http import (
    DEFAULT_HEADERS,
    create_session as _http_create_session,
    get_with_retry,
    normalize_title as _normalize_title,
    parse_year as _parse_year,
)


def _create_session():
    return _http_create_session()


def _valid_rating(value):
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if 0 <= num <= 5 else None


def _iter_jsonld_objects(parsed):
    """Yield candidate JSON-LD dicts from top-level objects, lists, and @graph arrays."""
    if isinstance(parsed, dict):
        yield parsed
        graph = parsed.get('@graph')
        if isinstance(graph, list):
            for item in graph:
                yield from _iter_jsonld_objects(item)
    elif isinstance(parsed, list):
        for item in parsed:
            yield from _iter_jsonld_objects(item)


def _is_movie_ld(obj):
    if not isinstance(obj, dict):
        return False
    if 'aggregateRating' in obj:
        return True
    ld_type = obj.get('@type')
    if ld_type == 'Movie':
        return True
    if isinstance(ld_type, list) and 'Movie' in ld_type:
        return True
    return False


def _extract_slug_from_url(final_url):
    if not final_url:
        return None
    m = re.search(r'/film/([^/?#]+)/?', final_url)
    return m.group(1) if m else None


def parse_film_page(html, page_url=''):
    """Parse a Letterboxd /film/<slug>/ page using embedded JSON-LD + HTML metadata."""
    soup = BeautifulSoup(html, 'html.parser')

    ld_data = {}
    for script in soup.find_all('script', type='application/ld+json'):
        if not script.string:
            continue
        raw = re.sub(r'/\*\s*<!\[CDATA\[\s*\*/|\s*/\*\s*\]\]>\s*\*/', '', script.string).strip()
        try:
            parsed = json.loads(raw)
        except Exception:
            continue
        for obj in _iter_jsonld_objects(parsed):
            if _is_movie_ld(obj):
                ld_data = obj
                break
        if ld_data:
            break

    title = ld_data.get('name')
    if not title:
        og_title = soup.find('meta', property='og:title')
        if og_title and og_title.get('content'):
            title = re.sub(r'\s*\(\d{4}\)\s*$', '', og_title['content']).strip()
    if not title:
        h1 = soup.select_one('h1.headline-1')
        if h1:
            title = h1.get_text(strip=True)

    rating = None
    agg = ld_data.get('aggregateRating') or {}
    if isinstance(agg, dict) and agg.get('ratingValue') is not None:
        rating = _valid_rating(agg['ratingValue'])
    if rating is None:
        tw_meta = soup.find('meta', attrs={'name': 'twitter:data2'})
        if tw_meta and tw_meta.get('content'):
            m = re.search(r'([0-9]+(?:\.[0-9]+)?)\s+out\s+of\s+5', tw_meta['content'])
            if m:
                rating = _valid_rating(m.group(1))

    canonical_url = ld_data.get('url') or page_url
    if not canonical_url:
        og_url = soup.find('meta', property='og:url')
        if og_url:
            canonical_url = og_url.get('content', '')
    slug = _extract_slug_from_url(canonical_url) or _extract_slug_from_url(page_url)
    if slug and not canonical_url:
        canonical_url = f"https://letterboxd.com/film/{slug}/"

    year = None
    year_link = soup.select_one('a[href*="/films/year/"]')
    if year_link:
        year = _parse_year(year_link.get_text(strip=True) or year_link.get('href'))
    if year is None:
        og_title = soup.find('meta', property='og:title')
        if og_title and og_title.get('content'):
            m_yr = re.search(r'\((\d{4})\)\s*$', og_title['content'])
            if m_yr:
                year = int(m_yr.group(1))

    imdb_id = None
    imdb_link = soup.select_one('a[href*="imdb.com/title/tt"]')
    if imdb_link:
        m_imdb = re.search(r'(tt\d+)', imdb_link.get('href', ''))
        if m_imdb:
            imdb_id = m_imdb.group(1)

    tmdb_id = None
    tmdb_link = soup.select_one('a[href*="themoviedb.org/"]')
    if tmdb_link:
        m_tmdb = re.search(r'themoviedb\.org/(?:movie|tv)/(\d+)', tmdb_link.get('href', ''))
        if m_tmdb:
            tmdb_id = m_tmdb.group(1)

    poster = ld_data.get('image')
    if isinstance(poster, str):
        poster = poster.split('?')[0]
    else:
        poster = None

    banner = None
    bd = soup.select_one('#backdrop')
    if bd:
        raw_bd = bd.get('data-backdrop2x') or bd.get('data-backdrop')
        if raw_bd:
            banner = raw_bd.split('?')[0]

    genres = ld_data.get('genre') or []
    if isinstance(genres, str):
        genres = [genres]

    description = ld_data.get('description')
    if not description:
        desc_el = soup.select_one('div.truncate p')
        if desc_el:
            description = desc_el.get_text(strip=True)

    return {
        "title": title,
        "year": year,
        "rating": rating,
        "slug": slug,
        "url": canonical_url,
        "imdb_id": imdb_id,
        "tmdb_id": tmdb_id,
        "poster": poster,
        "banner": banner,
        "description": description,
        "genres": genres,
    }


def parse_search_results(html):
    """Extract candidate films from Letterboxd's /s/search/films/<query>/ page."""
    soup = BeautifulSoup(html, 'html.parser')
    candidates = []
    for li in soup.select('ul.results li'):
        title_link = li.select_one('span.film-title-wrapper a')
        slug_el = li.select_one('[data-item-slug]')
        slug = slug_el.get('data-item-slug') if slug_el else None
        if not slug and title_link:
            slug = _extract_slug_from_url(title_link.get('href', ''))
        if not slug:
            continue

        title_text = title_link.get_text(strip=True) if title_link else ''
        # Strip trailing year if nested inside the anchor
        year_el = li.select_one('span.film-title-wrapper small.metadata')
        cand_year = _parse_year(year_el.get_text(strip=True)) if year_el else None
        if year_el and title_link:
            # Anchor text may not include small.metadata, but clean just in case
            yr_str = year_el.get_text(strip=True)
            if yr_str and title_text.endswith(yr_str):
                title_text = title_text[:-len(yr_str)].strip()

        candidates.append({
            "slug": slug,
            "title": title_text,
            "year": cand_year,
            "url": f"https://letterboxd.com/film/{slug}/",
        })
    return candidates


def _score_candidate(cand, query, target_year=None):
    norm_cand = _normalize_title(cand.get('title', ''))
    norm_query = _normalize_title(query)
    if not norm_cand or not norm_query:
        return -1000

    score = 0
    if norm_cand == norm_query:
        score += 100
    elif norm_query in norm_cand or norm_cand in norm_query:
        score += 35
    else:
        q_tokens = set(norm_query.split())
        c_tokens = set(norm_cand.split())
        overlap = len(q_tokens & c_tokens)
        score += int(25 * overlap / max(len(q_tokens), len(c_tokens))) if overlap else -50

    want_year = _parse_year(target_year)
    cand_year = _parse_year(cand.get('year'))
    if want_year is not None and cand_year is not None:
        diff = abs(cand_year - want_year)
        if diff == 0:
            score += 50
        elif diff == 1:
            score += 25
        else:
            score -= 40

    return score


def fetch_letterboxd(query, year=None, imdb_id=None, is_tv=False):
    session = _create_session()
    try:
        clean_imdb = imdb_id.strip() if isinstance(imdb_id, str) and imdb_id.strip().startswith('tt') else None

        # 1. Fast, exact path: Letterboxd resolves IMDb IDs via /imdb/<tt...>/ redirect
        if clean_imdb:
            try:
                r = get_with_retry(
                    f"https://letterboxd.com/imdb/{urllib.parse.quote(clean_imdb)}/",
                    session=session,
                    headers=DEFAULT_HEADERS,
                    allow_redirects=True,
                    timeout=10,
                    retries=2,
                )
                if r.status_code == 200 and _extract_slug_from_url(r.url):
                    parsed = parse_film_page(r.text, r.url)
                    if parsed.get('slug'):
                        return parsed
                elif is_tv and r.status_code == 200:
                    # Letterboxd does not track this TV series (redirect stayed on /imdb/<id>/)
                    return {"error": "Letterboxd does not track this TV series"}
            except Exception:
                pass

        # 2. Search Letterboxd films when IMDb redirect wasn't available or didn't resolve
        search_url = f"https://letterboxd.com/s/search/films/{urllib.parse.quote(query)}/"
        s_res = get_with_retry(
            search_url,
            session=session,
            headers=DEFAULT_HEADERS,
            timeout=10,
            retries=2,
        )
        if s_res.status_code != 200:
            return {"error": f"Failed to search Letterboxd (status {s_res.status_code})"}

        results = parse_search_results(s_res.text)
        if not results:
            return {"error": "No results found on Letterboxd"}

        want_year = _parse_year(year)
        norm_query = _normalize_title(query)

        if is_tv:
            # Strict matching for TV (limited/miniseries only): require normalized title + year
            matched_slug = None
            for cand in results[:5]:
                if _normalize_title(cand['title']) == norm_query:
                    if want_year is None or cand['year'] is None or abs(cand['year'] - want_year) <= 1:
                        matched_slug = cand['slug']
                        break
            if not matched_slug:
                return {"error": "Letterboxd does not track multi-season TV shows"}
            ordered_candidates = [matched_slug]
        else:
            ranked = sorted(
                results[:6],
                key=lambda c: _score_candidate(c, query, year),
                reverse=True,
            )
            ordered_candidates = [c['slug'] for c in ranked[:3]]

        for slug in ordered_candidates:
            film_url = f"https://letterboxd.com/film/{slug}/"
            f_res = get_with_retry(
                film_url,
                session=session,
                headers=DEFAULT_HEADERS,
                timeout=10,
                retries=2,
            )
            if f_res.status_code != 200:
                continue
            parsed = parse_film_page(f_res.text, f_res.url or film_url)
            # Guard against homonym/short-film collision when an IMDb ID is known
            if clean_imdb and parsed.get('imdb_id') and parsed['imdb_id'] != clean_imdb:
                continue
            if is_tv and clean_imdb and parsed.get('imdb_id') != clean_imdb:
                continue
            if parsed.get('slug'):
                return parsed

        if is_tv:
            return {"error": "Letterboxd does not track multi-season TV shows"}
        return {"error": "Could not find a matching film on Letterboxd"}

    except Exception as e:
        return {"error": str(e)}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: fetch_letterboxd.py <query> [year] [imdb_id] [is_tv]"}))
        sys.exit(1)

    q = sys.argv[1]
    y = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] not in ('', 'None') else None
    i_id = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] not in ('', 'None') else None
    tv_flag = sys.argv[4].lower() in ('true', '1', 'tv') if len(sys.argv) > 4 else False

    output = fetch_letterboxd(q, y, i_id, tv_flag)
    print(json.dumps(output))
