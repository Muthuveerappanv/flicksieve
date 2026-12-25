import threading
import unittest
from unittest.mock import MagicMock, patch

from bs4 import BeautifulSoup

import _http
import discover_at_home as dah
import fetch_rottentomatoes as rt
import fetch_letterboxd as lb
import scrape_91mobiles as s91


class TestRottenTomatoesParsing(unittest.TestCase):
    def test_extract_score_supports_score_percent_and_legacy_score(self):
        self.assertEqual(rt._extract_score({"scorePercent": "91%"}), 91)
        self.assertEqual(rt._extract_score({"score": "86"}), 86)
        self.assertEqual(rt._extract_score({"scorePercent": ""}), None)
        self.assertIsNone(rt._extract_score(None))

    def test_parse_scorecard_handles_score_percent_and_missing_critic(self):
        html = """
        <html><body>
          <script id="media-scorecard-json" type="application/json">
            {
              "criticsScore": {"reviewCount": 2, "title": "Tomatometer"},
              "audienceScore": {"scorePercent": "94%", "averageRating": "4.4", "title": "Popcornmeter"}
            }
          </script>
        </body></html>
        """
        critic, audience, _ = rt.parse_scorecard_from_html(html)
        self.assertIsNone(critic)
        self.assertEqual(audience, 94)

    def test_parse_scorecard_falls_back_to_overlay_and_dom_slots(self):
        html = """
        <html><body>
          <script id="media-scorecard-json" type="application/json">
            {
              "criticsScore": {},
              "audienceScore": {},
              "overlay": {
                "criticsAll": {"scorePercent": "86%"}
              }
            }
          </script>
          <rt-text slot="audience-score">91%</rt-text>
        </body></html>
        """
        critic, audience, _ = rt.parse_scorecard_from_html(html)
        self.assertEqual(critic, 86)
        self.assertEqual(audience, 91)

    def test_search_row_scoring_handles_diacritics_and_year_matching(self):
        html = """
        <search-page-result type="tvSeries">
          <search-page-media-row start-year="1980" end-year="1980" tomatometer-score="82">
            <a slot="title" href="/tv/shogun">Shogun</a>
          </search-page-media-row>
          <search-page-media-row start-year="2024" end-year="" tomatometer-score="99">
            <a slot="title" href="/tv/shogun_2024">Shōgun</a>
          </search-page-media-row>
        </search-page-result>
        """
        soup = BeautifulSoup(html, "html.parser")
        rows = soup.find_all("search-page-media-row")
        best = max(rows, key=lambda r: rt._score_search_row(r, "Shogun", "2024", is_tv=True))
        self.assertEqual(best.find("a", slot="title").get("href"), "/tv/shogun_2024")

    def test_search_row_scoring_allows_one_year_tolerance(self):
        html = """
        <search-page-result type="movie">
          <search-page-media-row release-year="2010" tomatometer-score="70">
            <a slot="title" href="/m/sample_2010">Sample</a>
          </search-page-media-row>
          <search-page-media-row release-year="2023" tomatometer-score="95">
            <a slot="title" href="/m/sample_2023">Sample</a>
          </search-page-media-row>
        </search-page-result>
        """
        soup = BeautifulSoup(html, "html.parser")
        rows = soup.find_all("search-page-media-row")
        best = max(rows, key=lambda r: rt._score_search_row(r, "Sample", "2024", is_tv=False))
        self.assertEqual(best.find("a", slot="title").get("href"), "/m/sample_2023")


