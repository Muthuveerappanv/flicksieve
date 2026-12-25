"""Shared HTTP session management, retry helpers, and title/year normalization."""

from email.utils import parsedate_to_datetime
import re
import threading
import time
import unicodedata

try:
    from curl_cffi import requests as creq
    HAS_CURL_CFFI = True
except ImportError:
    creq = None
    HAS_CURL_CFFI = False

import requests

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}

_thread_local = threading.local()

_MAX_RETRY_AFTER = 10.0
_MAX_BACKOFF = 8.0


def create_session(impersonate="chrome"):
    """Create a new HTTP session, preferring curl_cffi TLS impersonation."""
    if HAS_CURL_CFFI:
        return creq.Session(impersonate=impersonate)
    return requests.Session()


def get_thread_session(impersonate="chrome", use_curl_cffi=True):
    """Return a thread-local HTTP session for safe reuse inside thread pools."""
    cache = getattr(_thread_local, "sessions", None)
    if cache is None:
        cache = {}
        _thread_local.sessions = cache
    key = (impersonate, bool(use_curl_cffi and HAS_CURL_CFFI))
    session = cache.get(key)
    if session is None:
        if key[1]:
            session = creq.Session(impersonate=impersonate)
        else:
            session = requests.Session()
        cache[key] = session
    return session


def _parse_retry_after(header_value):
    """Parse HTTP Retry-After header (delta-seconds or HTTP-date), clamped safely."""
    if not header_value:
        return None
    text = str(header_value).strip()
    if not text:
        return None
    try:
        return max(0.0, min(float(text), _MAX_RETRY_AFTER))
    except ValueError:
        pass
    try:
        target = parsedate_to_datetime(text)
        delta = target.timestamp() - time.time()
        return max(0.0, min(delta, _MAX_RETRY_AFTER))
    except Exception:
        return None


def get_with_retry(
    url,
    session=None,
    headers=None,
    timeout=15,
    retries=3,
    backoff=0.8,
    **kwargs,
):
    """Perform HTTP GET with bounded retries on 429, 5xx, and transient errors.

    Returns the response object on HTTP status codes (including final 429/5xx
    after retries are exhausted). Raises the last exception if every attempt
    failed with a transport error/timeout.
    """
    sess = session if session is not None else get_thread_session()
    merged_headers = dict(DEFAULT_HEADERS)
    if headers:
        merged_headers.update(headers)

    attempts = max(1, int(retries))
    last_exc = None
    last_resp = None

    for attempt in range(attempts):
        try:
            resp = sess.get(url, headers=merged_headers, timeout=timeout, **kwargs)
            status = resp.status_code
            if status == 429 or 500 <= status < 600:
                last_resp = resp
                if attempt < attempts - 1:
                    retry_after = None
                    if status == 429 and getattr(resp, "headers", None):
                        retry_after = _parse_retry_after(resp.headers.get("Retry-After"))
                    wait = retry_after if retry_after is not None else min(backoff * (2 ** attempt), _MAX_BACKOFF)
                    if wait > 0:
                        time.sleep(wait)
                    continue
            return resp
        except Exception as exc:
            last_exc = exc
            if attempt < attempts - 1:
                wait = min(backoff * (2 ** attempt), _MAX_BACKOFF)
                if wait > 0:
                    time.sleep(wait)
                continue

    if last_resp is not None:
        return last_resp
    raise last_exc


def normalize_title(title):
    """Normalize title for matching across diacritics, punctuation, and '&'/'and'."""
    if not title:
        return ""
    decomposed = unicodedata.normalize("NFKD", title)
    ascii_text = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    ascii_text = ascii_text.lower().replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", " ", ascii_text).strip()


def parse_year(raw):
    """Extract a 4-digit year integer from a string/number, or None."""
    if not raw:
        return None
    m = re.search(r"\d{4}", str(raw))
    return int(m.group(0)) if m else None
