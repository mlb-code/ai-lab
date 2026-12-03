"""בדיקות לחלק האינסטגרם של הדוח היומי — בלי רשת ובלי טוקן אמיתי.
הרצה: python3 -m unittest agent/test_marketing_daily.py
"""
import datetime as dt, os, sys, unittest

os.environ.setdefault("META_ACCESS_TOKEN", "test-token-not-real")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import marketing_daily as md  # noqa: E402


def media(ts, likes=0, comments=0, reach=None, **extra):
    m = {"caption": "מה נשאר לילד אחרי 8 מפגשים", "timestamp": ts, "permalink": "https://www.instagram.com/p/x/", "media_product_type": "FEED",
         "like_count": likes, "comments_count": comments, **extra}
    if reach is not None: m["insights"] = {"data": [{"name": "reach", "values": [{"value": reach}]}]}
    return m


class IgTests(unittest.TestCase):
    def setUp(self):
        self.orig_get = md.get; self.calls = []

    def tearDown(self):
        md.get = self.orig_get

    def test_local_date_uses_israel_time(self):
        self.assertEqual(md.ig_local_date("2026-12-02T17:30:00+0000"), dt.date(2026, 12, 2))
        # 22:30 UTC = 00:30 בישראל למחרת
        self.assertEqual(md.ig_local_date("2026-12-02T22:30:00+0000"), dt.date(2026, 12, 3))

    def test_line_shows_reach_and_real_zero(self):
        line = md.ig_line(media("2026-12-02T17:30:00+0000", reach=3))
        self.assertIn("❤️ 0 · 💬 0 · הגעה 3", line)
        self.assertIn("(feed)", line)

    def test_missing_fields_are_not_reported_as_zero(self):
        m = media("2026-12-02T17:30:00+0000"); del m["like_count"]; del m["comments_count"]
        line = md.ig_line(m)
        self.assertIn("❤️ ? · 💬 ?", line)
        self.assertNotIn("הגעה", line)

    def test_media_for_day_filters_and_requests_reach(self):
        def fake(path, **params):
            self.calls.append(params["fields"])
            return {"data": [media("2026-12-02T17:30:00+0000", likes=2, reach=40), media("2026-12-01T17:30:00+0000"), media("2026-12-01T22:30:00+0000", likes=5)]}
        md.get = fake
        got = md.ig_media_for(dt.date(2026, 12, 2))
        self.assertEqual([m["like_count"] for m in got], [2, 5])
        self.assertEqual(len(self.calls), 1)
        self.assertIn("insights.metric(reach)", self.calls[0])

    def test_falls_back_when_insights_request_is_refused(self):
        def fake(path, **params):
            self.calls.append(params["fields"])
            if "insights" in params["fields"]: return {"error": {"code": 100, "message": "(#100) insights not available"}}
            return {"data": [media("2026-12-02T17:30:00+0000", likes=1)]}
        md.get = fake
        got = md.ig_media_for(dt.date(2026, 12, 2))
        self.assertEqual(len(got), 1); self.assertEqual(len(self.calls), 2)
        self.assertIn("❤️ 1 · 💬 0", md.ig_line(got[0]))

    def test_social_block_end_to_end(self):
        y = md.yday.isoformat()
        def fake(path, **params):
            if path == md.IG: return {"followers_count": 249, "media_count": 100}
            if path == md.PAGE: return {"followers_count": 80}
            if path.endswith("/posts"): return {"data": []}
            if path.endswith("/media"): return {"data": [media(f"{y}T15:30:00+0000", reach=3)]}
            raise AssertionError(path)
        md.get = fake
        summary = []; state = {"ig_followers": 248}
        html = md.social_block(state, summary)
        self.assertIn("❤️ 0 · 💬 0 · הגעה 3", html)
        self.assertIn("מדידה אמיתית", html)
        self.assertIn("249 עוקבים (+1 מאתמול)", summary[0])
        self.assertEqual(state["ig_followers"], 249)


if __name__ == "__main__":
    unittest.main()