class TestLetterboxdParsing(unittest.TestCase):
    SAMPLE_FILM_HTML = """
    <html>
      <head>
        <meta property="og:title" content="Inception (2010)" />
        <meta name="twitter:data2" content="4.24 out of 5" />
        <script type="application/ld+json">
        /* <![CDATA[ */
        {
          "@type": "Movie",
          "name": "Inception",
          "url": "https://letterboxd.com/film/inception/",
          "image": "https://a.ltrbxd.com/poster.jpg?v=123",
          "genre": ["Action", "Science Fiction"],
          "description": "Dream heist.",
          "aggregateRating": {"ratingValue": 4.24, "ratingCount": 4648053}
        }
        /* ]]> */
        </script>
      </head>
      <body>
        <div id="backdrop" data-backdrop="https://a.ltrbxd.com/bd1.jpg?v=1" data-backdrop2x="https://a.ltrbxd.com/bd2x.jpg?v=1"></div>
        <a href="/films/year/2010/">2010</a>
        <a href="https://www.imdb.com/title/tt1375666/maindetails">IMDb</a>
        <a href="https://www.themoviedb.org/movie/27205/">TMDb</a>
      </body>
    </html>
    """

    def test_parse_film_page_extracts_all_fields(self):
        parsed = lb.parse_film_page(self.SAMPLE_FILM_HTML, "https://letterboxd.com/film/inception/")
        self.assertEqual(parsed["title"], "Inception")
        self.assertEqual(parsed["year"], 2010)
        self.assertEqual(parsed["rating"], 4.24)
        self.assertEqual(parsed["slug"], "inception")
        self.assertEqual(parsed["imdb_id"], "tt1375666")
        self.assertEqual(parsed["tmdb_id"], "27205")
        self.assertEqual(parsed["genres"], ["Action", "Science Fiction"])
        self.assertEqual(parsed["poster"], "https://a.ltrbxd.com/poster.jpg")
        self.assertEqual(parsed["banner"], "https://a.ltrbxd.com/bd2x.jpg")

    def test_parse_search_results(self):
        search_html = """
        <ul class="results">
          <li>
            <div data-item-slug="severance-2022"></div>
            <span class="film-title-wrapper">
              <a href="/film/severance-2022/">Severance</a>
              <small class="metadata"><a href="/films/year/2022/">2022</a></small>
            </span>
          </li>
        </ul>
        """
        cands = lb.parse_search_results(search_html)
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0]["slug"], "severance-2022")
        self.assertEqual(cands[0]["title"], "Severance")
        self.assertEqual(cands[0]["year"], 2022)

    def test_tv_series_with_untracked_imdb_id_does_not_collide_with_homonym_short(self):
        mock_session = MagicMock()
        # /imdb/tt11280740/ stays on /imdb/tt11280740/ (no /film/ redirect)
        imdb_resp = MagicMock(status_code=200, url="https://letterboxd.com/imdb/tt11280740/", text="<html></html>")
        mock_session.get.return_value = imdb_resp

        with patch.object(lb, "_create_session", return_value=mock_session):
            res = lb.fetch_letterboxd("Severance", year="2022", imdb_id="tt11280740", is_tv=True)
        self.assertIn("error", res)

    def test_imdb_redirect_fast_path_returns_parsed_film(self):
        mock_session = MagicMock()
        film_resp = MagicMock(
            status_code=200,
            url="https://letterboxd.com/film/inception/",
            text=self.SAMPLE_FILM_HTML,
        )
        mock_session.get.return_value = film_resp

        with patch.object(lb, "_create_session", return_value=mock_session):
            res = lb.fetch_letterboxd("Inception", year="2010", imdb_id="tt1375666", is_tv=False)
        self.assertEqual(res["rating"], 4.24)
        self.assertEqual(res["slug"], "inception")
        self.assertEqual(mock_session.get.call_count, 1)

    def test_parse_film_page_supports_jsonld_list_and_graph(self):
        graph_html = """
        <html><head>
          <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              {"@type": "WebPage", "name": "Ignored"},
              {
                "@type": "Movie",
                "name": "Graph Film",
                "url": "https://letterboxd.com/film/graph-film/",
                "aggregateRating": {"ratingValue": "4.1"}
              }
            ]
          }
          </script>
        </head><body></body></html>
        """
        parsed = lb.parse_film_page(graph_html)
        self.assertEqual(parsed["title"], "Graph Film")
        self.assertEqual(parsed["rating"], 4.1)
        self.assertEqual(parsed["slug"], "graph-film")

        list_html = """
        <html><head>
          <script type="application/ld+json">
          [
            {"@type": "BreadcrumbList", "name": "Ignored"},
            {
              "@type": ["Movie", "CreativeWork"],
              "name": "List Film",
              "url": "https://letterboxd.com/film/list-film/",
              "aggregateRating": {"ratingValue": 3.8}
            }
          ]
          </script>
        </head><body></body></html>
        """
        parsed_list = lb.parse_film_page(list_html)
        self.assertEqual(parsed_list["title"], "List Film")
        self.assertEqual(parsed_list["rating"], 3.8)
        self.assertEqual(parsed_list["slug"], "list-film")

    def test_parse_film_page_rejects_out_of_bounds_rating(self):
        bad_html = """
        <html><head>
          <meta name="twitter:data2" content="7.5 out of 5" />
          <script type="application/ld+json">
          {
            "@type": "Movie",
            "name": "Bad Rating",
            "url": "https://letterboxd.com/film/bad-rating/",
            "aggregateRating": {"ratingValue": 6.2}
          }
          </script>
        </head><body></body></html>
        """
        parsed = lb.parse_film_page(bad_html)
        self.assertIsNone(parsed["rating"])


class TestHttpAndBounds(unittest.TestCase):
    def test_rt_score_bounds_check(self):
        self.assertEqual(rt._parse_int_score("0%"), 0)
        self.assertEqual(rt._parse_int_score("100%"), 100)
        self.assertIsNone(rt._parse_int_score("101%"))
        self.assertIsNone(rt._parse_int_score("-5%"))
        self.assertEqual(dah._score_int({"scorePercent": "88%"}), 88)
        self.assertIsNone(dah._score_int({"scorePercent": "150%"}))
        self.assertIsNone(dah._score_int({"scorePercent": "-1%"}))

    def test_get_thread_session_isolates_threads(self):
        sessions = []

        def worker():
            sessions.append(_http.get_thread_session(impersonate="chrome", use_curl_cffi=False))

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        self.assertEqual(len(sessions), 2)
        self.assertIsNot(sessions[0], sessions[1])

    def test_rt_season_fetch_uses_thread_local_session(self):
        search_html = """
        <search-page-result type="tvSeries">
          <search-page-media-row start-year="2024" tomatometer-score="90">
            <a slot="title" href="/tv/test_show">Test Show</a>
          </search-page-media-row>
        </search-page-result>
        """
        detail_html = """
        <html><body>
          <script id="media-scorecard-json" type="application/json">
            {"criticsScore": {"scorePercent": "90%"}, "audienceScore": {"scorePercent": "85%"}}
          </script>
          <tile-season href="/tv/test_show/s01">
            <span slot="title">Season 1</span>
            <span slot="critics-score">90%</span>
          </tile-season>
        </body></html>
        """
        season_html = """
        <html><body>
          <script id="media-scorecard-json" type="application/json">
            {"criticsScore": {"scorePercent": "92%"}, "audienceScore": {"scorePercent": "88%"}}
          </script>
        </body></html>
        """
        main_session = MagicMock()
        main_session.get.side_effect = [
            MagicMock(status_code=200, text=search_html),
            MagicMock(status_code=200, text=detail_html),
        ]
        thread_session = MagicMock()
        thread_session.get.return_value = MagicMock(status_code=200, text=season_html)

        with patch.object(rt, "_create_session", return_value=main_session), \
             patch.object(rt, "get_thread_session", return_value=thread_session) as mock_gts:
            result = rt.fetch_rottentomatoes_score("Test Show", year="2024", is_tv=True)

        self.assertEqual(mock_gts.call_count, 1)
        self.assertEqual(main_session.get.call_count, 2)
        self.assertEqual(thread_session.get.call_count, 1)
        self.assertEqual(result["seasons"][0]["audienceScore"], 88)
        self.assertEqual(result["seasons"][0]["criticScore"], 92)


class TestDiscoverAtHome(unittest.TestCase):
    def test_terminates_on_dateless_pages(self):
        dateless_items = [
            {"title": "Mystery Film", "type": "movie", "audienceScore": {"scorePercent": "85%"}, "mediaUrl": "/m/mystery"}
        ]
        with patch.object(dah, "_fetch_page", return_value=dateless_items) as mock_fetch, \
             patch.object(dah.time, "sleep"):
            result = dah.discover_at_home(days=90, min_audience=70, sort_by="audience", media_type="movie")

        self.assertEqual(result["count"], 0)
        # Should stop after the first batch of WORKERS pages rather than crawling to MAX_OFFSET
        self.assertLessEqual(mock_fetch.call_count, dah.WORKERS * 2)


class TestScrape91Mobiles(unittest.TestCase):
    def test_parse_date_rejects_unknown_month(self):
        self.assertEqual(s91.parse_date("5 Aug 2026"), "2026-08-05")
        self.assertIsNone(s91.parse_date("5 Foo 2026"))
        self.assertIsNone(s91.parse_date("Coming soon"))

    def test_parse_html_defaults_genres_empty_and_preserves_jiohotstar(self):
        html = """
        <html><body>
          <h3>Example Movie (UA)</h3>
          <div>Tamil IMDb 7.8 | 15 Aug 2026</div>
          <div>Where To Stream JioHotstar</div>
          <h3>Second Show Season 1 (TV-MA)</h3>
          <div>Hindi | 20 Foo 2026</div>
          <div>Genres Thriller, Mystery Where To Stream YouTube</div>
        </body></html>
        """
        parsed = s91.parse_91mobiles_html(html)
        self.assertEqual(len(parsed["shows"]), 2)
        first, second = parsed["shows"]
        self.assertEqual(first["title"], "Example Movie")
        self.assertEqual(first["genres"], [])
        self.assertEqual(first["platform"], "JioHotstar")
        self.assertEqual(first["releaseDate"], "2026-08-15")
        self.assertEqual(second["title"], "Second Show Season 1")
        self.assertEqual(second["type"], "tv")
        self.assertIsNone(second["releaseDate"])
        self.assertEqual(second["genres"], ["Thriller", "Mystery"])
        self.assertEqual(second["platform"], "Rent")


if __name__ == "__main__":
    unittest.main()
